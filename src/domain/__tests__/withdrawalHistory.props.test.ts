// Property 26: History stays append-only and folds correctly with withdrawals.
// Validates: Requirements 5.28, 5.29, 5.32, 5.33, 6.11, 13.22
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { latestLiveEntry } from "../card/edit";
import type { Card } from "../types";
import { applyOp, arbDeck, arbOp } from "./generators/deck";
import { deepFreeze } from "./helpers";
import { checkStep } from "./foldSupport";
import { SEED_P26 } from "./seeds";

describe("Property 26: append-only history with withdrawals", () => {
  // Precondition: any valid generated Deck and 0 to 20 edit, undo, inference and withdrawal operations with
  // unique action ids. Rejected operations are skipped and must leave the Deck unchanged.
  it("folds correctly and reports the withdrawal and undo refusal codes", () => {
    fc.assert(
      fc.property(arbDeck, fc.array(arbOp(), { maxLength: 20 }), (deck, ops) => {
        let current = deck;
        ops.forEach((op, n) => {
          deepFreeze(current);
          const snapshot = structuredClone(current);
          const result = applyOp(current, op, `p26-${n}`);
          if ((op.kind === "withdraw" || op.kind === "undo") && !result.ok) {
            const card = current.cards[op.card % current.cards.length] as Card;
            const cell = card.cells[op.readIndex % current.profile.readableCount];
            if (cell === undefined) throw new Error("missing cell");
            if (op.kind === "withdraw") {
              const live = latestLiveEntry(cell);
              expect(result.error.code).toBe(live?.kind === "user-edit" ? "INVALID_EDIT" : "NOTHING_TO_WITHDRAW");
            } else if (cell.history[cell.history.length - 1]?.kind === "withdrawal") {
              expect(result.error.code).toBe("NOTHING_TO_UNDO");
            }
          }
          if (!result.ok) {
            expect(current).toEqual(snapshot);
            return;
          }
          checkStep(current, result.value);
          current = result.value;
        });
      }),
      { seed: SEED_P26, numRuns: 150 },
    );
  });
});