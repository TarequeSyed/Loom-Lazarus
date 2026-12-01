// Property 13: Swapping two different cards changes exactly two rows.
// Validates: Requirements 8.10, 13.8
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { requestApproval } from "../deck/approval";
import { reorderCards } from "../deck/deck";
import { decodeCard } from "../loom/interpreter";
import { runToEnd } from "../loom/simulation";
import type { Deck } from "../types";
import { arbConfig, arbApprovedDeckOf } from "./generators/loom";
import { SEED_P13 } from "./seeds";

function bitsOf(deck: Deck, cardIndex: number): string {
  const r = decodeCard(deck, cardIndex);
  if (!r.ok) throw new Error(`decode failed: ${r.error.code}`);
  return r.value.join("");
}

describe("Property 13: swapping two different cards changes exactly two rows", () => {
  // Precondition: an approved Deck of 2 to 12 cards on a profile of up to 6 x 6 positions, a pair of cards (i < j)
  // chosen from the pairs whose bit rows differ (at least one such pair, otherwise the case is discarded), and a
  // valid configuration with threads-per-hook in [1, 8]. The swapped Deck is re-approved. Seed SEED_P13, 100 runs.
  it("changes the rows at exactly the two pass indices and leaves every other row equal", () => {
    fc.assert(
      fc.property(
        arbApprovedDeckOf(2, 12).chain((deck) => fc.tuple(fc.constant(deck), arbConfig(deck.profile), fc.nat({ max: 10_000 }))),
        ([deck, cfg, pick]) => {
          const bits = deck.cards.map((_, i) => bitsOf(deck, i));
          const pairs: [number, number][] = [];
          for (let i = 0; i < bits.length; i += 1) for (let j = i + 1; j < bits.length; j += 1) if (bits[i] !== bits[j]) pairs.push([i, j]);
          fc.pre(pairs.length > 0);
          const [i, j] = pairs[pick % pairs.length] as [number, number];

          const order = deck.cards.map((card) => card.cardId);
          [order[i], order[j]] = [order[j] as string, order[i] as string];
          const reordered = reorderCards(deck, order, "swap");
          expect(reordered.ok).toBe(true);
          if (!reordered.ok) return;
          const reapproved = requestApproval(reordered.value, { actionId: "swap-approve" });
          expect(reapproved.ok).toBe(true);
          if (!reapproved.ok) return;

          const before = runToEnd(deck, cfg);
          const after = runToEnd(reapproved.value, cfg);
          expect(before.ok && after.ok).toBe(true);
          if (!before.ok || !after.ok) return;
          const rowsBefore = before.value.fabric.rows;
          const rowsAfter = after.value.fabric.rows;
          expect(rowsAfter).toHaveLength(rowsBefore.length);
          const changed = rowsAfter.flatMap((row, p) => (JSON.stringify(row) === JSON.stringify(rowsBefore[p]) ? [] : [p]));
          expect(changed).toStrictEqual([i, j]);
          // The two rows trade places, apart from their pass index.
          expect(rowsAfter[i]?.liftedHooks).toStrictEqual(rowsBefore[j]?.liftedHooks);
          expect(rowsAfter[i]?.liftedWarpIndices).toStrictEqual(rowsBefore[j]?.liftedWarpIndices);
          expect(rowsAfter[j]?.liftedHooks).toStrictEqual(rowsBefore[i]?.liftedHooks);
          expect(rowsAfter[j]?.liftedWarpIndices).toStrictEqual(rowsBefore[i]?.liftedWarpIndices);
        },
      ),
      { seed: SEED_P13, numRuns: 100 },
    );
  });
});
