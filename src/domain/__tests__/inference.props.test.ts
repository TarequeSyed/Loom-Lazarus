// Property 9: Inference rules and value invariants.
// Validates: Requirements 5.1, 5.3, 5.4, 5.5, 5.7, 5.11, 5.17, 5.18, 5.19, 5.36, 5.37, 5.38, 13.13, 13.28, 17.7
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { effectiveView } from "../card/card";
import { setInferred } from "../card/edit";
import type { InferenceInput } from "../card/edit";
import { currentApproval } from "../deck/approval";
import { validateDeck } from "../deck/validate";
import type { Card, Deck } from "../types";
import { arbDeck, arbInferenceInput } from "./generators/deck";
import { deepFreeze } from "./helpers";
import { SEED_P9 } from "./seeds";

function cellOf(deck: Deck, input: InferenceInput) {
  const cell = (deck.cards.find((c) => c.cardId === input.cardId) as Card).cells[input.readIndex];
  if (cell === undefined) throw new Error("missing cell");
  return cell;
}

const BAD_CONFIDENCES: unknown[] = [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.0001, 1.0001, "0.5"];

describe("Property 9: inference rules", () => {
  // Precondition: any valid generated Deck and any generated inference input for one of its cells, with a fresh
  // action id; invalid provenances and confidences are included.
  it("rejects in the documented order and never changes an observed or user-edited cell", () => {
    fc.assert(
      fc.property(arbDeck.chain((deck) => fc.tuple(fc.constant(deck), arbInferenceInput(deck))), ([deck, input]) => {
        deepFreeze(deck);
        const before = structuredClone(deck);
        const view = effectiveView(cellOf(deck, input));
        const result = setInferred(deck, input);
        expect(deck).toEqual(before);
        const p = input.provenance;
        if (currentApproval(deck) === "approved") {
          expect(result.ok ? "ok" : result.error.code).toBe("DECK_APPROVED");
        } else if (p === "observed") {
          expect(result.ok ? "ok" : result.error.code).toBe("INFERENCE_CANNOT_BE_OBSERVED");
        } else if (p !== "repeat-inferred" && p !== "symmetry-inferred" && p !== "ambiguous") {
          expect(result.ok ? "ok" : result.error.code).toBe("INVALID_PROVENANCE");
        } else if (view.provenance === "observed") {
          expect(result.ok ? "ok" : result.error.code).toBe("OBSERVED_CELL_PROTECTED");
        } else if (view.provenance === "user-edited") {
          expect(result.ok ? "ok" : result.error.code).toBe("INVALID_EDIT");
        } else {
          expect(result.ok).toBe(true);
          if (!result.ok) return;
          const after = effectiveView(cellOf(result.value, input));
          expect(after.provenance).toBe(p);
          expect(after.provenance).not.toBe("observed");
          expect(after.restorationConfidence).toBe(input.confidence);
          expect(after.evidence.text.trim().length).toBeGreaterThan(0);
          expect(validateDeck(result.value).ok).toBe(true);
        }
      }),
      { seed: SEED_P9, numRuns: 200 },
    );
  });

  // Precondition: an unapproved generated Deck and a valid inference input (repeat-inferred with a value) except that its confidence is null,
  // undefined, NaN, an infinity, out of [0, 1] or not a number.
  it("rejects every non-numeric or out-of-range confidence with PROBABILITY_OUT_OF_RANGE", () => {
    fc.assert(
      fc.property(
        arbDeck.filter((d) => currentApproval(d) === "unapproved").chain((deck) => fc.tuple(fc.constant(deck), arbInferenceInput(deck), fc.constantFrom(...BAD_CONFIDENCES))),
        ([deck, input, confidence]) => {
          const bad = { ...input, provenance: "repeat-inferred", value: 1 as const, confidence } as unknown as InferenceInput;
          deepFreeze(deck);
          const before = structuredClone(deck);
          const result = setInferred(deck, bad);
          expect(result.ok ? "ok" : result.error.code).toBe("PROBABILITY_OUT_OF_RANGE");
          expect(deck).toEqual(before);
        },
      ),
      { seed: SEED_P9, numRuns: 200 },
    );
  });

  // Precondition: a valid generated Deck and an inference input reusing the deck's init action id.
  it("rejects a reused action id with DUPLICATE_ACTION_ID", () => {
    fc.assert(
      fc.property(arbDeck.chain((deck) => fc.tuple(fc.constant(deck), arbInferenceInput(deck))), ([deck, input]) => {
        const result = setInferred(deck, { ...input, actionId: "init" });
        expect(result.ok ? "ok" : result.error.code).toBe("DUPLICATE_ACTION_ID");
      }),
      { seed: SEED_P9, numRuns: 100 },
    );
  });
});