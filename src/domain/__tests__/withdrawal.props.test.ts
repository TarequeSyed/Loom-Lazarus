// Property 25: Withdrawal restores the Effective_View exactly.
// Validates: Requirements 5.26, 5.27, 5.29, 5.30, 5.31, 13.21, 17.8
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { effectiveView } from "../card/card";
import { setInferred, withdrawInference } from "../card/edit";
import { requestApproval } from "../deck/approval";
import { validateDeck } from "../deck/validate";
import type { Deck, Result } from "../index";
import { arbBit, arbConfidence, arbEvidence, arbFreshDeck } from "./generators/deck";
import { SEED_P25 } from "./seeds";

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(r.error.code);
  return r.value;
}

function cell0(deck: Deck) {
  const cell = deck.cards[0]?.cells[0];
  if (cell === undefined) throw new Error("missing cell");
  return cell;
}

describe("Property 25: withdrawal", () => {
  // Precondition: a fresh valid Deck of 1 to 3 cards whose cell (card-0, 0) has no raw value, optionally given an
  // earlier ambiguous inference (so the Previous_Fields confidence is a number rather than null), then an accepted
  // repeat-inferred inference, then optionally approved with the ambiguous-as-down policy.
  it("restores the view before the inference and touches nothing else", () => {
    fc.assert(
      fc.property(
        arbFreshDeck,
        fc.option(arbConfidence, { nil: undefined }),
        arbBit,
        arbConfidence,
        arbEvidence,
        fc.boolean(),
        (fresh, priorConfidence, value, confidence, evidence, approve) => {
          let deck = fresh;
          if (priorConfidence !== undefined) {
            deck = must(setInferred(deck, { cardId: "card-0", readIndex: 0, actionId: "p25-prior", provenance: "ambiguous", confidence: priorConfidence, evidence: { text: "prior", refs: [] } }));
          }
          const viewBefore = effectiveView(cell0(deck));
          deck = must(setInferred(deck, { cardId: "card-0", readIndex: 0, actionId: "p25-inf", provenance: "repeat-inferred", value, confidence, evidence }));
          if (approve) deck = must(requestApproval(deck, { actionId: "p25-approve", policy: { ambiguousAs: "down", note: "treated as down" } }));
          const inferred = deck;
          const after = must(withdrawInference(inferred, { cardId: "card-0", readIndex: 0, actionId: "p25-w" }));

          const viewAfter = effectiveView(cell0(after));
          expect(viewAfter.effectiveValue).toBe(viewBefore.effectiveValue);
          expect(viewAfter.provenance).toBe(viewBefore.provenance);
          expect(Object.is(viewAfter.restorationConfidence, viewBefore.restorationConfidence)).toBe(true);
          expect(viewAfter.evidence).toStrictEqual(viewBefore.evidence);
          expect(cell0(after).raw).toStrictEqual(cell0(inferred).raw);

          const added = cell0(after).history.slice(cell0(inferred).history.length);
          expect(added.length).toBe(1);
          const entry = added[0];
          expect(entry?.kind).toBe("withdrawal");
          if (entry?.kind === "withdrawal") {
            expect(entry.reverses).toBe("p25-inf");
            const target = cell0(inferred).history.find((e) => e.actionId === "p25-inf");
            expect(target?.kind === "inference" && target.previous).toStrictEqual(entry.restored);
          }
          after.cards.forEach((card, c) =>
            card.cells.forEach((cell, r) => {
              if (c === 0 && r === 0) return;
              expect(cell).toStrictEqual(inferred.cards[c]?.cells[r]);
            }),
          );
          if (approve) {
            expect(after.approvals.length).toBe(inferred.approvals.length + 1);
            expect(after.approvals[after.approvals.length - 1]).toMatchObject({ state: "unapproved", cause: "withdrawal", actionId: "p25-w" });
          } else {
            expect(after.approvals).toStrictEqual(inferred.approvals);
          }
          expect(validateDeck(after).ok).toBe(true);
        },
      ),
      { seed: SEED_P25, numRuns: 200 },
    );
  });
});