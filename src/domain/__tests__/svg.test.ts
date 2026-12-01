// Task 11.3: SVG exporter unit tests. Validates: Requirements 11.1 to 11.12 (examples and edge cases).
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createCard } from "../card/card";
import { setInferred } from "../card/edit";
import { requestApproval } from "../deck/approval";
import { createDeck } from "../deck/deck";
import type { MachineProfile, VerificationStatus } from "../profile/machineProfile";
import { compileProfile } from "../profile/machineProfile";
import { SVG_CAVEAT, exportCardSvg, exportDeckSvg } from "../svg/exportSvg";
import type { SvgExportOptions } from "../svg/exportSvg";
import type { Deck } from "../types";
import { cloneBefore, deepFreeze } from "./helpers";

const FORBIDDEN = [["laser", "ready"], ["cut", "ready"], ["machine", "ready"]].map((p) => p.join("-"));

function status(basis: VerificationStatus["basis"]): VerificationStatus {
  return { status: "unverified", basis, note: "Test fixture." };
}

/** 3 rows x 2 columns, reserved position (1, 1), 5 readable. */
function makeProfile(opts: { dims: boolean; reservedBasis: VerificationStatus["basis"]; id?: string }): MachineProfile {
  return {
    schemaVersion: 1,
    profileId: opts.id ?? "svg-3x2",
    displayName: "SVG <3x2> & test",
    gridRows: 3,
    gridColumns: 2,
    readableCount: 5,
    reservedPositions: [{ gridRow: 1, gridColumn: 1, role: "alignment" }],
    readOrder: { kind: "column-major", columnDirection: "right-to-left", rowDirection: "bottom-up" },
    hookMappings: [{ kind: "contiguous-visualization", verification: status("unknown") }],
    defaultThreadsPerHook: 2,
    mirrorOptions: ["none"],
    cardToPass: { kind: "one-card-per-pass" },
    ...(opts.dims
      ? {
          physicalDimensions: {
            cardWidthMm: 20,
            cardHeightMm: 30,
            originXMm: 2,
            originYMm: 3,
            rowPitchMm: 4,
            columnPitchMm: 5,
            holeDiameterMm: 1.5,
          },
        }
      : {}),
    verification: {
      gridSize: status("unknown"),
      reservedPositions: status(opts.reservedBasis),
      endHoles: status("unknown"),
      readOrder: status("unknown"),
      defaultThreadsPerHook: status("unknown"),
      mirrorOptions: status("unknown"),
      cardToPass: status("unknown"),
      physicalDimensions: status("unknown"),
    },
  };
}

/** Two cards. Card "a<b&\"c'" has lifted cells at read indexes 0 and 2 and an unresolved cell at 4. */
function makeDeck(profile: MachineProfile, approve = false, inferred = true): Deck {
  const seeds = (values: (0 | 1 | undefined)[]) => values.map((value) => (value === undefined ? { raw: {} } : { raw: { value } }));
  const a = createCard(profile, "a<b&\"c'", seeds([1, 0, 1, 0, undefined]));
  const b = createCard(profile, "card-b", seeds([0, 0, 0, 0, 0]));
  if (!a.ok || !b.ok) throw new Error("fixture cards");
  const created = createDeck(profile, [a.value, b.value], "init");
  if (!created.ok) throw new Error("fixture deck");
  let deck = created.value;
  if (inferred) {
    const r = setInferred(deck, {
      cardId: "a<b&\"c'",
      readIndex: 4,
      actionId: "infer-1",
      provenance: "repeat-inferred",
      value: 1,
      confidence: 0.5,
      evidence: { text: "period 2", refs: [] },
    });
    if (!r.ok) throw new Error(`fixture inference: ${r.error.code}`);
    deck = r.value;
  }
  if (approve) {
    const r = requestApproval(deck, { actionId: "approve-1" });
    if (!r.ok) throw new Error(`fixture approval: ${r.error.code}`);
    deck = r.value;
  }
  return deck;
}

const PX = (deck: Deck, scale = 2): SvgExportOptions => ({ scale, unit: "px", profile: deck.profile });
const count = (text: string, needle: string): number => text.split(needle).length - 1;

function expectCode(result: { ok: boolean; error?: { code: string } }, code: string): void {
  expect(result.ok).toBe(false);
  expect(result.error?.code).toBe(code);
}

describe("SVG_CAVEAT", () => {
  it("equals the required sentence", () => {
    expect(SVG_CAVEAT).toBe(
      "Not validated for physical laser cutting or any physical loom. Dimensions are unverified unless marked verified in the Machine_Profile.",
    );
  });
});

describe("export options and error order", () => {
  const deck = makeDeck(makeProfile({ dims: false, reservedBasis: "unknown" }));

  it.each([
    ["scale 0", { scale: 0, unit: "px" }],
    ["negative scale", { scale: -1, unit: "px" }],
    ["NaN scale", { scale: Number.NaN, unit: "px" }],
    ["infinite scale", { scale: Number.POSITIVE_INFINITY, unit: "px" }],
    ["unit cm", { scale: 1, unit: "cm" }],
  ])("returns INVALID_EXPORT_OPTIONS for %s", (_name, bad) => {
    const o = { ...bad, profile: deck.profile } as unknown as SvgExportOptions;
    expectCode(exportDeckSvg(deck, o), "INVALID_EXPORT_OPTIONS");
    expectCode(exportCardSvg(deck.cards[0]!, deck, o), "INVALID_EXPORT_OPTIONS");
  });

  it("returns INVALID_EXPORT_OPTIONS when the scale makes the drawing size overflow", () => {
    expectCode(exportDeckSvg(deck, PX(deck, Number.MAX_VALUE)), "INVALID_EXPORT_OPTIONS");
  });

  it("returns INVALID_FORMAT when the options profile has a different profileId (Req 11.11)", () => {
    const other = makeProfile({ dims: false, reservedBasis: "unknown", id: "other-profile" });
    expectCode(exportDeckSvg(deck, { scale: 1, unit: "px", profile: other }), "INVALID_FORMAT");
    expectCode(exportCardSvg(deck.cards[0]!, deck, { scale: 1, unit: "px", profile: other }), "INVALID_FORMAT");
  });

  it("uses the deck profile when the options profile has the same id but other content", () => {
    const sameId = makeProfile({ dims: true, reservedBasis: "geometric-inference" });
    const r = exportDeckSvg(deck, { scale: 1, unit: "px", profile: sameId });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).not.toContain("inferred location");
  });

  it("returns PHYSICAL_DIMENSIONS_UNAVAILABLE for mm without declared dimensions", () => {
    const o: SvgExportOptions = { scale: 1, unit: "mm", profile: deck.profile };
    expectCode(exportDeckSvg(deck, o), "PHYSICAL_DIMENSIONS_UNAVAILABLE");
    expectCode(exportCardSvg(deck.cards[0]!, deck, o), "PHYSICAL_DIMENSIONS_UNAVAILABLE");
  });

  it("checks in the documented order: options, then profile id, then dimensions, then card", () => {
    const other = makeProfile({ dims: false, reservedBasis: "unknown", id: "other-profile" });
    const stranger = { ...deck.cards[0]!, cardId: "not-in-deck" };
    expectCode(exportCardSvg(stranger, deck, { scale: 0, unit: "mm", profile: other }), "INVALID_EXPORT_OPTIONS");
    expectCode(exportCardSvg(stranger, deck, { scale: 1, unit: "mm", profile: other }), "INVALID_FORMAT");
    expectCode(exportCardSvg(stranger, deck, { scale: 1, unit: "mm", profile: deck.profile }), "PHYSICAL_DIMENSIONS_UNAVAILABLE");
    expectCode(exportCardSvg(stranger, deck, PX(deck)), "UNKNOWN_CARD");
  });
});

describe("fresh validation first (Req 11.12, 12.14)", () => {
  it("returns INVALID_DECK with a report for a cast approved-but-invalid Deck", () => {
    const approved = makeDeck(makeProfile({ dims: false, reservedBasis: "unknown" }), true);
    const broken = cloneBefore(approved) as unknown as { cards: { cells: unknown[] }[] };
    broken.cards[0]!.cells = broken.cards[0]!.cells.slice(1);
    const bad = broken as unknown as Deck;
    expect(bad.approvals[bad.approvals.length - 1]?.state).toBe("approved");
    for (const r of [exportDeckSvg(bad, PX(bad)), exportCardSvg(bad.cards[1]!, bad, PX(bad))]) {
      expect(r.ok).toBe(false);
      if (r.ok) continue;
      expect(r.error.code).toBe("INVALID_DECK");
      expect(r.error.report.totalViolations).toBeGreaterThan(0);
      expect(r.error.report.violations.map((v) => v.code)).toContain("CELL_COUNT_MISMATCH");
    }
  });

  it("runs before the options, profile and card checks", () => {
    const deck = makeDeck(makeProfile({ dims: false, reservedBasis: "unknown" }), true);
    const broken = cloneBefore(deck) as unknown as { cards: { cells: unknown[] }[] };
    broken.cards[0]!.cells = [];
    const bad = broken as unknown as Deck;
    const stranger = { ...deck.cards[0]!, cardId: "not-in-deck" };
    const other = makeProfile({ dims: false, reservedBasis: "unknown", id: "other-profile" });
    expectCode(exportDeckSvg(bad, { scale: -1, unit: "cm" as "px", profile: other }), "INVALID_DECK");
    expectCode(exportCardSvg(stranger, bad, { scale: -1, unit: "mm", profile: other }), "INVALID_DECK");
  });
});

describe("content", () => {
  const unapproved = makeDeck(makeProfile({ dims: false, reservedBasis: "geometric-inference" }));
  const approved = makeDeck(makeProfile({ dims: false, reservedBasis: "geometric-inference" }), true);

  it("carries the caveat in a desc and in a visible text, and the metadata (Req 11.4, 11.6)", () => {
    const r = exportDeckSvg(unapproved, PX(unapproved));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toContain(`<desc>${SVG_CAVEAT}</desc>`);
    expect(r.value).toMatch(new RegExp(`<text [^>]*>${SVG_CAVEAT}</text>`));
    expect(r.value).toContain('profileId="svg-3x2"');
    expect(r.value).toContain('scale="2"');
    expect(r.value).toContain('unit="px"');
    expect(r.value).toContain('<verification field="reservedPositions" status="unverified" basis="geometric-inference" note="Test fixture."/>');
    for (const field of ["gridSize", "reservedPositions", "endHoles", "readOrder", "physicalDimensions"]) {
      expect(r.value).toContain(`field="${field}"`);
    }
  });

  it("labels px output as a schematic grid and mm output with declared dimensions", () => {
    const px = exportDeckSvg(unapproved, PX(unapproved));
    expect(px.ok && px.value).toContain('geometry="schematic-grid"');
    const withDims = makeDeck(makeProfile({ dims: true, reservedBasis: "unknown" }));
    const mm = exportDeckSvg(withDims, { scale: 1, unit: "mm", profile: withDims.profile });
    expect(mm.ok).toBe(true);
    if (mm.ok) {
      expect(mm.value).not.toContain("schematic-grid");
      expect(mm.value).toContain('unit="mm"');
    }
  });

  it("draws one lifted element per lifted cell and separately identified reserved elements (Req 11.4)", () => {
    const r = exportDeckSvg(unapproved, PX(unapproved));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Card a: read indexes 0 and 2 are lifted, 4 is inferred lifted. Card b has none.
    expect(count(r.value, 'class="lifted')).toBe(3);
    // B-1 (review 2026-12-01-group-b-svg-docs.md): no circle for an observed down cell.
    expect(r.value).not.toMatch(/class="(down|unresolved)"/);
    expect(r.value).toContain('id="c0-reserved-1-1" class="reserved"');
    expect(r.value).toContain('id="c1-reserved-1-1" class="reserved"');
  });

  it("places px cells at gridColumn x scale and gridRow x scale", () => {
    const r = exportDeckSvg(unapproved, PX(unapproved, 2));
    const compiled = compileProfile(unapproved.profile);
    if (!r.ok || !compiled.ok) throw new Error("fixture");
    const pos = compiled.value.readToGrid[2]!;
    expect(r.value).toContain(`id="c0-r2" class="lifted" cx="${pos.gridColumn * 2}" cy="${pos.gridRow * 2}" r="0.6"`);
  });

  it("places mm cells from the declared origin and pitches, times scale", () => {
    const withDims = makeDeck(makeProfile({ dims: true, reservedBasis: "unknown" }));
    const r = exportDeckSvg(withDims, { scale: 1.5, unit: "mm", profile: withDims.profile });
    const compiled = compileProfile(withDims.profile);
    if (!r.ok || !compiled.ok) throw new Error("fixture");
    const pos = compiled.value.readToGrid[0]!;
    const cx = (2 + pos.gridColumn * 5) * 1.5;
    const cy = (3 + pos.gridRow * 4) * 1.5;
    expect(r.value).toContain(`id="c0-r0" class="lifted" cx="${cx}" cy="${cy}" r="1.125"`);
  });

  it("marks each card of an unapproved deck as unapproved, and no card of an approved deck (Req 11.7)", () => {
    const u = exportDeckSvg(unapproved, PX(unapproved));
    const a = exportDeckSvg(approved, PX(approved));
    if (!u.ok || !a.ok) throw new Error("fixture");
    expect(count(u.value, ">unapproved</text>")).toBe(2);
    expect(a.value).not.toContain("unapproved");
    const one = exportCardSvg(unapproved.cards[1]!, unapproved, PX(unapproved));
    expect(one.ok && count(one.value, ">unapproved</text>")).toBe(1);
  });

  it("gives inferred cells the inferred class and data-provenance (Req 11.7)", () => {
    const r = exportDeckSvg(unapproved, PX(unapproved));
    if (!r.ok) throw new Error("fixture");
    expect(r.value).toMatch(/<circle id="c0-r4" class="lifted inferred"[^>]* data-provenance="repeat-inferred"/);
    expect(r.value).not.toMatch(/<circle id="c0-r0"[^>]*data-provenance/);
  });

  it("labels reserved elements 'inferred location' only for a geometric-inference basis (Req 11.10)", () => {
    const yes = exportDeckSvg(unapproved, PX(unapproved));
    const plain = makeDeck(makeProfile({ dims: false, reservedBasis: "unknown" }));
    const no = exportDeckSvg(plain, PX(plain));
    if (!yes.ok || !no.ok) throw new Error("fixture");
    expect(count(yes.value, "<title>inferred location</title>")).toBe(2);
    expect(no.value).not.toContain("inferred location");
  });

  it("escapes strings from data", () => {
    const r = exportDeckSvg(unapproved, PX(unapproved));
    if (!r.ok) throw new Error("fixture");
    expect(r.value).toContain('data-card-id="a&lt;b&amp;&quot;c&apos;"');
    expect(r.value).toContain("<title>SVG &lt;3x2&gt; &amp; test</title>");
    expect(r.value).not.toContain('a<b&"c');
  });

  it("formats numbers with at most three decimals and no trailing zeros", () => {
    const r = exportDeckSvg(unapproved, PX(unapproved, 1.23456));
    if (!r.ok) throw new Error("fixture");
    expect(r.value).toContain('scale="1.235"');
    expect(r.value).toMatch(/cy="2\.469"/);
    expect(r.value).not.toMatch(/="\d+\.\d*0"/);
  });

  it("is byte-identical for equal inputs, does not modify them, and ignores confidence", () => {
    const frozen = deepFreeze(cloneBefore(unapproved));
    const first = exportDeckSvg(frozen, PX(frozen));
    const second = exportDeckSvg(cloneBefore(unapproved), PX(unapproved));
    expect(first).toStrictEqual(second);
    expect(frozen).toStrictEqual(unapproved);
    const changed = cloneBefore(unapproved) as unknown as { cards: { cells: { initial: { restorationConfidence: number | null } }[] }[] };
    changed.cards[1]!.cells[0]!.initial.restorationConfidence = 0.25;
    expect(exportDeckSvg(changed as unknown as Deck, PX(unapproved))).toStrictEqual(first);
  });

  it("exports only the requested card from exportCardSvg", () => {
    const r = exportCardSvg(unapproved.cards[1]!, unapproved, PX(unapproved));
    if (!r.ok) throw new Error("fixture");
    expect(r.value).toContain('id="card-1"');
    expect(r.value).not.toContain('id="card-0"');
  });

  it("never claims physical readiness, in output or in source", () => {
    const r = exportDeckSvg(unapproved, PX(unapproved));
    if (!r.ok) throw new Error("fixture");
    const here = path.dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(path.join(here, "..", "svg", "exportSvg.ts"), "utf8");
    for (const word of FORBIDDEN) {
      expect(r.value.toLowerCase()).not.toContain(word);
      expect(source.toLowerCase()).not.toContain(word);
    }
  });
});
