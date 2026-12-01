/**
 * Approval requests and the audit trail (design.md, "Deck operations, edits and approval").
 * Implemented in task 6.4; review 1.2.0 resolutions in task 6.20. The `approvals` list is append-only; no timestamp
 * is recorded.
 */
import type { ActionId } from "../brand";
import type { DomainError, ReportedError, Result } from "../result";
import { err, makeError, ok } from "../result";
import { LIMITS } from "../limits";
import { effectiveView } from "../card/card";
import {
  appendEntries,
  checkActionIdFree,
  hasText,
  lastApprovalState,
  nextApprovalRecord,
  reportedError,
  toReported,
  usedActionIds,
} from "./internal";
import { validateDeck } from "./validate";
import type { ApprovalRecord, ApprovalState, Bit, Deck, EditEntry, InferenceEntry } from "../types";

/** Explicit policy that resolves unresolved cells as "down" at approval time. */
export interface AmbiguousAsDownPolicy {
  readonly ambiguousAs: "down";
  readonly note: string;
}

/**
 * State of the last approval record. Never fails: it returns no `Result` and has no error codes.
 * A deck with an empty or non-contiguous approval list is rejected by `validateDeck`
 * (`INVALID_APPROVAL_HISTORY`), not here.
 */
export function currentApproval(deck: Deck): ApprovalState {
  return lastApprovalState(deck);
}

/** The full audit trail, in order, without timestamps. Never fails: no `Result`, no error codes. */
export function approvalHistory(deck: Deck): readonly ApprovalRecord[] {
  return deck.approvals;
}

/**
 * Approve a deck. With no policy, an unresolved cell blocks approval. With the policy, each such cell gets one
 * `inference` entry (value 0, provenance `ambiguous`, confidence and evidence copied from its previous view, a
 * `null` confidence stays `null`, `policyNote` set, derived actionId `"<actionId>#<cardId>#<readIndex>"`).
 * Then an `approved` record (cause `approve`) is appended, but only if the resulting Deck passes `validateDeck`, so
 * no call returns an approved Deck that the validator rejects (Req 5.44).
 *
 * Derived policy Action_Ids are checked for uniqueness against the Deck's history (and against each other). A
 * collision returns `DUPLICATE_ACTION_ID` and the Deck is unchanged.
 *
 * Errors, in check order (every error carries a report, Req 12.14): `DUPLICATE_ACTION_ID` (the supplied actionId),
 * `EDIT_NOTE_REQUIRED` (policy note empty or only whitespace, Req 5.43), `EVIDENCE_TOO_LONG` (policy note over
 * 1,000 characters), `UNRESOLVED_CELLS` (no policy; up to 100 cell references and a total count),
 * `DUPLICATE_ACTION_ID` (a derived policy actionId), `INVALID_DECK` (the resulting Deck fails `validateDeck`).
 */
export function requestApproval(
  deck: Deck,
  i: { actionId: ActionId; policy?: AmbiguousAsDownPolicy },
): Result<Deck, ReportedError> {
  const free = checkActionIdFree(deck, i.actionId);
  if (!free.ok) return err(toReported(free.error));
  if (i.policy !== undefined) {
    if (!hasText(i.policy.note)) return err(toReported(makeError("EDIT_NOTE_REQUIRED", "The policy note is empty.")));
    if (i.policy.note.length > LIMITS.maxEditNoteChars) {
      return err(
        toReported(makeError("EVIDENCE_TOO_LONG", `Policy note has ${i.policy.note.length} characters, limit ${LIMITS.maxEditNoteChars}.`)),
      );
    }
  }

  const unresolved: { cardIndex: number; readIndex: number }[] = [];
  deck.cards.forEach((card, cardIndex) => {
    card.cells.forEach((cell, readIndex) => {
      if (effectiveView(cell).effectiveValue === undefined) unresolved.push({ cardIndex, readIndex });
    });
  });

  if (unresolved.length > 0 && i.policy === undefined) {
    // The report lists the first 100 cells (path `cards[i].cells[j]`) and carries the true total.
    const violations: DomainError[] = unresolved.slice(0, LIMITS.maxViolations).map(({ cardIndex, readIndex }) => {
      const cardId = deck.cards[cardIndex]?.cardId ?? "";
      return makeError("UNRESOLVED_CELL", `Card "${cardId}", readIndex ${readIndex}.`, `cards[${cardIndex}].cells[${readIndex}]`);
    });
    const error = reportedError(
      "UNRESOLVED_CELLS",
      violations,
      `${unresolved.length} unresolved cell(s); listing up to ${LIMITS.maxViolations}.`,
    );
    return err({ ...error, report: { violations: error.report.violations, totalViolations: unresolved.length } });
  }

  const updates: { cardIndex: number; readIndex: number; entry: EditEntry }[] = [];
  if (i.policy !== undefined && unresolved.length > 0) {
    const used = usedActionIds(deck);
    const derivedSeen = new Set<string>();
    let sequence = deck.lastEntrySequence;
    for (const { cardIndex, readIndex } of unresolved) {
      const card = deck.cards[cardIndex];
      const cell = card?.cells[readIndex];
      if (card === undefined || cell === undefined) continue;
      const derivedId = `${i.actionId}#${card.cardId}#${readIndex}`;
      if (used.has(derivedId) || derivedSeen.has(derivedId) || derivedId === i.actionId) {
        return err(toReported(makeError("DUPLICATE_ACTION_ID", `Derived policy action id "${derivedId}".`)));
      }
      derivedSeen.add(derivedId);
      const view = effectiveView(cell);
      sequence += 1;
      const entry: InferenceEntry = {
        kind: "inference",
        actionId: derivedId,
        sequence,
        // The cell had no effective value, so the Previous_Fields carry no value.
        previous: { provenance: view.provenance, confidence: view.restorationConfidence, evidence: view.evidence },
        value: 0 as Bit,
        provenance: "ambiguous",
        // Copied unchanged: a null confidence stays null; evidence is not edited (Req 5.22).
        confidence: view.restorationConfidence,
        evidence: view.evidence,
        policyNote: i.policy.note,
      };
      updates.push({ cardIndex, readIndex, entry });
    }
  }

  const record = nextApprovalRecord(deck, i.actionId, "approved", "approve", i.policy?.note);
  const approved = appendEntries(deck, updates, [record]);
  const check = validateDeck(approved);
  return check.ok ? ok(approved) : check;
}

/**
 * Append an `unapproved` record (cause `revoke`).
 *
 * Errors: `DUPLICATE_ACTION_ID`.
 */
export function revokeApproval(deck: Deck, i: { actionId: ActionId }): Result<Deck> {
  const free = checkActionIdFree(deck, i.actionId);
  if (!free.ok) return free;
  return ok(appendEntries(deck, [], [nextApprovalRecord(deck, i.actionId, "unapproved", "revoke")]));
}
