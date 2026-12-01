// Property 7: A user edit followed by its undo restores the effective view.
// Validates: Requirements 5.8, 5.9, 5.12, 5.13, 5.14, 13.12, 17.4
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { effectiveView } from "../card/card";
import { undoEdit, userEdit } from "../card/edit";
import { currentApproval } from "../deck/approval";
import type { Card, Deck } from "../types";
import { arbApprovedDeck, arbBit, arbDeck } from "./generators/deck";
import { SEED_P7 } from "./seeds";

function viewFields(deck: Deck, cardId: string, readIndex: number) {
  const card = deck.cards.find((c) => c.cardId === cardId) as Card;
  const cell = card.cells[readIndex];
  if (cell === undefined) throw new Error("missing cell");
  const v = effectiveView(cell);
  return { value: v.effectiveValue, provenance: v.provenance, confidence: v.restorationConfidence, evidence: v.evidence };
}

describe("Property 7: edit then undo", () => {
  // Precondition: any valid generated Deck (approved or not), any cell, any bit and any note of 1 to 1,000
  // characters with at least one non-whitespace character. Confidences include null, which must stay null.
  it("restores value, provenance, confidence, evidence and approval, appending exactly two entries", () => {
    fc.assert(
      fc.property(
        fc.oneof(arbDeck, arbApprovedDeck),
        fc.nat({ max: 1000 }),
        fc.nat({ max: 1000 }),
        arbBit,
        fc.string({ minLength: 1, maxLength: 1000 }).filter((s) => s.trim().length > 0),
        (deck, c, r, value, note) => {
          const card = deck.cards[c % deck.cards.length] as Card;
          const readIndex = r % deck.profile.readableCount;
          const cellBefore = card.cells[readIndex];
          if (cellBefore === undefined) throw new Error("missing cell");
          const before = viewFields(deck, card.cardId, readIndex);
          const approvalBefore = currentApproval(deck);

          const edited = userEdit(deck, { cardId: card.cardId, readIndex, value, editNote: note, actionId: "p7-edit" });
          expect(edited.ok).toBe(true);
          if (!edited.ok) return;
          const mid = viewFields(edited.value, card.cardId, readIndex);
          expect(mid.confidence).toBe(before.confidence);
          expect(mid.evidence).toStrictEqual(before.evidence);
          expect(mid.provenance).toBe("user-edited");

          const undone = undoEdit(edited.value, { cardId: card.cardId, readIndex, actionId: "p7-undo" });
          expect(undone.ok).toBe(true);
          if (!undone.ok) return;
          expect(viewFields(undone.value, card.cardId, readIndex)).toStrictEqual(before);
          expect(currentApproval(undone.value)).toBe(approvalBefore);

          const cellAfter = (undone.value.cards.find((x) => x.cardId === card.cardId) as Card).cells[readIndex];
          if (cellAfter === undefined) throw new Error("missing cell");
          expect(cellAfter.history.length).toBe(cellBefore.history.length + 2);
          expect(cellAfter.history.slice(0, cellBefore.history.length)).toStrictEqual(cellBefore.history);
          const [edit, undo] = cellAfter.history.slice(-2);
          expect(edit?.kind).toBe("user-edit");
          expect(undo?.kind === "undo" && undo.reverses === "p7-edit").toBe(true);
          if (edit?.kind === "user-edit") {
            expect(edit.previousValue).toBe(before.value);
            expect(edit.previousProvenance).toBe(before.provenance);
            expect(edit.newValue).toBe(value);
            expect(edit.editNote).toBe(note);
          }
          expect(cellAfter.raw).toStrictEqual(cellBefore.raw);
        },
      ),
      { seed: SEED_P7, numRuns: 200 },
    );
  });
});