// Property 8: History is append-only and the effective view equals the fold.
// Validates: Requirements 5.13, 5.14, 5.15, 5.16, 6.5, 6.6, 13.17
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkStep } from "./foldSupport";
import { applyOp, arbDeck, arbOp } from "./generators/deck";
import { deepFreeze } from "./helpers";
import { SEED_P8 } from "./seeds";

describe("Property 8: append-only history (edit, undo, inference)", () => {
  // Precondition: any valid generated Deck and 0 to 20 edit, undo and inference operations with unique action
  // ids, including occasional invalid inputs. Rejected operations are skipped and must leave the Deck unchanged.
  it("only appends, keeps raw, changes confidence only by inference, and stays valid", () => {
    fc.assert(
      fc.property(arbDeck, fc.array(arbOp({ withWithdraw: false }), { maxLength: 20 }), (deck, ops) => {
        let current = deck;
        ops.forEach((op, n) => {
          deepFreeze(current);
          const snapshot = structuredClone(current);
          const result = applyOp(current, op, `p8-${n}`);
          if (!result.ok) {
            expect(current).toEqual(snapshot);
            if (op.kind === "undo") {
              const card = current.cards[op.card % current.cards.length];
              const cell = card?.cells[op.readIndex % current.profile.readableCount];
              const latest = cell?.history[cell.history.length - 1];
              if (latest === undefined || latest.kind !== "user-edit") expect(result.error.code).toBe("NOTHING_TO_UNDO");
            }
            return;
          }
          checkStep(current, result.value);
          current = result.value;
        });
      }),
      { seed: SEED_P8, numRuns: 150 },
    );
  });
});