// Property 6: Invalid decks and profiles are rejected, unmodified and unrepaired.
// Validates: Requirements 1.4, 1.7, 2.4, 2.11, 2.12, 5.5, 5.6, 5.7, 7.13, 17.1, 17.2, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6,
// 6.10, 14.5, 13.11
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateDeck } from "../deck/validate";
import { LIMITS } from "../limits";
import { arbApprovedDeck, arbCorruption, arbDeck } from "./generators/deck";
import { SEED_P6 } from "./seeds";

describe("Property 6: validateDeck", () => {
  // Precondition: any Deck produced only through public operations (arbDeck, arbApprovedDeck).
  it("accepts every deck built through public operations", () => {
    fc.assert(
      fc.property(fc.oneof(arbDeck, arbApprovedDeck), (deck) => {
        const result = validateDeck(deck);
        if (!result.ok) throw new Error(JSON.stringify(result.error.report.violations.slice(0, 3)));
      }),
      { seed: SEED_P6, numRuns: 150 },
    );
  });

  // Precondition: a valid generated Deck with exactly one corruption from the enumerated list applied to a clone.
  it("rejects each corruption with its specific code, without modifying the input", () => {
    fc.assert(
      fc.property(
        arbDeck.chain((deck) => fc.tuple(fc.constant(deck), arbCorruption(deck))),
        ([deck, corruption]) => {
          const corrupted = corruption.apply(deck);
          const before = structuredClone(corrupted);
          const result = validateDeck(corrupted);
          expect(result.ok, corruption.name).toBe(false);
          if (result.ok) return;
          expect(result.error.code).toBe("INVALID_DECK");
          const codes = result.error.report.violations.map((v) => v.code);
          expect(codes, corruption.name).toContain(corruption.code);
          expect(result.error.report.violations.length).toBeLessThanOrEqual(LIMITS.maxViolations);
          expect(result.error.report.totalViolations).toBeGreaterThanOrEqual(result.error.report.violations.length);
          expect(corrupted).toStrictEqual(before);
        },
      ),
      { seed: SEED_P6, numRuns: 300 },
    );
  });
});
