// Property 12: Loom determinism.
// Validates: Requirements 1.2, 8.1, 8.10, 8.15, 13.7
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runToEnd } from "../loom/simulation";
import { SIMULATION_DISCLAIMER } from "../loom/disclaimer";
import { deepFreeze } from "./helpers";
import { arbApprovedRun } from "./generators/loom";
import { SEED_P12 } from "./seeds";

describe("Property 12: loom determinism", () => {
  // Precondition: an approved Deck of 1 to 12 cards on a profile of up to 6 x 6 positions (arbApprovedRun), and a
  // valid LoomConfiguration with threads-per-hook in [1, 8], a permitted hook mapping and a permitted mirror option.
  // Seed SEED_P12, 100 runs.
  it("two runs on deep copies give deeply equal states with identical text, and leave the inputs unchanged", () => {
    fc.assert(
      fc.property(arbApprovedRun(1, 12), ({ deck, cfg }) => {
        const deckBefore = structuredClone(deck);
        const cfgBefore = structuredClone(cfg);
        // Frozen inputs: a mutation inside runToEnd would throw in strict mode.
        const deckA = deepFreeze(structuredClone(deck));
        const cfgA = deepFreeze(structuredClone(cfg));
        const a = runToEnd(deckA, cfgA);
        const b = runToEnd(structuredClone(deck), structuredClone(cfg));
        expect(a.ok).toBe(true);
        expect(b.ok).toBe(true);
        if (!a.ok || !b.ok) return;
        expect(a.value).toStrictEqual(b.value);
        // shortcut: there is no canonical writer for a SimulationState; JSON.stringify of the same code path
        // gives a stable key order, so equal text is the byte-identical check. Upgrade if a state writer is added.
        expect(JSON.stringify(a.value)).toBe(JSON.stringify(b.value));
        expect(JSON.stringify(a.value.fabric)).toBe(JSON.stringify(b.value.fabric));
        expect(a.value.status).toBe("complete");
        expect(a.value.fabric.rows).toHaveLength(deck.cards.length);
        expect(a.value.disclaimer).toBe(SIMULATION_DISCLAIMER);
        expect(a.value.fabric.disclaimer).toBe(SIMULATION_DISCLAIMER);
        // toEqual: generated objects may have a null prototype, which a structured clone does not keep.
        expect(deck).toEqual(deckBefore);
        expect(cfg).toEqual(cfgBefore);
        expect(deckA).toEqual(deckBefore);
      }),
      { seed: SEED_P12, numRuns: 100 },
    );
  });
});
