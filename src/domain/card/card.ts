/**
 * Card construction and read access (design.md, "Deck operations, edits and approval").
 * Implemented in task 6.1.
 */
import type { MachineProfile } from "../profile/machineProfile";
import type { Result } from "../result";
import { err, makeError, ok } from "../result";
import { LIMITS } from "../limits";
import { isUnitInterval, locateCell } from "../deck/internal";
import type { Card, CellInitial, Cell, Deck, EffectiveView, Evidence, RawObservation } from "../types";

/**
 * Input for one cell. Detection observes holes; it does not evaluate restoration
 * correctness, so a seed carries no numeric confidence (Req 12.2).
 *
 * `initial`, when given, has no `restorationConfidence` field: `createCard` always sets it to `null`.
 * When `initial` is absent, the cell is `observed` if `raw.value` is present, otherwise `ambiguous`
 * with no effective value and evidence "no observation".
 */
export interface CellSeed {
  readonly raw: RawObservation;
  readonly initial?: Omit<CellInitial, "restorationConfidence">;
}

const NO_OBSERVATION: Evidence = { text: "no observation", refs: [] };
const OBSERVED_EVIDENCE: Evidence = { text: "Read from the raw observation.", refs: [] };

/** Copy only the defined fields, so absent stays absent (never `undefined` keys). */
function copyRaw(raw: RawObservation): RawObservation {
  const out: { value?: 0 | 1; holeLikelihood?: number } = {};
  if (raw.value !== undefined) out.value = raw.value;
  if (raw.holeLikelihood !== undefined) out.holeLikelihood = raw.holeLikelihood;
  return out;
}

function initialFrom(
  seed: CellSeed,
  index: number,
): Result<CellInitial> {
  const raw = seed.raw;
  if (raw.holeLikelihood !== undefined && !isUnitInterval(raw.holeLikelihood)) {
    return err(
      makeError(
        "PROBABILITY_OUT_OF_RANGE",
        `holeLikelihood ${String(raw.holeLikelihood)} at readIndex ${index}.`,
        `cells[${index}].raw.holeLikelihood`,
      ),
    );
  }
  const given = seed.initial;
  if (given === undefined) {
    if (raw.value !== undefined) {
      return ok({ effectiveValue: raw.value, provenance: "observed", restorationConfidence: null, evidence: OBSERVED_EVIDENCE });
    }
    return ok({ provenance: "ambiguous", restorationConfidence: null, evidence: NO_OBSERVATION });
  }
  if (given.provenance !== "observed" && given.provenance !== "ambiguous") {
    return err(
      makeError(
        "INVALID_PROVENANCE",
        `Seed provenance "${String(given.provenance)}" at readIndex ${index}; only observed or ambiguous is allowed.`,
        `cells[${index}].initial.provenance`,
      ),
    );
  }
  if (given.evidence !== undefined && typeof given.evidence.text === "string" && given.evidence.text.length > LIMITS.maxEvidenceChars) {
    return err(
      makeError("EVIDENCE_TOO_LONG", `readIndex ${index}.`, `cells[${index}].initial.evidence.text`),
    );
  }
  if (given.provenance === "observed") {
    if (raw.value === undefined) {
      return err(makeError("OBSERVED_WITHOUT_OBSERVATION", `readIndex ${index}.`, `cells[${index}].raw.value`));
    }
    // An observed cell shows exactly its raw value; a seed cannot replace it (restoration principles).
    if (given.effectiveValue !== undefined && given.effectiveValue !== raw.value) {
      return err(
        makeError(
          "INVALID_PROVENANCE",
          `Observed seed at readIndex ${index} gives a value different from its raw observation.`,
          `cells[${index}].initial.effectiveValue`,
        ),
      );
    }
    return ok({ effectiveValue: raw.value, provenance: "observed", restorationConfidence: null, evidence: given.evidence });
  }
  // ambiguous: no effective value (an ambiguous value is written only by the approval policy).
  if (given.effectiveValue !== undefined) {
    return err(
      makeError(
        "INVALID_PROVENANCE",
        `Ambiguous seed at readIndex ${index} carries a value.`,
        `cells[${index}].initial.effectiveValue`,
      ),
    );
  }
  return ok({ provenance: "ambiguous", restorationConfidence: null, evidence: given.evidence });
}

/**
 * Build a Card from observations, one seed per readable position, in readIndex order.
 *
 * Every created cell has `restorationConfidence: null` (not evaluated). It is never `0`, never
 * undefined, and never a number: only `setInferred` assigns a numeric value.
 *
 * Seed provenance is `observed` or `ambiguous` only (Req 12.10).
 *
 * Errors (first failure returned, in check order; no order requirement beyond this list):
 * - `CELL_COUNT_MISMATCH`: `observations.length !== profile.readableCount`.
 * - `INVALID_PROVENANCE`: a seed's initial provenance is not `observed` or `ambiguous`
 *   (`repeat-inferred`, `symmetry-inferred` and `user-edited` are rejected).
 * - `OBSERVED_WITHOUT_OBSERVATION`: a seed asks for `observed` without `raw.value`.
 * - `PROBABILITY_OUT_OF_RANGE`: `raw.holeLikelihood` present but not a finite number in [0, 1].
 * - `EVIDENCE_TOO_LONG`: a seed's evidence text exceeds 1,000 characters.
 */
export function createCard(
  profile: MachineProfile,
  cardId: string,
  observations: readonly CellSeed[],
): Result<Card> {
  if (observations.length !== profile.readableCount) {
    return err(
      makeError(
        "CELL_COUNT_MISMATCH",
        `Card "${cardId}" has ${observations.length} seeds; the profile has ${profile.readableCount} readable positions.`,
      ),
    );
  }
  const cells: Cell[] = [];
  for (let index = 0; index < observations.length; index += 1) {
    const seed = observations[index];
    if (seed === undefined) {
      return err(makeError("CELL_COUNT_MISMATCH", `Seed ${index} is missing.`));
    }
    const initial = initialFrom(seed, index);
    if (!initial.ok) return initial;
    cells.push({ raw: copyRaw(seed.raw), initial: initial.value, history: [] });
  }
  return ok({ schemaVersion: 1, cardId, cells });
}

/**
 * Look up one cell by card id and readIndex.
 *
 * Errors, in check order: `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE`.
 */
export function getCell(deck: Deck, cardId: string, readIndex: number): Result<Cell> {
  const located = locateCell(deck, cardId, readIndex);
  return located.ok ? ok(located.value.cell) : located;
}

/**
 * Fold a cell's history over its initial state. Derived, never stored. A `null`
 * restorationConfidence stays `null`. Never fails.
 */
export function effectiveView(cell: Cell): EffectiveView {
  let value = cell.initial.effectiveValue;
  let provenance: EffectiveView["provenance"] = cell.initial.provenance;
  let confidence = cell.initial.restorationConfidence;
  let evidence = cell.initial.evidence;
  for (const entry of cell.history) {
    switch (entry.kind) {
      case "user-edit":
        // Confidence and evidence are untouched by a human edit.
        value = entry.newValue;
        provenance = "user-edited";
        break;
      case "inference":
        value = entry.value;
        provenance = entry.provenance;
        confidence = entry.confidence;
        evidence = entry.evidence;
        break;
      case "undo":
        value = entry.restoredValue;
        provenance = entry.restoredProvenance;
        break;
      case "withdrawal":
        value = entry.restored.value;
        provenance = entry.restored.provenance;
        confidence = entry.restored.confidence;
        evidence = entry.restored.evidence;
        break;
    }
  }
  const view: {
    effectiveValue?: 0 | 1;
    provenance: EffectiveView["provenance"];
    restorationConfidence: number | null;
    evidence: Evidence;
    holeLikelihood?: number;
  } = { provenance, restorationConfidence: confidence, evidence };
  if (value !== undefined) view.effectiveValue = value;
  if (cell.raw.holeLikelihood !== undefined) view.holeLikelihood = cell.raw.holeLikelihood;
  return view;
}
