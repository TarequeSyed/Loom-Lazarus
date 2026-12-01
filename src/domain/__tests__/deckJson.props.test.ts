// Property 5: Deck JSON round trip and byte stability.
// Validates: Requirements 2.8, 7.1, 7.2, 7.3, 7.9, 7.10, 7.12, 7.16, 13.6
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { exportDeckJson, importDeckJson } from "../io/serialize";
import { arbColourLayer } from "./generators/deck";
import { arbJsonDeck } from "./generators/deckJson";
import { deepFreeze } from "./helpers";
import { SEED_P5 } from "./seeds";

function colourKeys(value: unknown, path: string, out: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => colourKeys(item, `${path}[${index}]`, out));
  } else if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      if (/colou?r/i.test(key)) out.push(`${path}.${key}`);
      colourKeys(child, `${path}.${key}`, out);
    }
  }
}

describe("Property 5: deck JSON round trip and byte stability", () => {
  // Precondition: a valid Deck of 1 to 6 cards (generated profile up to 16 x 16, or Garin), any mix of provenance,
  // evidence, history and approvals, confidences from null and [0, 1], with or without a colour layer.
  it("import(export(d)) equals d, re-export is byte-identical, and colour data stays top-level", () => {
    const arb = arbJsonDeck({ maxCards: 6, maxDimension: 16 }).chain((deck) =>
      fc.tuple(
        fc.constant(deck),
        fc.option(arbColourLayer(deck.cards.length, deck.profile.readableCount * 4), { nil: undefined }),
      ),
    );
    fc.assert(
      fc.property(arb, ([deck, layer]) => {
        deepFreeze(deck);
        const extras = layer === undefined ? undefined : { weftColourLayer: layer };
        const first = exportDeckJson(deck, extras);
        if (!first.ok) throw new Error(`export failed: ${first.error.code} ${first.error.message}`);
        const text = first.value;

        // Req 7.16: exactly one trailing newline.
        expect(text.endsWith("\n")).toBe(true);
        expect(text.endsWith("\n\n")).toBe(false);

        // Req 7.2: equal Decks give byte-identical text.
        const again = exportDeckJson(structuredClone(deck), extras);
        expect(again).toEqual(first);

        const imported = importDeckJson(text);
        if (!imported.ok) throw new Error(`import failed: ${imported.error.code} ${imported.error.message}`);
        expect(imported.value.deck).toEqual(deck);
        expect(imported.value.weftColourLayer).toEqual(layer);
        expect(imported.value.meta.migrations).toEqual([]);

        // Req 7.10: export, import, export.
        const second = exportDeckJson(
          imported.value.deck,
          imported.value.weftColourLayer === undefined ? undefined : { weftColourLayer: imported.value.weftColourLayer },
        );
        expect(second).toEqual(first);

        // Req 7.9: no colour key inside the deck; the layer is only a top-level section.
        const parsed = JSON.parse(text) as Record<string, unknown>;
        const found: string[] = [];
        colourKeys(parsed["deck"], "deck", found);
        expect(found).toEqual([]);
        expect(Object.keys(parsed).includes("weftColourLayer")).toBe(layer !== undefined);
      }),
      { seed: SEED_P5, numRuns: 100 },
    );
  });
});
