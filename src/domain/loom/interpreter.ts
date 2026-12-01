/**
 * Interpreter and fabric (design.md, "Interpreter and fabric", "Loom semantics").
 *
 * Precondition order (first failure returned). Step 0, Req 8.19: a fresh `validateDeck` runs before everything
 * else, so an imported or cast approval record never authorizes execution; its failure is `INVALID_DECK` with the
 * report. Then: (1) configuration validity, the `validateLoomConfig` codes
 * (`INVALID_FORMAT` for a wrong shape or `profileId` mismatch first, then `INVALID_THREADS_PER_HOOK`,
 * `HOOK_MAPPING_NOT_CONFIGURED`, `UNSUPPORTED_HOOK_MAPPING`, `MIRROR_NOT_CONFIGURED`, `UNSUPPORTED_MIRROR`);
 * (2) `DECK_NOT_APPROVED`; (3) `UNRESOLVED_CELL`; (4) `FABRIC_TOO_LARGE`;
 * (5) `COLOUR_LAYER_OUT_OF_RANGE`, `INVALID_COLOUR_LAYER`.
 *
 * UNVERIFIED A5, A8: hook mappings and one-card-per-pass execution are not verified against the paper.
 * See .kiro/steering/jacquard-card-format.md (VERIFY list).
 */
import type { FabricCoordinate, PassIndex, ReadIndex, WarpIndex } from "../brand";
import { effectiveView } from "../card/card";
import { currentApproval } from "../deck/approval";
import { reportedError } from "../deck/internal";
import { validateDeck } from "../deck/validate";
import { LIMITS } from "../limits";
import { hookWarpIndices, warpCount } from "../profile/hookMapping";
import type { MachineProfile } from "../profile/machineProfile";
import type { DomainError, ReportedError, Result } from "../result";
import { err, makeError, ok } from "../result";
import type { Bit, Deck, LoomConfiguration, WeftColourLayer } from "../types";
import { validateLoomConfig } from "./config";
import type { FabricBuffer, FabricCell, FabricRow, ResolvedColours } from "./types";

/** Wrap one error as a ReportedError whose report holds just that violation (Req 12.14). */
export function withReport(error: DomainError): ReportedError {
  return { ...error, report: { violations: [error], totalViolations: 1 } };
}

function fail(error: DomainError): Result<never, ReportedError> {
  return err("report" in error ? (error as ReportedError) : withReport(error));
}

/** "warp" iff the coordinate is lifted in a rendered row, otherwise "weft". Never fails. */
export function fabricCellAt(buf: FabricBuffer, c: FabricCoordinate): FabricCell {
  const row = buf.rows[c.passIndex];
  if (row === undefined) return "weft";
  // liftedWarpIndices is ascending, so binary search.
  let lo = 0;
  let hi = row.liftedWarpIndices.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const w = row.liftedWarpIndices[mid] as number;
    if (w === c.warpIndex) return "warp";
    if (w < c.warpIndex) lo = mid + 1;
    else hi = mid - 1;
  }
  return "weft";
}

/** Rectangular view of the rendered rows, built on demand. Never fails. */
export function fabricToCells(buf: FabricBuffer): readonly (readonly FabricCell[])[] {
  return buf.rows.map((row) => {
    const cells: FabricCell[] = new Array<FabricCell>(buf.warpCount).fill("weft");
    for (const w of row.liftedWarpIndices) cells[w] = "warp";
    return cells;
  });
}

/**
 * Card bits ordered by readIndex (1 lifted, 0 down). There is no fallback for an absent value.
 *
 * Errors, in check order: `CARD_INDEX_OUT_OF_RANGE` (cardIndex not an integer in `[0, card count - 1]`, Req 12.11),
 * `UNRESOLVED_CELL` (with card and readIndex).
 */
export function decodeCard(deck: Deck, cardIndex: number): Result<readonly Bit[]> {
  if (typeof cardIndex !== "number" || !Number.isInteger(cardIndex) || cardIndex < 0 || cardIndex >= deck.cards.length) {
    return err(
      makeError("CARD_INDEX_OUT_OF_RANGE", `Card index ${String(cardIndex)} is outside 0 to ${deck.cards.length - 1}.`),
    );
  }
  const card = deck.cards[cardIndex];
  if (card === undefined) return err(makeError("CARD_INDEX_OUT_OF_RANGE", `Card index ${cardIndex}.`));
  const bits: Bit[] = [];
  for (let readIndex = 0; readIndex < card.cells.length; readIndex += 1) {
    const cell = card.cells[readIndex];
    const value = cell === undefined ? undefined : effectiveView(cell).effectiveValue;
    if (value === undefined) {
      return err(
        makeError("UNRESOLVED_CELL", `Card "${card.cardId}", readIndex ${readIndex}.`, `cards[${cardIndex}].cells[${readIndex}]`),
      );
    }
    bits.push(value);
  }
  return ok(bits);
}

const COLOUR_LABEL = "user-supplied colour layer (not stored on punched cards)";

function invalidLayer(detail: string, path?: string): Result<never> {
  return err(makeError("INVALID_COLOUR_LAYER", detail, path));
}

function isColour(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/**
 * Resolve the colour layer for a fabric. Order: structure (`INVALID_COLOUR_LAYER`), then positions outside the
 * fabric (`COLOUR_LAYER_OUT_OF_RANGE`), then duplicate entries and threads or passes with no colour and no default
 * (`INVALID_COLOUR_LAYER`). Colours come from this layer only; nothing here invents one.
 */
function resolveColours(layer: unknown, warps: number, passes: number): Result<ResolvedColours> {
  if (typeof layer !== "object" || layer === null || Array.isArray(layer)) return invalidLayer("Expected an object.");
  const l = layer as Record<string, unknown>;
  if (l["schemaVersion"] !== 1) return invalidLayer(`schemaVersion ${String(l["schemaVersion"])}.`, "schemaVersion");
  if (l["label"] !== COLOUR_LABEL) return invalidLayer("The label is not the user-supplied colour layer label.", "label");
  const defaultWeft = l["defaultWeftColour"];
  const defaultWarp = l["defaultWarpColour"];
  if (defaultWeft !== undefined && !isColour(defaultWeft)) return invalidLayer("Not a colour.", "defaultWeftColour");
  if (defaultWarp !== undefined && !isColour(defaultWarp)) return invalidLayer("Not a colour.", "defaultWarpColour");

  const lists = [
    { key: "passColours", indexKey: "passIndex", size: passes },
    { key: "warpColours", indexKey: "warpIndex", size: warps },
  ] as const;
  const entries: { index: number; colour: string }[][] = [];
  for (const { key, indexKey } of lists) {
    const list = l[key];
    if (!Array.isArray(list)) return invalidLayer("Expected an array.", key);
    const parsed: { index: number; colour: string }[] = [];
    for (let i = 0; i < list.length; i += 1) {
      const entry: unknown = list[i];
      const path = `${key}[${i}]`;
      if (typeof entry !== "object" || entry === null) return invalidLayer("Expected an object.", path);
      const e = entry as Record<string, unknown>;
      const index = e[indexKey];
      if (typeof index !== "number" || !Number.isInteger(index)) return invalidLayer(`${indexKey} is not an integer.`, `${path}.${indexKey}`);
      if (!isColour(e["colour"])) return invalidLayer("Not a colour.", `${path}.colour`);
      parsed.push({ index, colour: e["colour"] });
    }
    entries.push(parsed);
  }
  const [passEntries, warpEntries] = entries as [typeof entries[number], typeof entries[number]];

  for (const [idx, { key, indexKey, size }] of lists.entries()) {
    const parsed = idx === 0 ? passEntries : warpEntries;
    for (let i = 0; i < parsed.length; i += 1) {
      const index = (parsed[i] as { index: number }).index;
      if (index < 0 || index >= size) {
        return err(
          makeError("COLOUR_LAYER_OUT_OF_RANGE", `${indexKey} ${index} is outside 0 to ${size - 1}.`, `${key}[${i}].${indexKey}`),
        );
      }
    }
  }

  const fill = (parsed: { index: number; colour: string }[], size: number, fallback: string | undefined, key: string): Result<string[]> => {
    const out: (string | undefined)[] = new Array<string | undefined>(size).fill(undefined);
    for (const { index, colour } of parsed) {
      if (out[index] !== undefined) return invalidLayer(`Index ${index} has two colours.`, key);
      out[index] = colour;
    }
    for (let i = 0; i < size; i += 1) {
      if (out[i] === undefined) {
        if (fallback === undefined) return invalidLayer(`Index ${i} has no colour and there is no default.`, key);
        out[i] = fallback;
      }
    }
    return ok(out as string[]);
  };
  const weft = fill(passEntries, passes, defaultWeft as string | undefined, "passColours");
  if (!weft.ok) return weft;
  const warp = fill(warpEntries, warps, defaultWarp as string | undefined, "warpColours");
  if (!warp.ok) return warp;
  return ok({ label: "user-supplied colour layer", warpColourByIndex: warp.value, weftColourByPass: weft.value });
}

function formatCount(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** What the preconditions establish for a run. */
export interface RunPlan {
  readonly deck: Deck;
  readonly config: LoomConfiguration;
  readonly warpCount: number;
  readonly passCount: number;
  readonly colours?: ResolvedColours;
}

/**
 * The fixed precondition order for `create`, `runToEnd` and `passResult`. Fresh deck validation comes first
 * (Req 8.19). Every error comes back as a ReportedError (Req 12.14).
 */
export function checkPreconditions(deck: Deck, cfg: LoomConfiguration): Result<RunPlan, ReportedError> {
  const valid = validateDeck(deck);
  if (!valid.ok) return valid;

  const config = validateLoomConfig(cfg, deck.profile);
  if (!config.ok) return fail(config.error);

  if (currentApproval(deck) !== "approved") {
    return fail(makeError("DECK_NOT_APPROVED"));
  }
  for (let c = 0; c < deck.cards.length; c += 1) {
    const decoded = decodeCard(deck, c);
    if (!decoded.ok) return fail(decoded.error);
  }

  const warps = warpCount(deck.profile, config.value);
  if (!warps.ok) return fail(warps.error);
  const passes = deck.cards.length;
  if (warps.value * passes > LIMITS.maxFabricCells) {
    return fail(
      makeError(
        "FABRIC_TOO_LARGE",
        `Warp count ${formatCount(warps.value)}, pass count ${formatCount(passes)}, cap ${formatCount(LIMITS.maxFabricCells)} cells.`,
      ),
    );
  }

  const base = { deck, config: config.value, warpCount: warps.value, passCount: passes };
  if (config.value.colourLayer === undefined) return ok(base);
  const colours = resolveColours(config.value.colourLayer as WeftColourLayer, warps.value, passes);
  if (!colours.ok) return fail(colours.error);
  return ok({ ...base, colours: colours.value });
}

/** One row for a pass, with no precondition checks. The caller has run `checkPreconditions`. */
export function computeRow(deck: Deck, cfg: LoomConfiguration, passIndex: number): Result<FabricRow> {
  const bits = decodeCard(deck, passIndex);
  if (!bits.ok) return bits;
  const liftedHooks: ReadIndex[] = [];
  const warps: number[] = [];
  for (let hook = 0; hook < bits.value.length; hook += 1) {
    if (bits.value[hook] !== 1) continue;
    const indices = hookWarpIndices(deck.profile, cfg, hook as ReadIndex);
    if (!indices.ok) return indices;
    liftedHooks.push(hook as ReadIndex);
    for (const w of indices.value) warps.push(w);
  }
  warps.sort((a, b) => a - b);
  return ok({ passIndex: passIndex as PassIndex, liftedHooks, liftedWarpIndices: warps as unknown as WarpIndex[] });
}

/** An empty buffer for a plan. */
export function emptyBuffer(plan: RunPlan, disclaimer: FabricBuffer["disclaimer"]): FabricBuffer {
  const base = { warpCount: plan.warpCount, passCount: plan.passCount, rows: [] as FabricRow[], disclaimer };
  return plan.colours === undefined ? base : { ...base, colours: plan.colours };
}

/**
 * One fabric row for a pass.
 *
 * Errors, in the precondition order above, then `SEEK_OUT_OF_RANGE` (passIndex not an integer in
 * `[0, passCount - 1]`).
 * Fresh validation (Req 8.19, 12.14): `INVALID_DECK` with the report is returned first, before any precondition below.
 */
export function passResult(deck: Deck, cfg: LoomConfiguration, passIndex: PassIndex): Result<FabricRow, ReportedError> {
  const plan = checkPreconditions(deck, cfg);
  if (!plan.ok) return plan;
  if (typeof passIndex !== "number" || !Number.isInteger(passIndex) || passIndex < 0 || passIndex >= plan.value.passCount) {
    return fail(
      makeError("SEEK_OUT_OF_RANGE", `passIndex ${String(passIndex)} is outside 0 to ${plan.value.passCount - 1}.`),
    );
  }
  const row = computeRow(plan.value.deck, plan.value.config, passIndex);
  return row.ok ? row : fail(row.error);
}

/**
 * Fabric coordinate of one thread of one hook in one pass, after hook mapping and mirror.
 *
 * Errors, in check order: the `hookWarpIndices` checks (`INVALID_THREADS_PER_HOOK`, `HOOK_MAPPING_NOT_CONFIGURED`,
 * `UNSUPPORTED_HOOK_MAPPING`, `MIRROR_NOT_CONFIGURED`, `UNSUPPORTED_MIRROR`, `READ_INDEX_OUT_OF_RANGE`),
 * `POSITION_OUT_OF_RANGE` (threadOffset not an integer in `[0, threadsPerHook)`, Req 3.7),
 * `SEEK_OUT_OF_RANGE` (passIndex non-integer or negative, Req 4.11).
 */
export function fabricCoordinate(
  readIndex: ReadIndex,
  threadOffset: number,
  passIndex: PassIndex,
  cfg: LoomConfiguration,
  profile: MachineProfile,
): Result<FabricCoordinate> {
  const indices = hookWarpIndices(profile, cfg, readIndex);
  if (!indices.ok) return indices;
  const t = cfg.threadsPerHook;
  if (typeof threadOffset !== "number" || !Number.isInteger(threadOffset) || threadOffset < 0 || threadOffset >= t) {
    return err(makeError("POSITION_OUT_OF_RANGE", `threadOffset ${String(threadOffset)} is outside 0 to ${t - 1}.`));
  }
  if (typeof passIndex !== "number" || !Number.isInteger(passIndex) || passIndex < 0) {
    return err(makeError("SEEK_OUT_OF_RANGE", `passIndex ${String(passIndex)} must be a non-negative integer.`));
  }
  // Both mappings are increasing in k before mirror, so the k-th thread is sorted[k], or sorted[t - 1 - k] when mirrored.
  const warpIndex = indices.value[cfg.mirror === "mirrored" ? t - 1 - threadOffset : threadOffset] as WarpIndex;
  return ok({ warpIndex, passIndex });
}
