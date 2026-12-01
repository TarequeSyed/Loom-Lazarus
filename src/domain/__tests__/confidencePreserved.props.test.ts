// Property 23: Edit, undo, approval, structure and replay preserve confidence including null.
// Validates: Requirements 5.8, 5.12, 5.14, 5.22, 5.24, 6.7, 17.4
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { effectiveView } from "../card/card";
import { replaySession } from "../session/replay";
import type { InsertCardPayload, SessionActionKind, SessionState } from "../session/sessionLog";
import { arbJsonDeck } from "./generators/deckJson";
import { arbRecordedSession, must } from "./generators/session";
import { SEED_P23 } from "./seeds";

// Only these operations run. A successful setInferred or withdrawInference is the only thing that may change a
// confidence (Property 25 covers it), so neither is drawn here.
const KINDS: readonly SessionActionKind[] = [
  "user-edit",
  "undo-edit",
  "request-approval",
  "revoke-approval",
  "reorder-cards",
  "insert-card",
  "remove-card",
  "duplicate-card",
];

function confidencesByCard(state: SessionState): Map<string, (number | null)[]> {
  return new Map(
    state.deck.cards.map((card) => [card.cardId, card.cells.map((cell) => effectiveView(cell).restorationConfidence)] as const),
  );
}

function sameConfidences(a: readonly (number | null)[] | undefined, b: readonly (number | null)[] | undefined): boolean {
  return a !== undefined && b !== undefined && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
}

describe("Property 23: confidence is preserved, including null", { timeout: 180_000 }, () => {
  // Precondition: a valid Deck of 1 to 4 cards on a profile of up to 6 x 6 positions whose initial confidences are
  // drawn from null and [0, 1] (null weighted 2 of 6), with history built by public operations; a sequence of up to 20
  // accepted actions drawn from edit, undo, approve (with and without the policy), revoke, reorder, insert, remove and
  // duplicate, recorded through appendAction. Seed SEED_P23, 150 runs.
  it("every surviving card keeps each confidence exactly, in the recording and in the replay", () => {
    let nulls = 0;
    let zeros = 0;
    let withActions = 0;
    fc.assert(
      fc.property(
        arbRecordedSession({
          deck: arbJsonDeck({ minCards: 1, maxCards: 4, maxDimension: 6 }),
          kinds: KINDS,
          maxActions: 20,
        }),
        ({ plan, recording, states }) => {
          const replayed = must(replaySession(recording.log));
          expect(replayed).toHaveLength(states.length);
          if (plan.inputs.length > 0) withActions += 1;

          // First appearance of each card id fixes its expected confidences, then they never change.
          const expected = confidencesByCard(states[0] as SessionState);
          for (const list of expected.values()) {
            for (const value of list) {
              if (value === null) nulls += 1;
              if (value === 0) zeros += 1;
            }
          }
          states.forEach((state, i) => {
            const now = confidencesByCard(state);
            const previous = confidencesByCard(states[Math.max(0, i - 1)] as SessionState);
            const input = i > 0 ? plan.inputs[i - 1] : undefined;
            for (const [cardId, values] of now) {
              if (!expected.has(cardId)) {
                // A card that appeared by insert or duplicate: it starts with the confidences it was made from.
                if (input?.kind === "insert-card") {
                  const card = (input.payload as InsertCardPayload).card;
                  expect(sameConfidences(values, card.cells.map((c) => effectiveView(c).restorationConfidence))).toBe(true);
                } else if (input?.kind === "duplicate-card") {
                  const source = (input.payload as { cardId: string }).cardId;
                  expect(sameConfidences(values, previous.get(source))).toBe(true);
                }
                expected.set(cardId, values);
              }
              expect(sameConfidences(values, expected.get(cardId))).toBe(true);
            }
            expect(confidencesByCard(replayed[i] as SessionState)).toEqual(now);
            for (const [cardId, values] of confidencesByCard(replayed[i] as SessionState)) {
              expect(sameConfidences(values, now.get(cardId))).toBe(true);
            }
          });
        },
      ),
      { seed: SEED_P23, numRuns: 150 },
    );
    // The generator reaches the cases the property is about.
    expect(nulls).toBeGreaterThan(0);
    expect(zeros).toBeGreaterThan(0);
    expect(withActions).toBeGreaterThan(75);
  });
});
