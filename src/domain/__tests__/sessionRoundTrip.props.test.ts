// Property 19: Session log export and import round trip.
// Validates: Requirements 15.1, 15.2, 15.3, 15.18
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { exportSessionLog, importSessionLog } from "../session/serialize";
import { replaySessionJson } from "../session/replay";
import { arbRecordedSession, must } from "./generators/session";
import { SEED_P19 } from "./seeds";

describe("Property 19: session log export and import round trip", { timeout: 180_000 }, () => {
  // Precondition: a valid recorded session as in Property 18 (1 to 4 cards, up to 30 actions of the 16 kinds).
  // Seed SEED_P19, 100 runs.
  it("export, import, export gives identical text and a deeply equal log", () => {
    fc.assert(
      fc.property(arbRecordedSession(), ({ recording }) => {
        const log = recording.log;
        const text = must(exportSessionLog(log));
        const imported = must(importSessionLog(text));
        expect(imported).toEqual(log);
        expect(must(exportSessionLog(imported))).toBe(text);

        // Shape of the text: one trailing newline, no timestamp field, the algorithm name, ordered fields.
        expect(text.endsWith("}\n")).toBe(true);
        expect(text.endsWith("\n\n")).toBe(false);
        expect(text).toContain('"digestAlgorithm": "fnv1a-64-v1"');
        expect(text.indexOf('"format"')).toBeLessThan(text.indexOf('"schemaVersion"'));
        expect(text.indexOf('"initialDeck"')).toBeLessThan(text.indexOf('"actionCount"'));
        expect(/timestamp|"time"|"date"/i.test(text)).toBe(false);
        log.actions.forEach((action, i) => {
          expect(action.sequence).toBe(i + 1);
          expect(imported.actions[i]?.kind).toBe(action.kind);
        });
        // The exported text replays.
        expect(must(replaySessionJson(text))).toHaveLength(log.actionCount + 1);
      }),
      { seed: SEED_P19, numRuns: 100 },
    );
  });
});
