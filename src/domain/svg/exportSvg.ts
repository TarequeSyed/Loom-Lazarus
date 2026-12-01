/**
 * SVG exporter (design.md, "SVG exporter"; Req 11).
 * The caveat text below is final.
 *
 * The output is a schematic drawing for inspection and documentation. Nothing here claims that a
 * drawing is physically valid. `px` layout is a grid sketch and is labelled `geometry="schematic-grid"`;
 * `mm` layout uses only the dimensions the profile declares.
 */
import { effectiveView } from "../card/card";
import { currentApproval } from "../deck/approval";
import { validateDeck } from "../deck/validate";
import { compileProfile } from "../profile/machineProfile";
import type { MachineProfile, PhysicalDimensions, ProfileFieldKey } from "../profile/machineProfile";
import { err, makeError, ok } from "../result";
import type { ReportedError, Result } from "../result";
import type { Card, Deck, Provenance } from "../types";

export interface SvgExportOptions {
  readonly scale: number;
  readonly unit: "px" | "mm";
  readonly profile: MachineProfile;
}

export const SVG_CAVEAT =
  "Not validated for physical laser cutting or any physical loom. Dimensions are unverified unless marked verified in the Machine_Profile.";

/**
 * Export one card. Uses `deck.profile`; `o.profile` must have the same `profileId` (Req 11.11).
 *
 * Errors, in check order: `INVALID_EXPORT_OPTIONS` (scale not a positive finite number, or unit not
 * `px` or `mm`), `INVALID_FORMAT` (`o.profile.profileId` differs from `deck.profile.profileId`),
 * `PHYSICAL_DIMENSIONS_UNAVAILABLE` (`mm` without `profile.physicalDimensions`), `UNKNOWN_CARD`
 * (the card is not in the deck).
 * Fresh validation (Req 11.12, 12.14): `INVALID_DECK` with the report is returned first, before any code below.
 */
export function exportCardSvg(card: Card, deck: Deck, o: SvgExportOptions): Result<string, ReportedError> {
  const checked = checkInputs(deck, o);
  if (!checked.ok) return checked;
  const index = deck.cards.findIndex((c) => c.cardId === card?.cardId);
  if (index < 0) return fail("UNKNOWN_CARD", "The card is not in the deck.");
  return ok(render(deck, o, [index]));
}

/**
 * Export every card of a deck. Follows the same profile rule as `exportCardSvg`. Errors, in check order:
 * `INVALID_EXPORT_OPTIONS`, `INVALID_FORMAT` (profile id), `PHYSICAL_DIMENSIONS_UNAVAILABLE`.
 * Fresh validation (Req 11.12, 12.14): `INVALID_DECK` with the report is returned first, before any code below.
 */
export function exportDeckSvg(deck: Deck, o: SvgExportOptions): Result<string, ReportedError> {
  const checked = checkInputs(deck, o);
  if (!checked.ok) return checked;
  return ok(render(deck, o, deck.cards.map((_, i) => i)));
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

function fail(code: Parameters<typeof makeError>[0], detail: string): Result<never, ReportedError> {
  const e = makeError(code, detail);
  return err({ ...e, report: { violations: [e], totalViolations: 1 } });
}

/** Fresh validation, then options, profile id, physical dimensions. The card lookup follows in the caller. */
function checkInputs(deck: Deck, o: SvgExportOptions): Result<true, ReportedError> {
  const valid = validateDeck(deck);
  if (!valid.ok) return valid;

  const opts = o as unknown;
  if (typeof opts !== "object" || opts === null) return fail("INVALID_EXPORT_OPTIONS", "Options are missing.");
  const { scale, unit, profile } = opts as Record<string, unknown>;
  if (typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0) {
    return fail("INVALID_EXPORT_OPTIONS", "Scale must be a positive finite number.");
  }
  if (unit !== "px" && unit !== "mm") return fail("INVALID_EXPORT_OPTIONS", 'Unit must be "px" or "mm".');

  const profileId =
    typeof profile === "object" && profile !== null ? (profile as Record<string, unknown>).profileId : undefined;
  if (profileId !== deck.profile.profileId) {
    return fail("INVALID_FORMAT", "The export options carry a profile with a different profileId than the deck.");
  }
  if (unit === "mm" && deck.profile.physicalDimensions === undefined) {
    return fail("PHYSICAL_DIMENSIONS_UNAVAILABLE", "Unit mm needs declared physical dimensions.");
  }
  const layout = makeLayout(deck.profile, scale, unit);
  const finite = [layout.width, layout.height, layout.cardHeight, layout.t].every((n) => Number.isFinite(n));
  if (!finite) return fail("INVALID_EXPORT_OPTIONS", "The scale makes the drawing size not finite.");
  const compiled = compileProfile(deck.profile);
  if (!compiled.ok) return compiled;
  return ok(true);
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/** toFixed(3) with trailing zeros trimmed; no negative zero. */
function num(n: number): string {
  const s = n.toFixed(3);
  const trimmed = s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
  return trimmed === "-0" ? "0" : trimmed;
}

/** XML-escape a string from data. Characters XML 1.0 forbids (controls, lone surrogates) become U+FFFD. */
function esc(s: string): string {
  return s
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "\uFFFD")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

interface Layout {
  readonly scale: number;
  readonly unit: "px" | "mm";
  readonly dims: PhysicalDimensions | undefined;
  /** Text and margin unit, in drawing units. */
  readonly t: number;
  readonly cardWidth: number;
  readonly cardHeight: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  readonly headerHeight: number;
  readonly blockHeight: number;
}

const CAVEAT_CHAR_WIDTH = 0.5;

function makeLayout(profile: MachineProfile, scale: number, unit: "px" | "mm", cardCount = 1): Layout {
  const dims = unit === "mm" ? profile.physicalDimensions : undefined;
  // UNVERIFIED A2, A3, A9: see .kiro/steering/jacquard-card-format.md (VERIFY list).
  // shortcut: schematic text sizes and a single-line caveat that can overrun the page; upgrade when a real page layout is needed.
  let cardWidth: number;
  let cardHeight: number;
  let radius: number;
  let t: number;
  if (dims === undefined) {
    cardWidth = profile.gridColumns * scale;
    cardHeight = profile.gridRows * scale;
    radius = scale * 0.3;
    t = scale;
  } else {
    cardWidth = Math.max(dims.cardWidthMm, dims.originXMm + profile.gridColumns * dims.columnPitchMm) * scale;
    cardHeight = Math.max(dims.cardHeightMm, dims.originYMm + profile.gridRows * dims.rowPitchMm) * scale;
    radius = (Math.abs(dims.holeDiameterMm) / 2) * scale;
    t = (Math.abs(dims.rowPitchMm) || 1) * scale;
  }
  const headerHeight = 2 * t;
  const blockHeight = 3 * t + cardHeight + t;
  const caveatWidth = SVG_CAVEAT.length * CAVEAT_CHAR_WIDTH * t * 0.5;
  return {
    scale,
    unit,
    dims,
    t,
    cardWidth,
    cardHeight,
    width: Math.max(cardWidth + 2 * t, caveatWidth + 2 * t),
    height: headerHeight + cardCount * blockHeight,
    radius,
    headerHeight,
    blockHeight,
  };
}

/** Position of a grid cell in drawing units, inside the card's grid group. */
function place(layout: Layout, gridRow: number, gridColumn: number): { x: number; y: number } {
  const d = layout.dims;
  // UNVERIFIED A2, A3, A9: see .kiro/steering/jacquard-card-format.md (VERIFY list).
  // px: schematic grid, row 0 at the top as drawn. mm: only declared origin and pitches.
  if (d === undefined) return { x: gridColumn * layout.scale, y: gridRow * layout.scale };
  return {
    x: (d.originXMm + gridColumn * d.columnPitchMm) * layout.scale,
    y: (d.originYMm + gridRow * d.rowPitchMm) * layout.scale,
  };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const GEOMETRY_FIELDS: readonly ProfileFieldKey[] = [
  "gridSize",
  "reservedPositions",
  "endHoles",
  "readOrder",
  "physicalDimensions",
];

const INFERRED: readonly Provenance[] = ["repeat-inferred", "symmetry-inferred", "ambiguous"];

function render(deck: Deck, o: SvgExportOptions, cardIndexes: readonly number[]): string {
  const profile = deck.profile;
  const compiled = compileProfile(profile);
  if (!compiled.ok) throw new Error("unreachable: profile compiled in checkInputs");
  const layout = makeLayout(profile, o.scale, o.unit, cardIndexes.length);
  const approval = currentApproval(deck);
  const geometry = o.unit === "px" ? "schematic-grid" : "declared-dimensions";
  const reservedInferred = profile.verification.reservedPositions.basis === "geometric-inference";
  const fs = num(layout.t * 0.6);
  const out: string[] = [];

  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(layout.width)}${layout.unit}" height="${num(layout.height)}${layout.unit}" viewBox="0 0 ${num(layout.width)} ${num(layout.height)}" geometry="${geometry}">`,
  );
  out.push(`<title>${esc(profile.displayName)}</title>`);
  out.push(`<desc>${esc(SVG_CAVEAT)}</desc>`);
  out.push("<metadata>");
  out.push(
    `<export xmlns="urn:loom-lazarus:svg-export:1" profileId="${esc(profile.profileId)}" scale="${num(o.scale)}" unit="${o.unit}" geometry="${geometry}" approval="${approval}">`,
  );
  for (const key of GEOMETRY_FIELDS) {
    const v = profile.verification[key];
    const source = v.source === undefined ? "" : ` source="${esc(v.source)}"`;
    const note = v.note === undefined ? "" : ` note="${esc(v.note)}"`;
    out.push(`<verification field="${key}" status="${esc(v.status)}" basis="${esc(v.basis)}"${source}${note}/>`);
  }
  out.push("</export>");
  out.push("</metadata>");
  out.push(
    `<text id="caveat" class="caveat" x="${num(layout.t)}" y="${num(layout.t)}" font-size="${num(layout.t * 0.5)}">${esc(SVG_CAVEAT)}</text>`,
  );

  cardIndexes.forEach((deckIndex, slot) => {
    const card = deck.cards[deckIndex];
    if (card === undefined) return;
    const top = layout.headerHeight + slot * layout.blockHeight;
    const attrs = `id="card-${deckIndex}" class="card" data-card-id="${esc(card.cardId)}" data-approval="${approval}" transform="translate(${num(layout.t)} ${num(top)})"`;
    out.push(`<g ${attrs}>`);
    out.push(`<text class="card-label" x="0" y="${num(layout.t * 0.8)}" font-size="${fs}">${esc(card.cardId)}</text>`);
    if (approval === "unapproved") {
      out.push(`<text class="unapproved" x="0" y="${num(layout.t * 1.8)}" font-size="${fs}">unapproved</text>`);
    }
    out.push(`<g class="grid" transform="translate(0 ${num(layout.t * 3)})">`);

    for (const r of profile.reservedPositions) {
      const p = place(layout, r.gridRow, r.gridColumn);
      const head = `<circle id="c${deckIndex}-reserved-${r.gridRow}-${r.gridColumn}" class="reserved" cx="${num(p.x)}" cy="${num(p.y)}" r="${num(layout.radius)}" data-role="${esc(r.role)}"`;
      out.push(reservedInferred ? `${head}><title>inferred location</title></circle>` : `${head}/>`);
    }

    card.cells.forEach((cell, readIndex) => {
      const view = effectiveView(cell);
      const inferred = INFERRED.includes(view.provenance);
      if (view.effectiveValue !== 1 && !inferred) return;
      const pos = compiled.value.readToGrid[readIndex];
      if (pos === undefined) return;
      const p = place(layout, pos.gridRow, pos.gridColumn);
      const state = view.effectiveValue === 1 ? "lifted" : view.effectiveValue === 0 ? "down" : "unresolved";
      const cls = inferred ? `${state} inferred` : state;
      const head = `<circle id="c${deckIndex}-r${readIndex}" class="${cls}" cx="${num(p.x)}" cy="${num(p.y)}" r="${num(layout.radius)}"`;
      if (inferred) {
        out.push(`${head} data-provenance="${view.provenance}"><title>inferred (${view.provenance})</title></circle>`);
      } else {
        out.push(`${head}/>`);
      }
    });

    out.push("</g>");
    out.push("</g>");
  });

  out.push("</svg>");
  return `${out.join("\n")}\n`;
}
