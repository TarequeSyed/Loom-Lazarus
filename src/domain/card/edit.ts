/**
 * Auditable cell edits: user edit, undo, inference, withdrawal (design.md, "Deck operations, edits and approval").
 * Implemented in task 6.3. Every operation appends; no entry is ever removed or modified.
 */
import type { ActionId } from "../brand";
import { validateDeck } from "../deck/validate";
import type { Result } from "../result";
import { err, makeError, ok } from "../result";
import { LIMITS } from "../limits";
import { effectiveView } from "./card";
import {
  appendEntries,
  checkActionIdFree,
  checkEvidence,
  hasText,
  isUnitInterval,
  lastApprovalState,
  locateCell,
  nextApprovalRecord,
} from "../deck/internal";
import type {
  ApprovalRecord,
  Bit,
  Cell,
  Deck,
  EffectiveView,
  Evidence,
  InferenceEntry,
  PreviousFields,
  UndoEntry,
  UserEditEntry,
  WithdrawalEntry,
} from "../types";

export interface UserEditInput {
  cardId: string;
  readIndex: number;
  value: Bit;
  editNote: string;
  actionId: ActionId;
}

function previousFieldsOf(view: EffectiveView): PreviousFields {
  const fields: { value?: Bit; provenance: PreviousFields["provenance"]; confidence: number | null; evidence: Evidence } = {
    provenance: view.provenance,
    confidence: view.restorationConfidence,
    evidence: view.evidence,
  };
  if (view.effectiveValue !== undefined) fields.value = view.effectiveValue;
  return fields;
}

/**
 * Record a human edit. `raw`, `initial`, Restoration_Confidence (including `null`) and Evidence are unchanged.
 * On an approved deck an `unapproved` record (cause `edit`, same actionId) is also appended.
 *
 * Errors, in check order: `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE`, `DUPLICATE_ACTION_ID`,
 * `EDIT_NOTE_REQUIRED` (empty or whitespace-only note, Req 5.10), `EVIDENCE_TOO_LONG` (note over 1,000 characters).
 */
export function userEdit(deck: Deck, i: UserEditInput): Result<Deck> {
  const located = locateCell(deck, i.cardId, i.readIndex);
  if (!located.ok) return located;
  const free = checkActionIdFree(deck, i.actionId);
  if (!free.ok) return free;
  if (!hasText(i.editNote)) return err(makeError("EDIT_NOTE_REQUIRED"));
  if (i.editNote.length > LIMITS.maxEditNoteChars) {
    return err(makeError("EVIDENCE_TOO_LONG", `Edit note has ${i.editNote.length} characters, limit ${LIMITS.maxEditNoteChars}.`));
  }
  const view = effectiveView(located.value.cell);
  const approvalBefore = lastApprovalState(deck);
  const base = {
    kind: "user-edit" as const,
    actionId: i.actionId,
    sequence: deck.lastEntrySequence + 1,
    previousProvenance: view.provenance,
    newValue: i.value,
    editNote: i.editNote,
    approvalBefore,
  };
  const entry: UserEditEntry = view.effectiveValue === undefined ? base : { ...base, previousValue: view.effectiveValue };
  const approvals: ApprovalRecord[] =
    approvalBefore === "approved" ? [nextApprovalRecord(deck, i.actionId, "unapproved", "edit")] : [];
  return ok(
    appendEntries(deck, [{ cardIndex: located.value.cardIndex, readIndex: located.value.readIndex, entry }], approvals),
  );
}

/**
 * Reverse the latest un-reversed user edit of a cell by appending an `undo` entry. Never reverses an inference
 * (use `withdrawInference`). Restoration_Confidence is untouched.
 *
 * Approval: an edit made on an approved Deck unapproved it. The undo restores `approved` only when that edit is
 * still the Deck's latest entry and its `unapproved` record is still the latest record; otherwise the Deck stays
 * `unapproved` (Req 5.14, 5.41). An undo of an edit made on an unapproved Deck leaves or makes it `unapproved`.
 * `approved` is also restored only if the resulting Deck passes `validateDeck`; otherwise the Deck stays `unapproved`
 * (Req 5.45).
 *
 * Errors, in check order: `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE`, `DUPLICATE_ACTION_ID`,
 * `NOTHING_TO_UNDO` (the latest entry is not an un-reversed `user-edit`, including after an undo or a withdrawal).
 */
export function undoEdit(
  deck: Deck,
  i: { cardId: string; readIndex: number; actionId: ActionId },
): Result<Deck> {
  const located = locateCell(deck, i.cardId, i.readIndex);
  if (!located.ok) return located;
  const free = checkActionIdFree(deck, i.actionId);
  if (!free.ok) return free;
  const history = located.value.cell.history;
  const latest = history[history.length - 1];
  // The latest entry must itself be a user edit; any later entry (undo, inference, withdrawal) means nothing to undo.
  if (latest === undefined || latest.kind !== "user-edit") {
    return err(makeError("NOTHING_TO_UNDO", `Card "${i.cardId}", readIndex ${i.readIndex}.`));
  }
  const base = {
    kind: "undo" as const,
    actionId: i.actionId,
    sequence: deck.lastEntrySequence + 1,
    reverses: latest.actionId,
    restoredProvenance: latest.previousProvenance,
  };
  const entry: UndoEntry = latest.previousValue === undefined ? base : { ...base, restoredValue: latest.previousValue };
  // Restore "approved" only if nothing changed the Deck after this edit (Req 5.14, 5.41, 5.42).
  const lastRecord = deck.approvals[deck.approvals.length - 1];
  const untouchedSince =
    latest.sequence === deck.lastEntrySequence &&
    lastRecord !== undefined &&
    lastRecord.state === "unapproved" &&
    lastRecord.cause === "edit" &&
    lastRecord.actionId === latest.actionId;
  const target = latest.approvalBefore === "approved" && untouchedSince ? "approved" : "unapproved";
  const update = [{ cardIndex: located.value.cardIndex, readIndex: located.value.readIndex, entry }];
  if (target === "approved") {
    // Never append "approved" over a Deck the validator rejects (Req 5.42, 13.30): an out-of-type earlier edit
    // could otherwise be covered by the restored approval. Fall back to "unapproved".
    const restored = appendEntries(deck, update, [nextApprovalRecord(deck, i.actionId, "approved", "undo")]);
    if (validateDeck(restored).ok) return ok(restored);
  }
  const approvals: ApprovalRecord[] =
    lastApprovalState(deck) !== "unapproved" ? [nextApprovalRecord(deck, i.actionId, "unapproved", "undo")] : [];
  return ok(appendEntries(deck, update, approvals));
}

/**
 * Input for `setInferred`. `confidence` is a finite number in [0, 1]. `null` is rejected
 * (an inference is an evaluation). `provenance` is a plain string so invalid values can be reported.
 */
export interface InferenceInput {
  cardId: string;
  readIndex: number;
  actionId: ActionId;
  provenance: string;
  value?: Bit;
  confidence: number;
  evidence: Evidence;
}

const PROVENANCES: readonly string[] = ["observed", "repeat-inferred", "symmetry-inferred", "ambiguous", "user-edited"];

/**
 * Append an `inference` entry whose `previous` field holds the view before the call (including a `null`
 * confidence and the earlier evidence). `raw` is untouched.
 *
 * Value rules (Req 5.34, 5.35): `repeat-inferred` or `symmetry-inferred` without a `value` is
 * `INVALID_PROVENANCE`; `ambiguous` with a `value` is `INVALID_PROVENANCE` (an ambiguous entry that carries a value
 * is written only by `requestApproval` with the ambiguous-as-down policy); `ambiguous` without a value is accepted.
 * `InferenceInput` has no `policyNote`, so this function never produces a Deck that `validateDeck` rejects for this.
 *
 * Errors, in check order: `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE`, `DUPLICATE_ACTION_ID`,
 * `DECK_APPROVED` (the Deck is approved; an approval covers exactly the reviewed values, so revoke it first; Req 5.40),
 * `INFERENCE_CANNOT_BE_OBSERVED` (provenance `observed`) / `INVALID_PROVENANCE` (not one of the five values,
 * `user-edited`, or a value-rule violation above; these inputs are disjoint, so their order is immaterial),
 * `EVIDENCE_REQUIRED`, `EVIDENCE_TOO_LONG`, `PROBABILITY_OUT_OF_RANGE` (`null`, `undefined`,
 * non-number, NaN, infinity or outside [0, 1]), `OBSERVED_CELL_PROTECTED` (the cell's current provenance is
 * `observed`, including a cell whose user edit was undone and that therefore shows its observed raw value again;
 * only an explicit user edit may override an observation), `INVALID_EDIT` (an un-reversed user edit protects the
 * cell).
 */
export function setInferred(deck: Deck, i: InferenceInput): Result<Deck> {
  const located = locateCell(deck, i.cardId, i.readIndex);
  if (!located.ok) return located;
  const free = checkActionIdFree(deck, i.actionId);
  if (!free.ok) return free;
  if (lastApprovalState(deck) === "approved") {
    return err(makeError("DECK_APPROVED", "Revoke approval before running inference."));
  }

  const provenance = i.provenance;
  if (provenance === "observed") return err(makeError("INFERENCE_CANNOT_BE_OBSERVED"));
  if (!PROVENANCES.includes(provenance) || provenance === "user-edited") {
    return err(makeError("INVALID_PROVENANCE", `"${String(provenance)}" is not an inference provenance.`));
  }
  const value: unknown = i.value;
  if (value !== undefined && value !== 0 && value !== 1) {
    return err(makeError("INVALID_PROVENANCE", `Value ${String(value)} is not 0 or 1.`));
  }
  if ((provenance === "repeat-inferred" || provenance === "symmetry-inferred") && value === undefined) {
    return err(makeError("INVALID_PROVENANCE", `${provenance} requires a value.`));
  }
  if (provenance === "ambiguous" && value !== undefined) {
    return err(makeError("INVALID_PROVENANCE", "An ambiguous inference cannot carry a value."));
  }
  const evidenceCheck = checkEvidence(i.evidence, true);
  if (!evidenceCheck.ok) return evidenceCheck;
  const confidence: unknown = i.confidence;
  if (!isUnitInterval(confidence)) {
    return err(makeError("PROBABILITY_OUT_OF_RANGE", `Confidence ${String(confidence)} is not a finite number in [0, 1].`));
  }

  const view = effectiveView(located.value.cell);
  if (view.provenance === "observed") {
    return err(makeError("OBSERVED_CELL_PROTECTED", `Card "${i.cardId}", readIndex ${i.readIndex}.`));
  }
  if (view.provenance === "user-edited") {
    return err(makeError("INVALID_EDIT", `A user edit protects card "${i.cardId}", readIndex ${i.readIndex}.`));
  }

  const base = {
    kind: "inference" as const,
    actionId: i.actionId,
    sequence: deck.lastEntrySequence + 1,
    previous: previousFieldsOf(view),
    provenance: provenance as InferenceEntry["provenance"],
    confidence,
    evidence: { text: i.evidence.text, refs: i.evidence.refs.slice() },
  };
  const entry: InferenceEntry = value === undefined ? base : { ...base, value: value as Bit };
  return ok(appendEntries(deck, [{ cardIndex: located.value.cardIndex, readIndex: located.value.readIndex, entry }], []));
}

export interface WithdrawalInput {
  cardId: string;
  readIndex: number;
  actionId: ActionId;
}

/**
 * Reverse an accepted inference by appending a `withdrawal` entry that restores the Previous_Fields recorded in
 * the withdrawn inference entry (value or absence, provenance, confidence including `null`, evidence).
 * If the deck is approved, an `unapproved` record (cause `withdrawal`, same actionId) is also appended.
 * No operation reverses a withdrawal.
 *
 * Errors, in check order (first failure returned, deck unchanged): `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE`,
 * `DUPLICATE_ACTION_ID`, `INVALID_EDIT` (the latest Live_Entry is a `user-edit`),
 * `NOTHING_TO_WITHDRAW` (no Live_Entry, or the latest Live_Entry is not an `inference`).
 */
export function withdrawInference(deck: Deck, i: WithdrawalInput): Result<Deck> {
  const located = locateCell(deck, i.cardId, i.readIndex);
  if (!located.ok) return located;
  const free = checkActionIdFree(deck, i.actionId);
  if (!free.ok) return free;
  const live = latestLiveEntry(located.value.cell);
  if (live !== undefined && live.kind === "user-edit") {
    return err(makeError("INVALID_EDIT", `A user edit protects card "${i.cardId}", readIndex ${i.readIndex}.`));
  }
  if (live === undefined) {
    return err(makeError("NOTHING_TO_WITHDRAW", `Card "${i.cardId}", readIndex ${i.readIndex}.`));
  }
  const entry: WithdrawalEntry = {
    kind: "withdrawal",
    actionId: i.actionId,
    sequence: deck.lastEntrySequence + 1,
    reverses: live.actionId,
    restored: live.previous,
  };
  const approvals: ApprovalRecord[] =
    lastApprovalState(deck) === "approved" ? [nextApprovalRecord(deck, i.actionId, "unapproved", "withdrawal")] : [];
  return ok(
    appendEntries(deck, [{ cardIndex: located.value.cardIndex, readIndex: located.value.readIndex, entry }], approvals),
  );
}

/**
 * The Live_Entry with the highest sequence, or undefined. A Live_Entry is a `user-edit` entry no `undo` entry
 * references, or an `inference` entry no `withdrawal` entry references. `undo` and `withdrawal` entries are never
 * Live_Entries. Never fails.
 */
export function latestLiveEntry(cell: Cell): UserEditEntry | InferenceEntry | undefined {
  const undone = new Set<string>();
  const withdrawn = new Set<string>();
  for (const entry of cell.history) {
    if (entry.kind === "undo") undone.add(entry.reverses);
    else if (entry.kind === "withdrawal") withdrawn.add(entry.reverses);
  }
  let latest: UserEditEntry | InferenceEntry | undefined;
  for (const entry of cell.history) {
    const live =
      (entry.kind === "user-edit" && !undone.has(entry.actionId)) ||
      (entry.kind === "inference" && !withdrawn.has(entry.actionId));
    if (live && (latest === undefined || entry.sequence > latest.sequence)) {
      latest = entry as UserEditEntry | InferenceEntry;
    }
  }
  return latest;
}
