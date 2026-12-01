/**
 * Approval requests and the audit trail (design.md, "Deck operations, edits and approval").
 * Implemented in task 6.4. The `approvals` list is append-only; no timestamp is recorded.
 */
import type { ActionId } from "../brand";
import type { DomainError, Result } from "../result";
import { err, makeError, ok } from "../result";
import { LIMITS } from "../limits";
import { effectiveView } from "../card/card";
import { appendEntries, checkActionIdFree, lastApprovalState, nextApprovalRecord, reportedError, usedActionIds } from "./internal";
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
 * Then an `approved` record (cause `approve`) is appended.
 *
 * Derived policy Action_Ids are checked for uniqueness against the Deck's history (and against each other). A
 * collision returns `DUPLICATE_ACTION_ID` and the Deck is unchanged.
 *
 * Errors, in check order: `DUPLICATE_ACTION_ID` (the supplied actionId, or a derived policy actionId when a policy
 * is supplied), `UNRESOLVED_CELLS` (up to 100 cell references and a total count; only when no policy is supplied).
 */
export function requestApproval(
  deck: Deck,
  i: { actionId: ActionId; policy?: AmbiguousAsDownPolicy },
): Result<Deck> {
  const free = checkActionIdFree(deck, i.actionId);
  if (!free.ok) return free;

  const unresolved: { cardIndex: number; readIndex: number }[] = [];
  deck.cards.forEach((card, cardIndex) => {
    card.cells.forEach((cell, readIndex) => {
      if (effectiveView(cell).effectiveValue === undefined) unresolved.push({ cardIndex, readIndex });
    });
  });

  if (unresolved.length > 0 && i.policy === undefined) {
    // The report lists the first 100 cells (path `cards[i].cells[j]`) and carries the true total.
    const violations: DomainError[] = unresolved.map(({ cardIndex, readIndex }) => {
      const cardId = deck.cards[cardIndex]?.cardId ?? "";
      return makeError("UNRESOLVED_CELL", `Card "${cardId}", readIndex ${readIndex}.`, `cards[${cardIndex}].cells[${readIndex}]`);
    });
    return err(
      reportedError(
        "UNRESOLVED_CELLS",
        violations,
        `${unresolved.length} unresolved cell(s); listing up to ${LIMITS.maxViolations}.`,
      ),
    );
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
        return err(makeError("DUPLICATE_ACTION_ID", `Derived policy action id "${derivedId}".`));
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
  return ok(appendEntries(deck, updates, [record]));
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
