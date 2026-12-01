// Property 15: Stepping, seeking and runToEnd agree.
// Validates: Requirements 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 9.11, 9.12, 13.10
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { create, pause, reset, resume, runToEnd, seek, step } from "../loom/simulation";
import type { SimulationState } from "../loom/types";
import { arbApprovedRun } from "./generators/loom";
import { SEED_P15 } from "./seeds";

function must<T>(r: { readonly ok: boolean; readonly value?: T; readonly error?: { readonly code: string } }): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error?.code}`);
  return r.value as T;
}

/** A seek target: integers around [0, 15] including out-of-range ones, and any double (NaN, infinities, fractions). */
const arbTarget = fc.oneof(fc.integer({ min: -5, max: 20 }), fc.double());

// The timeout is raised because the full suite runs files in parallel; under load P15 exceeded the 5 s default
// (review 2026-12-01-group-b-deckjson-bitmap.md, N-6). The run count is unchanged.
describe("Property 15: stepping, seeking and runToEnd agree", { timeout: 60_000 }, () => {
  // Precondition: an approved Deck of 1 to 12 cards (arbApprovedRun) and a valid configuration; `stage` is a number
  // of steps taken before the seek (reduced modulo passCount + 1); the seek target is an integer in [-5, 20] or any
  // double. Seed SEED_P15, 100 runs.
  it("steps to completion equal runToEnd, and every state clones to an equal value", () => {
    fc.assert(
      fc.property(arbApprovedRun(1, 12), ({ deck, cfg }) => {
        let s = must(create(deck, cfg));
        expect(s.status).toBe("ready");
        expect(s.passIndex).toBe(0);
        expect(s.fabric.rows).toHaveLength(0);
        const total = s.fabric.passCount;
        expect(total).toBe(deck.cards.length);
        for (let n = 1; n <= total; n += 1) {
          const before = structuredClone(s);
          s = must(step(s));
          expect(s.passIndex).toBe(n);
          expect(s.fabric.rows).toHaveLength(n);
          expect(s.status).toBe(n === total ? "complete" : "running");
          expect(structuredClone(s)).toStrictEqual(s);
          expect(s.fabric.rows.slice(0, n - 1)).toStrictEqual(before.fabric.rows);
        }
        expect(s).toStrictEqual(must(runToEnd(deck, cfg)));
        const done = structuredClone(s);
        const again = step(s);
        expect(again.ok ? "ok" : again.error.code).toBe("ALREADY_COMPLETE");
        expect(s).toStrictEqual(done);
      }),
      { seed: SEED_P15, numRuns: 100 },
    );
  });

  it("seek(s, n) equals reset then n steps for every integer n in [0, passCount], and rejects every other target", () => {
    fc.assert(
      fc.property(arbApprovedRun(1, 12), fc.nat({ max: 50 }), arbTarget, ({ deck, cfg }, stage, target) => {
        const full = must(runToEnd(deck, cfg));
        const total = full.fabric.passCount;
        // Reach an arbitrary state first: seek must not depend on where the caller is.
        let s: SimulationState = must(create(deck, cfg));
        for (let i = 0; i < stage % (total + 1); i += 1) s = must(step(s));
        if (stage % 2 === 1) s = pause(s);

        for (let n = 0; n <= total; n += 1) {
          let expected = reset(s);
          for (let i = 0; i < n; i += 1) expected = must(step(expected));
          expect(must(seek(s, n))).toStrictEqual(expected);
        }
        const r = seek(s, target);
        const inRange = Number.isInteger(target) && target >= 0 && target <= total;
        if (inRange) {
          expect(r.ok).toBe(true);
        } else {
          expect(r.ok ? "ok" : r.error.code).toBe("SEEK_OUT_OF_RANGE");
        }
        expect(must(seek(s, total))).toStrictEqual(full);
      }),
      { seed: SEED_P15, numRuns: 100 },
    );
  });

  it("pause and resume change only the status, step on a paused state returns PAUSED, and reset returns to ready", () => {
    fc.assert(
      fc.property(arbApprovedRun(1, 12), fc.nat({ max: 50 }), ({ deck, cfg }, stage) => {
        let s: SimulationState = must(create(deck, cfg));
        const total = s.fabric.passCount;
        for (let i = 0; i < stage % (total + 1); i += 1) s = must(step(s));
        const snapshot = structuredClone(s);
        const paused = pause(s);
        expect(s).toStrictEqual(snapshot);
        if (s.status === "complete") {
          expect(paused).toBe(s);
          expect(resume(paused)).toBe(s);
        } else {
          expect(paused.status).toBe("paused");
          expect({ ...paused, status: s.status }).toStrictEqual(s);
          const blocked = step(paused);
          expect(blocked.ok ? "ok" : blocked.error.code).toBe("PAUSED");
          expect(resume(paused).status).toBe(s.passIndex === 0 ? "ready" : "running");
        }
        const back = reset(s);
        expect(back.status).toBe("ready");
        expect(back.passIndex).toBe(0);
        expect(back.fabric.rows).toHaveLength(0);
        expect(back.deck).toStrictEqual(s.deck);
        expect(back.config).toStrictEqual(s.config);
      }),
      { seed: SEED_P15, numRuns: 100 },
    );
  });
});
