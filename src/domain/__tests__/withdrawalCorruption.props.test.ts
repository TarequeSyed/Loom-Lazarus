// Property 29: Corrupted withdrawal entries are rejected.
// Validates: Requirements 6.11, 6.12, 13.25
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateDeck } from "../deck/validate";
import { arbDeckWithWithdrawal, arbWithdrawalCorruption } from "./generators/deck";
import { SEED_P29 } from "./seeds";

describe("Property 29: corrupted withdrawal entries", () => {
  // Precondition: a valid Deck with at least one withdrawal entry (an inference on card-0 cell 0, withdrawn, then
  // 0 to 10 further edit, undo, inference and withdrawal operations), with exactly one corruption of that
  // withdrawal entry applied to a clone.
  it("reports the tagged code and never modifies the input", () => {
    fc.assert(
      fc.property(
        arbDeckWithWithdrawal.chain((deck) => fc.tuple(fc.constant(deck), arbWithdrawalCorruption(deck))),
        ([deck, corruption]) => {
          expect(validateDeck(deck).ok).toBe(true);
          const corrupted = corruption.apply(deck);
          const before = structuredClone(corrupted);
          const result = validateDeck(corrupted);
          expect(result.ok, corruption.name).toBe(false);
          if (result.ok) return;
          expect(result.error.report.violations.map((v) => v.code), corruption.name).toContain(corruption.code);
          expect(corrupted).toStrictEqual(before);
        },
      ),
      { seed: SEED_P29, numRuns: 200 },
    );
  });
});