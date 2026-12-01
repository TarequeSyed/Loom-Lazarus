// Property 20: Corrupted, truncated and out-of-bounds input never yields a partial value.
// Validates: Requirements 1.4, 7.4, 7.5, 7.6, 7.7, 7.11, 15.8, 15.9, 15.10, 15.11, 15.12, 15.13, 15.14, 15.15, 15.16, 16.3, 13.19
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { exportDeckJson, importDeckJson } from "../io/serialize";
import { replaySession, replaySessionJson } from "../session/replay";
import { exportSessionLog } from "../session/serialize";
import type { SessionLog } from "../session/sessionLog";
import { arbJsonDeck } from "./generators/deckJson";
import {
  ALL_KINDS,
  arbRecordedSession,
  arbSessionActions,
  arbSessionCorruption,
  must,
  recordPlan,
  stateJson,
} from "./generators/session";
import { SEED_P20 } from "./seeds";

const NO_REMOVE = ALL_KINDS.filter((kind) => kind !== "remove-card");
const REPLACEMENTS = ["0", "1", "9", "a", "x", "e", "-", " ", '"', "{", "}", ",", "[", "]", ":", "n", "t"];

describe("Property 20: corrupted, truncated and out-of-bounds input", { timeout: 300_000 }, () => {
  // Precondition: a valid Deck of 1 to 3 cards (arbJsonDeck, confidences from null and [0, 1]); the cut point is any
  // index from 0 up to the index of the last `}`, so the final `}` is always missing. Seed SEED_P20, 300 runs.
  it("a Deck JSON text cut before its last brace is INVALID_JSON and returns no Deck", () => {
    fc.assert(
      fc.property(arbJsonDeck({ maxCards: 3, maxDimension: 6 }), fc.nat(), (deck, cutSeed) => {
        const text = must(exportDeckJson(deck));
        const last = text.lastIndexOf("}");
        const result = importDeckJson(text.slice(0, cutSeed % (last + 1)));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe("INVALID_JSON");
        expect("value" in result).toBe(false);
      }),
      { seed: SEED_P20, numRuns: 300 },
    );
  });

  // Precondition: a valid recorded session of up to 8 actions; the cut point is as above.
  it("a Session_Log JSON text cut before its last brace is INVALID_JSON and returns no states", () => {
    fc.assert(
      fc.property(arbRecordedSession({ maxActions: 8 }), fc.nat(), ({ recording }, cutSeed) => {
        const text = must(exportSessionLog(recording.log));
        const last = text.lastIndexOf("}");
        const result = replaySessionJson(text.slice(0, cutSeed % (last + 1)));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe("INVALID_JSON");
        expect("value" in result).toBe(false);
      }),
      { seed: SEED_P20, numRuns: 300 },
    );
  });

  // Precondition: a valid recorded session (1 to 4 cards, up to 30 actions); one enumerated corruption of its log,
  // chosen from the list built for that log (sessionCorruptionsFor), each tagged with the code, path and underlying code
  // it must produce. The log is replayed as an object and as text.
  it("every enumerated session corruption returns its code and path, and no states", () => {
    fc.assert(
      fc.property(
        arbRecordedSession().chain(({ recording }) =>
          arbSessionCorruption(recording.log).map((corruption) => ({ log: recording.log, corruption })),
        ),
        ({ log, corruption }) => {
          const before = structuredClone(log);
          const corrupted = corruption.apply(log);
          // JSON text cannot carry NaN or Infinity (JSON.stringify writes null), so those corruptions are replayed as objects only.
          const asText = /NaN|Infinity/.test(corruption.name) ? [] : [replaySessionJson(JSON.stringify(corrupted))];
          for (const result of [replaySession(corrupted as SessionLog), ...asText]) {
            expect(result.ok, corruption.name).toBe(false);
            if (result.ok) continue;
            expect(result.error.code, corruption.name).toBe(corruption.code);
            if (corruption.path !== undefined) expect(result.error.path, corruption.name).toBe(corruption.path);
            if (corruption.underlying !== undefined) {
              const codes = result.error.report.violations.map((v) => v.code);
              if (corruption.code === "SESSION_ACTION_FAILED") expect(codes[0], corruption.name).toBe(corruption.underlying);
              else expect(codes, corruption.name).toContain(corruption.underlying);
            }
            expect("value" in result).toBe(false);
          }
          // The corruption worked on a copy: the original log still replays and equals its earlier self.
          expect(log).toEqual(before);
          expect(replaySession(log).ok).toBe(true);
        },
      ),
      { seed: SEED_P20, numRuns: 300 },
    );
  });

  // Precondition: a valid recorded session with 1 or more actions and no `remove-card` action. The initial state has
  // no digest of its own, so a corrupted byte of a card that the first action removes would go unseen; excluding
  // `remove-card` keeps every initial byte inside some later digest. One character of the text is replaced by a
  // different one (any position, any of 17 replacements).
  it("a single replaced character either returns an error or leaves the replayed states unchanged", () => {
    fc.assert(
      fc.property(
        arbSessionActions({ kinds: NO_REMOVE, maxActions: 12 }).filter((plan) => plan.inputs.length >= 1),
        fc.nat(),
        fc.nat(),
        (plan, positionSeed, replacementSeed) => {
          const { recording } = recordPlan(plan);
          const text = must(exportSessionLog(recording.log));
          const original = must(replaySessionJson(text)).map(stateJson);
          const position = positionSeed % text.length;
          const replacement = REPLACEMENTS[replacementSeed % REPLACEMENTS.length] as string;
          fc.pre(text[position] !== replacement);
          const changed = text.slice(0, position) + replacement + text.slice(position + 1);
          const result = replaySessionJson(changed);
          if (result.ok) expect(result.value.map(stateJson)).toEqual(original);
          else expect("value" in result).toBe(false);
        },
      ),
      { seed: SEED_P20, numRuns: 300 },
    );
  });

  // Precondition: a valid Deck as in the first test; one character replaced. A Deck file has no checksum, so the
  // import may succeed with another valid Deck; the property is only that it never throws and is ok or an error.
  it("a single replaced character in a Deck JSON text never throws and never returns a partial result", () => {
    fc.assert(
      fc.property(arbJsonDeck({ maxCards: 3, maxDimension: 6 }), fc.nat(), fc.nat(), (deck, positionSeed, replacementSeed) => {
        const text = must(exportDeckJson(deck));
        const position = positionSeed % text.length;
        const changed = text.slice(0, position) + (REPLACEMENTS[replacementSeed % REPLACEMENTS.length] as string) + text.slice(position + 1);
        const result = importDeckJson(changed);
        expect("value" in result).toBe(result.ok);
        expect("error" in result).toBe(!result.ok);
      }),
      { seed: SEED_P20, numRuns: 300 },
    );
  });
});
