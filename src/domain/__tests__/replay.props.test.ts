// Property 18: Replay reconstructs the session deterministically.
// Validates: Requirements 9.13, 15.4, 15.5, 15.6, 15.7, 15.20, 13.18
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { deckEquals } from "../deck/compare";
import { replaySession } from "../session/replay";
import { stateDigest } from "../session/digest";
import type { SessionLog } from "../session/sessionLog";
import { arbRecordedSession, must, stateJson } from "./generators/session";
import { deepFreeze } from "./helpers";
import { SEED_P18 } from "./seeds";

// Edit-like kinds always change the Deck (reorder may be an identity, so it is left out).
const CHANGES_DECK = new Set([
  "user-edit",
  "undo-edit",
  "set-inferred",
  "withdraw-inference",
  "request-approval",
  "revoke-approval",
  "insert-card",
  "remove-card",
  "duplicate-card",
]);

describe("Property 18: replay reconstructs the session deterministically", { timeout: 180_000 }, () => {
  // Precondition: a valid unapproved initial Deck of 1 to 4 cards on a generated profile of up to 6 x 6 positions,
  // a valid configuration, and up to 30 actions of the 16 kinds, each accepted by the state it was drawn against
  // (arbSessionActions), recorded through createSession and appendAction. Seed SEED_P18, 100 runs.
  it("replays twice to byte-identical states equal to the recording, with every digest matching", () => {
    fc.assert(
      fc.property(arbRecordedSession(), ({ recording, states }) => {
        const log = recording.log;
        const before = structuredClone(log);
        const frozen = deepFreeze(structuredClone(log)) as SessionLog;
        const first = must(replaySession(frozen));
        const second = must(replaySession(frozen));

        expect(first).toHaveLength(log.actionCount + 1);
        expect(second).toHaveLength(log.actionCount + 1);
        first.forEach((state, i) => {
          expect(stateJson(state)).toBe(stateJson(second[i] as never));
          expect(stateJson(state)).toBe(stateJson(states[i] as never));
          if (i > 0) expect(stateDigest(state)).toBe(log.actions[i - 1]?.stateDigest);
        });
        // The input log is untouched (it was also frozen, so a write would have thrown).
        expect(log).toEqual(before);
        expect(frozen).toEqual(before);
      }),
      { seed: SEED_P18, numRuns: 100 },
    );
  });

  // Precondition: as above, and at least one action that changes the Deck.
  it("is not an alias of create: the final Deck differs from the initial Deck, and the first state has no simulation", () => {
    let withEdits = 0;
    fc.assert(
      fc.property(arbRecordedSession(), ({ recording }) => {
        const log = recording.log;
        fc.pre(log.actions.some((a) => CHANGES_DECK.has(a.kind)));
        withEdits += 1;
        const states = must(replaySession(log));
        const last = states[states.length - 1];
        expect(states[0]?.simulation).toBeUndefined();
        expect(deckEquals(last?.deck as never, log.initialDeck)).toBe(false);
        // The initial state is a copy, not the log's own object.
        expect(states[0]?.deck).not.toBe(log.initialDeck);
        expect(states[0]?.deck).toEqual(log.initialDeck);
      }),
      { seed: SEED_P18, numRuns: 100 },
    );
    expect(withEdits).toBeGreaterThan(50);
  });
});
