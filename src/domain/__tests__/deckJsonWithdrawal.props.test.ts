// Property 27: Deck JSON round trip with withdrawals.
// Validates: Requirements 7.14, 7.15, 17.6
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { exportDeckJson, importDeckJson } from "../io/serialize";
import type { Deck, EditEntry } from "../types";
import { arbJsonDeck } from "./generators/deckJson";
import { SEED_P27 } from "./seeds";

function entries(deck: Deck): EditEntry[] {
  return deck.cards.flatMap((card) => card.cells.flatMap((cell) => [...cell.history]));
}

describe("Property 27: deck JSON round trip with withdrawals", () => {
  // Precondition: a valid Deck of 1 to 4 cards, built by public operations, whose cell (card-0, 0) holds an
  // inference and its withdrawal, followed by random operations; confidences from null and [0, 1].
  it("exports, imports and re-exports identically, keeping previous and restored confidences exact", () => {
    fc.assert(
      fc.property(arbJsonDeck({ maxCards: 4, maxDimension: 8, withWithdrawal: true }), (deck) => {
        const all = entries(deck);
        expect(all.some((entry) => entry.kind === "inference")).toBe(true);
        expect(all.some((entry) => entry.kind === "withdrawal")).toBe(true);

        const first = exportDeckJson(deck);
        if (!first.ok) throw new Error(`export failed: ${first.error.code} ${first.error.message}`);
        const imported = importDeckJson(first.value);
        if (!imported.ok) throw new Error(`import failed: ${imported.error.code} ${imported.error.message}`);
        expect(imported.value.deck).toEqual(deck);
        const second = exportDeckJson(imported.value.deck);
        expect(second).toEqual(first);

        // Exact confidence values (Object.is: null stays null, 0 stays 0) in previous and restored.
        const before = entries(deck);
        const after = entries(imported.value.deck);
        expect(after.length).toBe(before.length);
        before.forEach((entry, index) => {
          const other = after[index];
          if (entry.kind === "inference" && other?.kind === "inference") {
            expect(Object.is(other.previous.confidence, entry.previous.confidence)).toBe(true);
            expect(Object.is(other.confidence, entry.confidence)).toBe(true);
          } else if (entry.kind === "withdrawal" && other?.kind === "withdrawal") {
            expect(Object.is(other.restored.confidence, entry.restored.confidence)).toBe(true);
            expect(other.reverses).toBe(entry.reverses);
          }
        });
      }),
      { seed: SEED_P27, numRuns: 100 },
    );
  });
});
