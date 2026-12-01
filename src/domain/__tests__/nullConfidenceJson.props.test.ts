// Property 22: null confidence round trip never coerces null and 0.
// Validates: Requirements 7.3, 7.10, 7.12, 17.6
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { exportDeckJson, importDeckJson } from "../io/serialize";
import type { Deck } from "../types";
import { arbJsonDeck } from "./generators/deckJson";
import { SEED_P22 } from "./seeds";

function initialConfidences(deck: Deck): (number | null)[] {
  return deck.cards.flatMap((card) => card.cells.map((cell) => cell.initial.restorationConfidence));
}

function withInitialConfidence(deck: Deck, flatIndex: number, confidence: number | null): Deck {
  const readable = deck.profile.readableCount;
  return {
    ...deck,
    cards: deck.cards.map((card, cardIndex) => ({
      ...card,
      cells: card.cells.map((cell, readIndex) =>
        cardIndex * readable + readIndex === flatIndex
          ? { ...cell, initial: { ...cell.initial, restorationConfidence: confidence } }
          : cell,
      ),
    })),
  };
}

function exported(deck: Deck): string {
  const result = exportDeckJson(deck);
  if (!result.ok) throw new Error(`export failed: ${result.error.code} ${result.error.message}`);
  return result.value;
}

describe("Property 22: null confidence round trip", () => {
  let pairs = 0;

  // Precondition: a valid Deck of 1 to 4 cards whose initial confidences are drawn from null, 0, 1 and numbers in
  // [0, 1], with random history. The paired deck is only built when the chosen cell has an empty history, because
  // changing the initial confidence of a cell with history would break the Previous_Fields of its entries.
  it("keeps null and 0 distinct in text and after import; a null/0 pair exports to different text", () => {
    fc.assert(
      fc.property(arbJsonDeck({ maxCards: 4, maxDimension: 8 }), fc.nat({ max: 10_000 }), (deck, pick) => {
        const text = exported(deck);
        const parsed = JSON.parse(text) as { deck: { cards: { cells: { initial: { restorationConfidence: unknown } }[] }[] } };
        const inText = parsed.deck.cards.flatMap((card) => card.cells.map((cell) => cell.initial.restorationConfidence));
        const original = initialConfidences(deck);
        // Strict equality: null stays null, 0 stays 0, nothing changes type.
        expect(inText.length).toBe(original.length);
        original.forEach((value, index) => expect(Object.is(inText[index], value)).toBe(true));
        const nulls = original.filter((value) => value === null).length;
        expect(text.split('"restorationConfidence": null').length - 1).toBe(nulls);

        const imported = importDeckJson(text);
        if (!imported.ok) throw new Error(`import failed: ${imported.error.code}`);
        initialConfidences(imported.value.deck).forEach((value, index) => expect(Object.is(value, original[index])).toBe(true));
        expect(exported(imported.value.deck)).toBe(text);

        const flat = pick % original.length;
        const cell = deck.cards[Math.floor(flat / deck.profile.readableCount)]?.cells[flat % deck.profile.readableCount];
        if (cell === undefined || cell.history.length > 0) return;
        const asNull = withInitialConfidence(deck, flat, null);
        const asZero = withInitialConfidence(deck, flat, 0);
        expect(exported(asNull)).not.toBe(exported(asZero));
        const backNull = importDeckJson(exported(asNull));
        const backZero = importDeckJson(exported(asZero));
        if (!backNull.ok || !backZero.ok) throw new Error("paired import failed");
        expect(initialConfidences(backNull.value.deck)[flat]).toBeNull();
        expect(initialConfidences(backZero.value.deck)[flat]).toBe(0);
        pairs += 1;
      }),
      { seed: SEED_P22, numRuns: 200 },
    );
    expect(pairs).toBeGreaterThan(0);
  });
});
