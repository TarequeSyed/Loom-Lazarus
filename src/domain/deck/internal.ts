/**
 * Internal helpers shared by the card, edit, approval and structure operations (task 6).
 * Not part of the public surface: nothing here is exported from `src/domain/index.ts`.
 *
 * Every helper is pure. Decks are immutable, so derived indexes are cached per Deck object.
 */
import type { ActionId } from "../brand";
import type { DomainError, ErrorCode, ReportedError, Result } from "../result";
import { err, makeError, ok } from "../result";
import { LIMITS } from "../limits";
import type { ApprovalRecord, ApprovalState, Card, Cell, Deck, EditEntry, Evidence } from "../types";

/** Location of one cell in a Deck. */
export interface CellLocation {
  readonly cardIndex: number;
  readonly card: Card;
  readonly readIndex: number;
  readonly cell: Cell;
}

const actionIdCache = new WeakMap<Deck, ReadonlySet<string>>();

/** Every Action_Id used by a cell entry or an approval record of the Deck. */
export function usedActionIds(deck: Deck): ReadonlySet<string> {
  const cached = actionIdCache.get(deck);
  if (cached !== undefined) return cached;
  const ids = new Set<string>();
  for (const record of deck.approvals) ids.add(record.actionId);
  for (const card of deck.cards) {
    for (const cell of card.cells) {
      for (const entry of cell.history) ids.add(entry.actionId);
    }
  }
  actionIdCache.set(deck, ids);
  return ids;
}

/** `DUPLICATE_ACTION_ID` when the id already appears in any entry or approval record of the Deck. */
export function checkActionIdFree(deck: Deck, actionId: ActionId): Result<void> {
  if (usedActionIds(deck).has(actionId)) {
    return err(makeError("DUPLICATE_ACTION_ID", `Action id "${actionId}".`));
  }
  return ok(undefined);
}

/** Index of the card with this id, or -1. */
export function findCardIndex(deck: Deck, cardId: string): number {
  for (let index = 0; index < deck.cards.length; index += 1) {
    if (deck.cards[index]?.cardId === cardId) return index;
  }
  return -1;
}

/** `UNKNOWN_CARD`, then `READ_INDEX_OUT_OF_RANGE` (not an integer in `[0, readableCount - 1]`). */
export function locateCell(deck: Deck, cardId: string, readIndex: number): Result<CellLocation> {
  const cardIndex = findCardIndex(deck, cardId);
  const card = deck.cards[cardIndex];
  if (card === undefined) {
    return err(makeError("UNKNOWN_CARD", `Card "${cardId}".`));
  }
  const readableCount = deck.profile.readableCount;
  if (typeof readIndex !== "number" || !Number.isInteger(readIndex) || readIndex < 0 || readIndex >= readableCount) {
    return err(
      makeError("READ_INDEX_OUT_OF_RANGE", `readIndex ${String(readIndex)} is outside 0 to ${readableCount - 1}.`),
    );
  }
  const cell = card.cells[readIndex];
  if (cell === undefined) {
    return err(makeError("READ_INDEX_OUT_OF_RANGE", `Card "${cardId}" has no cell ${readIndex}.`));
  }
  return ok({ cardIndex, card, readIndex, cell });
}

/** State of the last approval record. An empty list reads as `unapproved`. */
export function lastApprovalState(deck: Deck): ApprovalState {
  const last = deck.approvals[deck.approvals.length - 1];
  return last === undefined ? "unapproved" : last.state;
}

/** A new approval record with the next approval sequence number. */
export function nextApprovalRecord(
  deck: Deck,
  actionId: ActionId,
  state: ApprovalState,
  cause: ApprovalRecord["cause"],
  policyNote?: string,
): ApprovalRecord {
  const base = { actionId, sequence: deck.approvals.length + 1, state, cause };
  return policyNote === undefined ? base : { ...base, policyNote };
}

/** A Deck with one cell's history extended by `entries`, in order, and `lastEntrySequence` advanced. */
export function appendEntries(
  deck: Deck,
  updates: readonly { readonly cardIndex: number; readonly readIndex: number; readonly entry: EditEntry }[],
  extraApprovals: readonly ApprovalRecord[],
): Deck {
  const cards = deck.cards.slice();
  for (const update of updates) {
    const card = cards[update.cardIndex];
    if (card === undefined) continue;
    const cells = card.cells.slice();
    const cell = cells[update.readIndex];
    if (cell === undefined) continue;
    cells[update.readIndex] = { raw: cell.raw, initial: cell.initial, history: [...cell.history, update.entry] };
    cards[update.cardIndex] = { schemaVersion: card.schemaVersion, cardId: card.cardId, cells };
  }
  let lastEntrySequence = deck.lastEntrySequence;
  for (const update of updates) lastEntrySequence = Math.max(lastEntrySequence, update.entry.sequence);
  return {
    schemaVersion: deck.schemaVersion,
    profile: deck.profile,
    cards,
    approvals: extraApprovals.length === 0 ? deck.approvals : [...deck.approvals, ...extraApprovals],
    lastEntrySequence,
    confidenceCalibration: deck.confidenceCalibration,
  };
}

/** True for a string with at least one non-whitespace character. */
export function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** `EVIDENCE_REQUIRED` for empty text, `EVIDENCE_TOO_LONG` above the limit. */
export function checkEvidence(evidence: Evidence | undefined, required: boolean): Result<void> {
  const text = evidence?.text;
  if (required && !hasText(text)) {
    return err(makeError("EVIDENCE_REQUIRED"));
  }
  if (typeof text === "string" && text.length > LIMITS.maxEvidenceChars) {
    return err(makeError("EVIDENCE_TOO_LONG", `${text.length} characters, limit ${LIMITS.maxEvidenceChars}.`));
  }
  return ok(undefined);
}

/** True for a finite number in [0, 1]. */
export function isUnitInterval(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

/** Wrap a single error as a `ReportedError` whose report holds that one violation. */
export function toReported(error: DomainError): ReportedError {
  if ("report" in error) return error as ReportedError;
  return { ...error, report: { violations: [error], totalViolations: 1 } };
}

/** Build a `ReportedError` with a wrapper code and the collected violations (capped, with a true total). */
export function reportedError(code: ErrorCode, violations: readonly DomainError[], detail?: string): ReportedError {
  const first = makeError(code, detail);
  return {
    ...first,
    report: { violations: violations.slice(0, LIMITS.maxViolations), totalViolations: violations.length },
  };
}

/** Structural equality used for Previous_Fields and Deck comparison. Absent and `undefined` keys are equal. */
export function structurallyEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") return Number.isNaN(a) && Number.isNaN(b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) {
      if (!structurallyEqual(a[index], b[index])) return false;
    }
    return true;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (!structurallyEqual(left[key], right[key])) return false;
  }
  return true;
}
