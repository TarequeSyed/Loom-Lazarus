/**
 * Deck construction and structure operations (design.md, "Deck operations, edits and approval").
 * Implemented in task 6.2; review 1.2.0 resolutions in task 6.20.
 *
 * Structure operations keep each surviving cell byte for byte and append an `unapproved` record
 * (cause `structure`) with the supplied actionId.
 */
import type { ActionId } from "../brand";
import type { MachineProfile } from "../profile/machineProfile";
import type { ReportedError, Result } from "../result";
import { err, makeError, ok } from "../result";
import { LIMITS } from "../limits";
import { getCell } from "../card/card";
import { checkActionIdFree, findCardIndex, nextApprovalRecord, toReported } from "./internal";
import { validateDeck } from "./validate";
import type { Card, Cell, Deck } from "../types";

function hasHistory(card: Card): boolean {
  return card.cells.some((cell) => cell.history.length > 0);
}

function fail(code: Parameters<typeof makeError>[0], detail?: string): Result<never, ReportedError> {
  return err(toReported(makeError(code, detail)));
}

/** A Deck with new cards and one appended `unapproved` structure record. */
function withCards(deck: Deck, cards: readonly Card[], actionId: ActionId): Deck {
  return {
    schemaVersion: deck.schemaVersion,
    profile: deck.profile,
    cards,
    approvals: [...deck.approvals, nextApprovalRecord(deck, actionId, "unapproved", "structure")],
    lastEntrySequence: deck.lastEntrySequence,
    confidenceCalibration: deck.confidenceCalibration,
  };
}

/** Return the Deck only if it passes `validateDeck` (Req 6.17); otherwise `INVALID_DECK` with the report. */
function validated(deck: Deck): Result<Deck, ReportedError> {
  const check = validateDeck(deck);
  return check.ok ? ok(deck) : check;
}

/**
 * Create a Deck with one `unapproved` record (cause `init`, the supplied actionId, sequence 1),
 * `lastEntrySequence` 0 and `confidenceCalibration` "uncalibrated".
 *
 * Errors, in check order: `DECK_SIZE_OUT_OF_RANGE` (not 1..10,000 cards), `DUPLICATE_CARD_ID`,
 * `CELL_COUNT_MISMATCH` (a card does not have `readableCount` cells), `INVALID_EDIT_HISTORY` (a supplied card has
 * a cell with non-empty history, since the new Deck starts at `lastEntrySequence` 0), `INVALID_DECK` (the new Deck
 * fails `validateDeck`, for example a hand-built Card that `createCard` would refuse; Req 6.17).
 * (`DUPLICATE_ACTION_ID` does not apply: the new Deck has no history.) Every error carries a report (Req 12.14).
 */
export function createDeck(
  profile: MachineProfile,
  cards: readonly Card[],
  actionId: ActionId,
): Result<Deck, ReportedError> {
  if (cards.length < 1 || cards.length > LIMITS.maxCardsPerDeck) {
    return fail("DECK_SIZE_OUT_OF_RANGE", `${cards.length} cards; allowed 1 to ${LIMITS.maxCardsPerDeck}.`);
  }
  const ids = new Set<string>();
  for (const card of cards) {
    if (ids.has(card.cardId)) return fail("DUPLICATE_CARD_ID", `Card "${card.cardId}".`);
    ids.add(card.cardId);
  }
  for (const card of cards) {
    if (card.cells.length !== profile.readableCount) {
      return fail(
        "CELL_COUNT_MISMATCH",
        `Card "${card.cardId}" has ${card.cells.length} cells; the profile has ${profile.readableCount}.`,
      );
    }
  }
  for (const card of cards) {
    if (hasHistory(card)) return fail("INVALID_EDIT_HISTORY", `Card "${card.cardId}" already has history.`);
  }
  return validated({
    schemaVersion: 1,
    profile,
    cards: cards.slice(),
    approvals: [{ actionId, sequence: 1, state: "unapproved", cause: "init" }],
    lastEntrySequence: 0,
    confidenceCalibration: "uncalibrated",
  });
}

/**
 * Reorder cards.
 *
 * Errors, in check order: `DUPLICATE_ACTION_ID`, `INVALID_REORDER` (unknown or repeated cardId, or not a permutation).
 */
export function reorderCards(deck: Deck, order: readonly string[], actionId: ActionId): Result<Deck> {
  const free = checkActionIdFree(deck, actionId);
  if (!free.ok) return free;
  if (order.length !== deck.cards.length) {
    return err(makeError("INVALID_REORDER", `${order.length} ids for ${deck.cards.length} cards.`));
  }
  const byId = new Map(deck.cards.map((card) => [card.cardId, card] as const));
  const seen = new Set<string>();
  const cards: Card[] = [];
  for (const cardId of order) {
    const card = byId.get(cardId);
    if (card === undefined) return err(makeError("INVALID_REORDER", `Unknown card "${cardId}".`));
    if (seen.has(cardId)) return err(makeError("INVALID_REORDER", `Card "${cardId}" is listed twice.`));
    seen.add(cardId);
    cards.push(card);
  }
  return ok(withCards(deck, cards, actionId));
}

/**
 * Insert a card at position `at` (0..cards.length).
 *
 * A Card with no history is inserted with every field kept. Cards with history are rejected because copying entries
 * would repeat Action_Ids and Sequence_Numbers (Req 6.13).
 *
 * Errors, in check order: `DUPLICATE_ACTION_ID`, `CARD_INDEX_OUT_OF_RANGE` (`at` not an integer in
 * `[0, card count]`, Req 6.14), `CELL_COUNT_MISMATCH` (the card does not have `readableCount` cells),
 * `DUPLICATE_CARD_ID`, `INVALID_EDIT_HISTORY` (any cell of the supplied card has non-empty history),
 * `DECK_SIZE_OUT_OF_RANGE` (result above 10,000 cards), `INVALID_DECK` (the resulting Deck fails `validateDeck`,
 * for example a hand-built Card that `createCard` would refuse; Req 6.17). Every error carries a report (Req 12.14).
 */
export function insertCard(deck: Deck, card: Card, at: number, actionId: ActionId): Result<Deck, ReportedError> {
  const free = checkActionIdFree(deck, actionId);
  if (!free.ok) return err(toReported(free.error));
  if (typeof at !== "number" || !Number.isInteger(at) || at < 0 || at > deck.cards.length) {
    return fail("CARD_INDEX_OUT_OF_RANGE", `Insert position ${String(at)}; allowed 0 to ${deck.cards.length}.`);
  }
  if (card.cells.length !== deck.profile.readableCount) {
    return fail(
      "CELL_COUNT_MISMATCH",
      `Card "${card.cardId}" has ${card.cells.length} cells; the profile has ${deck.profile.readableCount}.`,
    );
  }
  if (findCardIndex(deck, card.cardId) >= 0) return fail("DUPLICATE_CARD_ID", `Card "${card.cardId}".`);
  if (hasHistory(card)) return fail("INVALID_EDIT_HISTORY", `Card "${card.cardId}" has history.`);
  if (deck.cards.length + 1 > LIMITS.maxCardsPerDeck) {
    return fail("DECK_SIZE_OUT_OF_RANGE", `The deck would exceed ${LIMITS.maxCardsPerDeck} cards.`);
  }
  const cards = deck.cards.slice();
  cards.splice(at, 0, card);
  return validated(withCards(deck, cards, actionId));
}

/**
 * Remove a card.
 *
 * Errors, in check order: `DUPLICATE_ACTION_ID`, `UNKNOWN_CARD`, `INVALID_EDIT_HISTORY` (the card has a cell with
 * non-empty history: removing its entries would break the contiguous entry sequence, Req 6.16),
 * `DECK_SIZE_OUT_OF_RANGE` (removing the last card).
 */
export function removeCard(deck: Deck, cardId: string, actionId: ActionId): Result<Deck> {
  const free = checkActionIdFree(deck, actionId);
  if (!free.ok) return free;
  const index = findCardIndex(deck, cardId);
  const card = deck.cards[index];
  if (card === undefined) return err(makeError("UNKNOWN_CARD", `Card "${cardId}".`));
  if (hasHistory(card)) return err(makeError("INVALID_EDIT_HISTORY", `Card "${cardId}" has history.`));
  if (deck.cards.length <= 1) return err(makeError("DECK_SIZE_OUT_OF_RANGE", "A deck must keep at least one card."));
  const cards = deck.cards.slice();
  cards.splice(index, 1);
  return ok(withCards(deck, cards, actionId));
}

/**
 * Duplicate a card under a new id, inserted after the source.
 *
 * A source card with no history is copied with every field kept; one with history is rejected (Req 6.13).
 *
 * Errors, in check order: `DUPLICATE_ACTION_ID`, `UNKNOWN_CARD`, `DUPLICATE_CARD_ID` (newCardId in use),
 * `INVALID_EDIT_HISTORY` (the source card has a cell with non-empty history),
 * `DECK_SIZE_OUT_OF_RANGE` (result above 10,000 cards).
 */
export function duplicateCard(
  deck: Deck,
  cardId: string,
  newCardId: string,
  actionId: ActionId,
): Result<Deck> {
  const free = checkActionIdFree(deck, actionId);
  if (!free.ok) return free;
  const index = findCardIndex(deck, cardId);
  const source = deck.cards[index];
  if (source === undefined) return err(makeError("UNKNOWN_CARD", `Card "${cardId}".`));
  if (findCardIndex(deck, newCardId) >= 0) return err(makeError("DUPLICATE_CARD_ID", `Card "${newCardId}".`));
  if (hasHistory(source)) return err(makeError("INVALID_EDIT_HISTORY", `Card "${cardId}" has history.`));
  if (deck.cards.length + 1 > LIMITS.maxCardsPerDeck) {
    return err(makeError("DECK_SIZE_OUT_OF_RANGE", `The deck would exceed ${LIMITS.maxCardsPerDeck} cards.`));
  }
  const copy: Card = { schemaVersion: source.schemaVersion, cardId: newCardId, cells: source.cells };
  const cards = deck.cards.slice();
  cards.splice(index + 1, 0, copy);
  return ok(withCards(deck, cards, actionId));
}

/**
 * Look up one cell by card id and readIndex.
 *
 * Errors, in check order: `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE`.
 */
export function getCellByCardAndIndex(deck: Deck, cardId: string, readIndex: number): Result<Cell> {
  return getCell(deck, cardId, readIndex);
}
