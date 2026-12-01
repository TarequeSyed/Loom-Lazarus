/**
 * Deck validation (design.md, "Validation"). Implemented in task 6.5.
 * `validateProfile` already exists in `profile/machineProfile.ts`.
 *
 * Two passes. The shape pass walks the schema (`io/schema.ts`), so an absent required field is reported as
 * `MISSING_REQUIRED_FIELD` and is never defaulted. The semantic pass replays each cell's history over its initial
 * state and checks every rule against the view before each entry. Nothing is modified, repaired or clamped.
 */
import type { DomainError, ReportedError, Result } from "../result";
import { err, makeError, ok } from "../result";
import { LIMITS, SUPPORTED_SCHEMA_VERSIONS } from "../limits";
import { DECK_NODE, walkSchema } from "../io/schema";
import { validateProfile } from "../profile/machineProfile";
import { hasText, isUnitInterval, reportedError, structurallyEqual } from "./internal";
import type { Bit, Cell, Deck, EditEntry, Evidence, InferenceEntry, PreviousFields, Provenance, UserEditEntry } from "../types";

/**
 * Validate unknown input as a Deck. Violations are collected (up to 100, with a total count) and the input is never
 * modified, repaired, clamped or defaulted.
 *
 * The wrapper error is `INVALID_DECK` with a report; `report.violations[0].code` carries the specific code. Codes
 * that can appear in the report: `UNSUPPORTED_SCHEMA_VERSION`, `INVALID_PROFILE`, `PROFILE_COUNT_MISMATCH`,
 * `DECK_SIZE_OUT_OF_RANGE`, `DUPLICATE_CARD_ID`, `CELL_COUNT_MISMATCH`, `OBSERVED_WITHOUT_OBSERVATION`,
 * `PROBABILITY_OUT_OF_RANGE`, `MISSING_REQUIRED_FIELD`, `INVALID_PROVENANCE`, `EVIDENCE_REQUIRED`,
 * `EVIDENCE_TOO_LONG`, `INVALID_EDIT_HISTORY`, `INVALID_APPROVAL_HISTORY`, `DUPLICATE_ACTION_ID`,
 * `HOOK_MAPPING_INVALID`, `UNRESOLVED_CELL` (approved deck with an unresolved cell).
 * A value of the wrong JSON type (for example a string where a number is expected) is reported as `INVALID_FORMAT`.
 *
 * Code assignments (Req 6.15):
 * - Empty approval list, or approval sequences not contiguous from 1: `INVALID_APPROVAL_HISTORY`.
 * - Duplicate Action_Id anywhere in the Deck (entries and approval records): `DUPLICATE_ACTION_ID`.
 * - Inconsistent entry sequence (not `1..lastEntrySequence` without gap or repeat) or a tampered
 *   `lastEntrySequence`: `INVALID_EDIT_HISTORY`.
 * - Profile violations inside a Deck keep the profile's own codes, including `HOOK_MAPPING_INVALID`.
 */
export function validateDeck(d: unknown): Result<Deck, ReportedError> {
  const shape = checkShape(d);
  if (shape.length > 0) return fail(shape);
  const violations = checkSemantics(d as Deck);
  if (violations.length > 0) return fail(violations);
  return ok(d as Deck);
}

function fail(violations: readonly DomainError[]): Result<never, ReportedError> {
  return err(reportedError("INVALID_DECK", violations, `${violations.length} violation(s).`));
}

// ---------------------------------------------------------------------------
// Shape pass
// ---------------------------------------------------------------------------

const PROBABILITY_FIELD = /(^|\.)(holeLikelihood|restorationConfidence|confidence)$/;

function checkShape(d: unknown): DomainError[] {
  if (typeof d !== "object" || d === null || Array.isArray(d)) {
    return [makeError("INVALID_FORMAT", "Expected a Deck object.")];
  }
  const record = d as Record<string, unknown>;
  const version = record["schemaVersion"];
  if (typeof version === "number" && !SUPPORTED_SCHEMA_VERSIONS.includes(version)) {
    return [makeError("UNSUPPORTED_SCHEMA_VERSION", `Deck schemaVersion ${version}.`, "schemaVersion")];
  }
  const out: DomainError[] = [];
  for (const problem of walkSchema(d, DECK_NODE)) {
    // Unknown fields are the importer's concern (Req 7.13); the in-memory validator ignores them.
    if (problem.code === "UNKNOWN_FIELD") continue;
    // A non-finite probability or confidence is a range violation, not a format one (Req 17.1).
    if (
      problem.code === "INVALID_FORMAT" &&
      problem.path !== undefined &&
      PROBABILITY_FIELD.test(problem.path) &&
      problem.message.includes("non-finite number")
    ) {
      out.push(makeError("PROBABILITY_OUT_OF_RANGE", "The value is not a finite number in [0, 1].", problem.path));
      continue;
    }
    out.push(problem);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Semantic pass
// ---------------------------------------------------------------------------

interface View {
  value: Bit | undefined;
  provenance: Provenance;
  confidence: number | null;
  evidence: Evidence;
}

const INFERENCE_PROVENANCES: readonly string[] = ["repeat-inferred", "symmetry-inferred", "ambiguous"];
const INITIAL_PROVENANCES: readonly string[] = ["observed", "repeat-inferred", "symmetry-inferred", "ambiguous"];
const APPROVAL_STATES: readonly string[] = ["unapproved", "approved"];
const APPROVAL_CAUSES: readonly string[] = ["init", "approve", "revoke", "edit", "undo", "structure", "withdrawal"];

function isBit(value: unknown): value is Bit {
  return value === 0 || value === 1;
}

function checkConfidence(value: number | null, path: string, out: DomainError[]): void {
  if (value !== null && !isUnitInterval(value)) {
    out.push(makeError("PROBABILITY_OUT_OF_RANGE", `${String(value)} is not in [0, 1].`, path));
  }
}

function checkEvidenceLength(evidence: Evidence, path: string, out: DomainError[]): void {
  if (evidence.text.length > LIMITS.maxEvidenceChars) {
    out.push(makeError("EVIDENCE_TOO_LONG", `${evidence.text.length} characters.`, `${path}.text`));
  }
}

function asPrevious(view: View): PreviousFields {
  const fields: { value?: Bit; provenance: Provenance; confidence: number | null; evidence: Evidence } = {
    provenance: view.provenance,
    confidence: view.confidence,
    evidence: view.evidence,
  };
  if (view.value !== undefined) fields.value = view.value;
  return fields;
}

function checkSemantics(deck: Deck): DomainError[] {
  const out: DomainError[] = [];

  const profile = validateProfile(deck.profile);
  if (!profile.ok) {
    for (const v of profile.error.report.violations) {
      out.push({ ...v, path: v.path === undefined || v.path === "" ? "profile" : `profile.${v.path}` });
    }
  }

  if (deck.cards.length < 1 || deck.cards.length > LIMITS.maxCardsPerDeck) {
    out.push(makeError("DECK_SIZE_OUT_OF_RANGE", `${deck.cards.length} cards.`, "cards"));
  }

  const cardIds = new Set<string>();
  const entryIds = new Set<string>();
  const sequences: { sequence: number; path: string }[] = [];

  deck.cards.forEach((card, cardIndex) => {
    const cardPath = `cards[${cardIndex}]`;
    if (!SUPPORTED_SCHEMA_VERSIONS.includes(card.schemaVersion)) {
      out.push(makeError("UNSUPPORTED_SCHEMA_VERSION", `Card schemaVersion ${String(card.schemaVersion)}.`, `${cardPath}.schemaVersion`));
    }
    if (cardIds.has(card.cardId)) out.push(makeError("DUPLICATE_CARD_ID", `Card "${card.cardId}".`, `${cardPath}.cardId`));
    cardIds.add(card.cardId);
    if (profile.ok && card.cells.length !== deck.profile.readableCount) {
      out.push(
        makeError("CELL_COUNT_MISMATCH", `${card.cells.length} cells; expected ${deck.profile.readableCount}.`, `${cardPath}.cells`),
      );
    }
    card.cells.forEach((cell, readIndex) => {
      const finalView = checkCell(cell, `${cardPath}.cells[${readIndex}]`, entryIds, sequences, out);
      if (finalView !== undefined && deck.approvals[deck.approvals.length - 1]?.state === "approved" && finalView.value === undefined) {
        out.push(
          makeError("UNRESOLVED_CELL", `Card "${card.cardId}", readIndex ${readIndex}.`, `${cardPath}.cells[${readIndex}]`),
        );
      }
    });
  });

  checkSequences(deck.lastEntrySequence, sequences, out);
  checkApprovals(deck, out);

  const calibration = deck.confidenceCalibration;
  if (typeof calibration === "string" && calibration !== "uncalibrated") {
    out.push(makeError("INVALID_FORMAT", `confidenceCalibration "${calibration}".`, "confidenceCalibration"));
  } else if (typeof calibration === "object" && !hasText(calibration.benchmarkRef)) {
    out.push(makeError("INVALID_FORMAT", "benchmarkRef must be a non-empty string.", "confidenceCalibration.benchmarkRef"));
  }
  return out;
}

/** Checks one cell and returns its final view, or undefined when the initial state is too broken to replay. */
function checkCell(
  cell: Cell,
  path: string,
  entryIds: Set<string>,
  sequences: { sequence: number; path: string }[],
  out: DomainError[],
): View | undefined {
  const raw = cell.raw;
  if (raw.value !== undefined && !isBit(raw.value)) {
    out.push(makeError("INVALID_FORMAT", `raw.value ${String(raw.value)} is not 0 or 1.`, `${path}.raw.value`));
  }
  if (raw.holeLikelihood !== undefined && !isUnitInterval(raw.holeLikelihood)) {
    out.push(makeError("PROBABILITY_OUT_OF_RANGE", `${String(raw.holeLikelihood)} is not in [0, 1].`, `${path}.raw.holeLikelihood`));
  }

  const initial = cell.initial;
  const ip = `${path}.initial`;
  if (!INITIAL_PROVENANCES.includes(initial.provenance)) {
    out.push(makeError("INVALID_PROVENANCE", `Initial provenance "${String(initial.provenance)}".`, `${ip}.provenance`));
    return undefined;
  }
  if (initial.effectiveValue !== undefined && !isBit(initial.effectiveValue)) {
    out.push(makeError("INVALID_FORMAT", `effectiveValue ${String(initial.effectiveValue)} is not 0 or 1.`, `${ip}.effectiveValue`));
  }
  checkConfidence(initial.restorationConfidence, `${ip}.restorationConfidence`, out);
  checkEvidenceLength(initial.evidence, `${ip}.evidence`, out);
  if (initial.provenance === "observed") {
    if (raw.value === undefined) {
      out.push(makeError("OBSERVED_WITHOUT_OBSERVATION", "Observed cell without a raw value.", `${ip}.provenance`));
    } else if (initial.effectiveValue !== raw.value) {
      out.push(makeError("INVALID_PROVENANCE", "An observed cell must show its raw value.", `${ip}.effectiveValue`));
    }
  }
  if ((initial.provenance === "repeat-inferred" || initial.provenance === "symmetry-inferred") && !hasText(initial.evidence.text)) {
    out.push(makeError("EVIDENCE_REQUIRED", "An inferred cell needs evidence.", `${ip}.evidence.text`));
  }
  if (initial.provenance === "ambiguous" && initial.effectiveValue !== undefined) {
    out.push(makeError("INVALID_PROVENANCE", "An ambiguous cell has a value without a policy entry.", `${ip}.effectiveValue`));
  }

  const view: View = {
    value: initial.effectiveValue,
    provenance: initial.provenance,
    confidence: initial.restorationConfidence,
    evidence: initial.evidence,
  };
  const earlier = new Map<string, EditEntry>();
  const undone = new Set<string>();
  const withdrawn = new Set<string>();
  let lastSequence = 0;

  cell.history.forEach((entry, index) => {
    const ep = `${path}.history[${index}]`;
    if (entryIds.has(entry.actionId)) {
      out.push(makeError("DUPLICATE_ACTION_ID", `Action id "${entry.actionId}".`, `${ep}.actionId`));
    }
    entryIds.add(entry.actionId);
    sequences.push({ sequence: entry.sequence, path: `${ep}.sequence` });
    if (!(entry.sequence > lastSequence)) {
      out.push(makeError("INVALID_EDIT_HISTORY", "Entry sequence numbers must increase within a cell.", `${ep}.sequence`));
    }
    lastSequence = Math.max(lastSequence, entry.sequence);

    switch (entry.kind) {
      case "user-edit":
        checkUserEdit(entry, view, ep, out);
        view.value = entry.newValue;
        view.provenance = "user-edited";
        break;
      case "inference":
        checkInference(entry, view, ep, out);
        view.value = entry.value;
        view.provenance = entry.provenance;
        view.confidence = entry.confidence;
        view.evidence = entry.evidence;
        break;
      case "undo": {
        const target = earlier.get(entry.reverses);
        if (target === undefined || target.kind !== "user-edit" || undone.has(target.actionId)) {
          out.push(
            makeError("INVALID_EDIT_HISTORY", `Undo must reverse an earlier, un-reversed user edit of this cell.`, `${ep}.reverses`),
          );
        } else {
          if (entry.restoredValue !== target.previousValue || entry.restoredProvenance !== target.previousProvenance) {
            out.push(makeError("INVALID_EDIT_HISTORY", "Undo must restore the reversed edit's earlier value.", ep));
          }
          undone.add(target.actionId);
        }
        view.value = entry.restoredValue;
        view.provenance = entry.restoredProvenance;
        break;
      }
      case "withdrawal": {
        const target = earlier.get(entry.reverses);
        if (target === undefined || target.kind !== "inference" || withdrawn.has(target.actionId)) {
          out.push(
            makeError(
              "INVALID_EDIT_HISTORY",
              "A withdrawal must reverse an earlier, un-withdrawn inference of this cell.",
              `${ep}.reverses`,
            ),
          );
        } else {
          if (!structurallyEqual(entry.restored, target.previous)) {
            out.push(makeError("INVALID_EDIT_HISTORY", "restored must equal the withdrawn inference's previous.", `${ep}.restored`));
          }
          withdrawn.add(target.actionId);
        }
        checkConfidence(entry.restored.confidence, `${ep}.restored.confidence`, out);
        view.value = entry.restored.value;
        view.provenance = entry.restored.provenance;
        view.confidence = entry.restored.confidence;
        view.evidence = entry.restored.evidence;
        break;
      }
    }
    earlier.set(entry.actionId, entry);
  });
  return view;
}

function checkUserEdit(entry: UserEditEntry, view: View, path: string, out: DomainError[]): void {
  if (!isBit(entry.newValue)) {
    out.push(makeError("INVALID_FORMAT", `newValue ${String(entry.newValue)} is not 0 or 1.`, `${path}.newValue`));
  }
  if (entry.previousValue !== view.value || entry.previousProvenance !== view.provenance) {
    out.push(makeError("INVALID_EDIT_HISTORY", "The edit's earlier value does not match the view before it.", path));
  }
  if (!hasText(entry.editNote)) {
    out.push(makeError("INVALID_EDIT_HISTORY", "A user edit needs a non-empty note.", `${path}.editNote`));
  } else if (entry.editNote.length > LIMITS.maxEditNoteChars) {
    out.push(makeError("EVIDENCE_TOO_LONG", `Edit note has ${entry.editNote.length} characters.`, `${path}.editNote`));
  }
  if (!APPROVAL_STATES.includes(entry.approvalBefore)) {
    out.push(makeError("INVALID_FORMAT", `approvalBefore "${String(entry.approvalBefore)}".`, `${path}.approvalBefore`));
  }
}

function checkInference(entry: InferenceEntry, view: View, path: string, out: DomainError[]): void {
  if (!INFERENCE_PROVENANCES.includes(entry.provenance)) {
    out.push(makeError("INVALID_PROVENANCE", `Inference provenance "${String(entry.provenance)}".`, `${path}.provenance`));
  }
  if (!structurallyEqual(entry.previous, asPrevious(view))) {
    out.push(makeError("INVALID_EDIT_HISTORY", "previous does not match the view before the inference.", `${path}.previous`));
  }
  // Inference never overrides an observation or an un-reversed human decision (restoration principles).
  if (view.provenance === "observed" || view.provenance === "user-edited") {
    out.push(makeError("INVALID_EDIT_HISTORY", `An inference over a ${view.provenance} cell is not allowed.`, path));
  }
  if (entry.value !== undefined && !isBit(entry.value)) {
    out.push(makeError("INVALID_FORMAT", `value ${String(entry.value)} is not 0 or 1.`, `${path}.value`));
  }
  if ((entry.provenance === "repeat-inferred" || entry.provenance === "symmetry-inferred") && entry.value === undefined) {
    out.push(makeError("INVALID_PROVENANCE", `${entry.provenance} requires a value.`, `${path}.value`));
  }
  if (entry.provenance === "ambiguous" && entry.value !== undefined && !hasText(entry.policyNote)) {
    out.push(makeError("INVALID_PROVENANCE", "An ambiguous value needs the approval policy note.", `${path}.value`));
  }
  if (entry.confidence === null) {
    if (!hasText(entry.policyNote)) {
      out.push(makeError("PROBABILITY_OUT_OF_RANGE", "Only a policy entry may carry a null confidence.", `${path}.confidence`));
    }
  } else {
    checkConfidence(entry.confidence, `${path}.confidence`, out);
  }
  checkConfidence(entry.previous.confidence, `${path}.previous.confidence`, out);
  if ((entry.provenance === "repeat-inferred" || entry.provenance === "symmetry-inferred") && !hasText(entry.evidence.text)) {
    out.push(makeError("EVIDENCE_REQUIRED", "An inferred cell needs evidence.", `${path}.evidence.text`));
  }
  checkEvidenceLength(entry.evidence, `${path}.evidence`, out);
}

function checkSequences(lastEntrySequence: number, sequences: { sequence: number; path: string }[], out: DomainError[]): void {
  if (!Number.isInteger(lastEntrySequence) || lastEntrySequence < 0) {
    out.push(makeError("INVALID_EDIT_HISTORY", `lastEntrySequence ${String(lastEntrySequence)}.`, "lastEntrySequence"));
    return;
  }
  const seen = new Set<number>();
  for (const { sequence, path } of sequences) {
    if (!Number.isInteger(sequence) || sequence < 1 || sequence > lastEntrySequence) {
      out.push(makeError("INVALID_EDIT_HISTORY", `Sequence ${String(sequence)} is outside 1 to ${lastEntrySequence}.`, path));
    } else if (seen.has(sequence)) {
      out.push(makeError("INVALID_EDIT_HISTORY", `Sequence ${sequence} is used twice.`, path));
    }
    seen.add(sequence);
  }
  if (sequences.length !== lastEntrySequence) {
    out.push(
      makeError(
        "INVALID_EDIT_HISTORY",
        `${sequences.length} entries but lastEntrySequence is ${lastEntrySequence}.`,
        "lastEntrySequence",
      ),
    );
  }
}

function checkApprovals(deck: Deck, out: DomainError[]): void {
  if (deck.approvals.length === 0) {
    out.push(makeError("INVALID_APPROVAL_HISTORY", "The approval list is empty.", "approvals"));
    return;
  }
  const ids = new Set<string>();
  deck.approvals.forEach((record, index) => {
    const rp = `approvals[${index}]`;
    if (record.sequence !== index + 1) {
      out.push(makeError("INVALID_APPROVAL_HISTORY", `Sequence ${String(record.sequence)}; expected ${index + 1}.`, `${rp}.sequence`));
    }
    // Uniqueness is per list: an edit on an approved deck shares its Action_Id with the record it causes.
    if (ids.has(record.actionId)) out.push(makeError("DUPLICATE_ACTION_ID", `Action id "${record.actionId}".`, `${rp}.actionId`));
    ids.add(record.actionId);
    if (!APPROVAL_STATES.includes(record.state)) {
      out.push(makeError("INVALID_FORMAT", `state "${String(record.state)}".`, `${rp}.state`));
    }
    if (!APPROVAL_CAUSES.includes(record.cause)) {
      out.push(makeError("INVALID_FORMAT", `cause "${String(record.cause)}".`, `${rp}.cause`));
    }
  });
}
