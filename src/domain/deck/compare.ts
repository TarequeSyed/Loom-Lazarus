/**
 * Neutral comparison and benchmark hooks (design.md, "Comparison and benchmark hooks (neutral)").
 * Implemented in task 6.6. Defines no damage model and creates no randomness (D7).
 */
import type { ActionId, ReadIndex } from "../brand";
import type { ReportedError, Result } from "../result";
import { err, makeError, ok } from "../result";
import { createCard, effectiveView } from "../card/card";
import type { CellSeed } from "../card/card";
import { createDeck } from "./deck";
import { validateDeck } from "./validate";
import { structurallyEqual, toReported } from "./internal";
import type { Bit, Card, Deck, RawObservation } from "../types";

/** Deterministic structural equality. Never fails. */
export function deckEquals(a: Deck, b: Deck): boolean {
  return structurallyEqual(a, b);
}

export interface CellComparison {
  readonly total: number;
  readonly matching: number;
  readonly mismatchTotal: number;
  /** Capped at 1000 entries. */
  readonly mismatches: readonly {
    cardId: string;
    readIndex: ReadIndex;
    truth?: Bit;
    candidate?: Bit;
  }[];
}

const MISMATCH_CAP = 1000;

/**
 * Compare effective values cell by cell. Requires the same profile id and the same card ids.
 *
 * Errors, in check order: `INVALID_DECK` (either Deck fails `validateDeck`; the report is in the error),
 * `DECK_SHAPE_MISMATCH` (different profile identifiers or different `cardId` lists, Req 12.9).
 */
export function compareCells(truth: Deck, candidate: Deck): Result<CellComparison, ReportedError> {
  const truthCheck = validateDeck(truth);
  if (!truthCheck.ok) return truthCheck;
  const candidateCheck = validateDeck(candidate);
  if (!candidateCheck.ok) return candidateCheck;
  const truthIds = truth.cards.map((card) => card.cardId);
  const candidateIds = candidate.cards.map((card) => card.cardId);
  if (truth.profile.profileId !== candidate.profile.profileId || !structurallyEqual(truthIds, candidateIds)) {
    return err(toReported(makeError("DECK_SHAPE_MISMATCH")));
  }
  let total = 0;
  let matching = 0;
  let mismatchTotal = 0;
  const mismatches: { cardId: string; readIndex: ReadIndex; truth?: Bit; candidate?: Bit }[] = [];
  truth.cards.forEach((truthCard, cardIndex) => {
    const candidateCard = candidate.cards[cardIndex];
    if (candidateCard === undefined) return;
    truthCard.cells.forEach((cell, readIndex) => {
      const other = candidateCard.cells[readIndex];
      if (other === undefined) return;
      total += 1;
      const a = effectiveView(cell).effectiveValue;
      const b = effectiveView(other).effectiveValue;
      if (a === b) {
        matching += 1;
        return;
      }
      mismatchTotal += 1;
      if (mismatches.length < MISMATCH_CAP) {
        const entry: { cardId: string; readIndex: ReadIndex; truth?: Bit; candidate?: Bit } = {
          cardId: truthCard.cardId,
          readIndex: readIndex as ReadIndex,
        };
        if (a !== undefined) entry.truth = a;
        if (b !== undefined) entry.candidate = b;
        mismatches.push(entry);
      }
    });
  });
  return ok({ total, matching, mismatchTotal, mismatches });
}

/** Caller supplied, returns a number in [0, 1). */
export type RandomFn = () => number;
export type DamageFn = (
  rng: RandomFn,
  ctx: { cardId: string; readIndex: ReadIndex; raw: RawObservation },
) => RawObservation;

/**
 * Build a fresh Deck whose cells come from the caller's `damage` function, visited in card order then readIndex
 * order. History is empty, `initial` is as in `createCard` (`restorationConfidence: null`), and one `unapproved`
 * record is created. The truth Deck is never modified.
 *
 * Errors, in check order: `INVALID_DECK` (the truth deck fails `validateDeck`; the report is in the error), then the
 * `createCard` codes for a damage result that is not a valid observation: `OBSERVED_WITHOUT_OBSERVATION`,
 * `PROBABILITY_OUT_OF_RANGE`.
 */
export function deriveDamagedDeck(
  truth: Deck,
  damage: DamageFn,
  rng: RandomFn,
  actionId: ActionId,
): Result<Deck, ReportedError> {
  const check = validateDeck(truth);
  if (!check.ok) return check;
  const cards: Card[] = [];
  for (const truthCard of truth.cards) {
    const seeds: CellSeed[] = [];
    truthCard.cells.forEach((cell, readIndex) => {
      // The caller sees the raw observation only; the truth Deck is never written.
      seeds.push({ raw: damage(rng, { cardId: truthCard.cardId, readIndex: readIndex as ReadIndex, raw: cell.raw }) });
    });
    const card = createCard(truth.profile, truthCard.cardId, seeds);
    if (!card.ok) return err(toReported(card.error));
    cards.push(card.value);
  }
  const deck = createDeck(truth.profile, cards, actionId);
  return deck.ok ? ok(deck.value) : err(toReported(deck.error));
}
