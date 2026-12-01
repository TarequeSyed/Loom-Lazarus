// Property 11: Structure operations preserve cells and clear approval.
// Validates: Requirements 6.7, 6.8, 6.13, 6.16, 13.31
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createCard } from "../card/card";
import { currentApproval } from "../deck/approval";
import { duplicateCard, insertCard, removeCard, reorderCards } from "../deck/deck";
import { validateDeck } from "../deck/validate";
import type { Card, Deck } from "../types";
import { arbDeck } from "./generators/deck";
import { deepFreeze } from "./helpers";
import { SEED_P11 } from "./seeds";

type OpName = "reorder" | "insert" | "remove" | "duplicate";

function expectStructureRecord(before: Deck, after: Deck): void {
  expect(currentApproval(after)).toBe("unapproved");
  expect(after.approvals.length).toBe(before.approvals.length + 1);
  expect(after.approvals.slice(0, before.approvals.length)).toStrictEqual(before.approvals);
  const last = after.approvals[after.approvals.length - 1];
  expect(last?.actionId).toBe("p11");
  expect(last?.cause).toBe("structure");
  expect(after.lastEntrySequence).toBe(before.lastEntrySequence);
}

function expectSurvivorsUnchanged(before: Deck, after: Deck): void {
  for (const card of after.cards) {
    const original = before.cards.find((c) => c.cardId === card.cardId);
    if (original !== undefined) expect(card.cells).toStrictEqual(original.cells);
  }
}

describe("Property 11: structure operations", () => {
  // Precondition: any valid generated Deck; a reorder is a permutation of its card ids, an insert adds a fresh
  // card with no history, a remove leaves at least one card, a duplicate uses a new card id; every operation
  // uses the fresh action id "p11".
  it("keep every surviving cell, append one unapproved structure record, or refuse with the documented code", () => {
    fc.assert(
      fc.property(
        arbDeck.chain((deck) =>
          fc.tuple(
            fc.constant(deck),
            fc.shuffledSubarray(deck.cards.map((c) => c.cardId), { minLength: deck.cards.length, maxLength: deck.cards.length }),
            fc.nat({ max: 1000 }),
            fc.constantFrom<OpName>("reorder", "insert", "remove", "duplicate"),
          ),
        ),
        ([deck, order, n, name]) => {
          deepFreeze(deck);
          const snapshot = structuredClone(deck);
          let result;
          if (name === "reorder") {
            result = reorderCards(deck, order, "p11");
          } else if (name === "insert") {
            const fresh = createCard(deck.profile, "p11-new", Array.from({ length: deck.profile.readableCount }, () => ({ raw: {} })));
            if (!fresh.ok) throw new Error(fresh.error.code);
            result = insertCard(deck, fresh.value, n % (deck.cards.length + 1), "p11");
          } else if (name === "remove") {
            result = removeCard(deck, (deck.cards[n % deck.cards.length] as Card).cardId, "p11");
          } else {
            result = duplicateCard(deck, (deck.cards[n % deck.cards.length] as Card).cardId, "p11-copy", "p11");
          }
          if (!result.ok) {
            expect(deck).toEqual(snapshot);
            if (name === "remove") {
              const target = deck.cards[n % deck.cards.length] as Card;
              const withHistory = target.cells.some((cell) => cell.history.length > 0);
              expect(result.error.code).toBe(withHistory ? "INVALID_EDIT_HISTORY" : "DECK_SIZE_OUT_OF_RANGE");
            }
            else if (name === "duplicate") expect(result.error.code).toBe("INVALID_EDIT_HISTORY");
            else throw new Error(`${name} refused with ${result.error.code}`);
            return;
          }
          const valid = validateDeck(result.value);
          if (!valid.ok) throw new Error(JSON.stringify(valid.error.report.violations.slice(0, 3)));
          expectStructureRecord(deck, result.value);
          expectSurvivorsUnchanged(deck, result.value);
          if (name === "duplicate") {
            const source = deck.cards[n % deck.cards.length] as Card;
            const copy = result.value.cards.find((c) => c.cardId === "p11-copy");
            expect(copy?.cells).toStrictEqual(source.cells);
          }
        },
      ),
      { seed: SEED_P11, numRuns: 150 },
    );
  });

  // Precondition: a valid generated Deck with at least two cards; the order repeats a card id or names an absent one.
  it("refuses a reorder that is not a permutation with INVALID_REORDER and leaves the Deck unchanged", () => {
    fc.assert(
      fc.property(arbDeck.filter((d) => d.cards.length >= 2), fc.boolean(), (deck, repeat) => {
        deepFreeze(deck);
        const snapshot = structuredClone(deck);
        const ids = deck.cards.map((c) => c.cardId);
        const order = repeat ? [...ids.slice(0, -1), ids[0] as string] : [...ids.slice(0, -1), "absent-card"];
        const result = reorderCards(deck, order, "p11");
        expect(result.ok ? "ok" : result.error.code).toBe("INVALID_REORDER");
        expect(deck).toEqual(snapshot);
      }),
      { seed: SEED_P11, numRuns: 100 },
    );
  });
});