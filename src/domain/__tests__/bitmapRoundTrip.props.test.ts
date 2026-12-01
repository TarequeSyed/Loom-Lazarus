// Property 14: Bitmap to Deck to fabric round trip.
// Validates: Requirements 10.1, 10.2, 10.4, 10.5, 10.6, 10.8, 13.9
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bitmapToDeck } from "../bitmap/bitmapToDeck";
import type { Bitmap } from "../bitmap/bitmapToDeck";
import { currentApproval, requestApproval } from "../deck/approval";
import { validateDeck } from "../deck/validate";
import { fabricToCells } from "../loom/interpreter";
import { makeLoomConfig } from "../loom/config";
import { runToEnd } from "../loom/simulation";
import { GARIN_PROFILE } from "../profile/garinProfile";
import type { MachineProfile } from "../profile/machineProfile";
import { arbBitmap, arbMalformedBitmap } from "./generators/bitmap";
import type { MalformedBitmap } from "./generators/bitmap";
import { arbProfile } from "./generators/profile";
import { deepFreeze } from "./helpers";
import { SEED_P14 } from "./seeds";

const OPTIONS = { cardIdPrefix: "bm", actionId: "init-1" };

type Case =
  | { readonly kind: "valid"; readonly profile: MachineProfile; readonly bitmap: Bitmap }
  | { readonly kind: "malformed"; readonly profile: MachineProfile; readonly malformed: MalformedBitmap };

/** Profiles of 1 to 64 readable positions (grids up to 8 x 8), or the Garín profile (400). */
const arbWidthProfile: fc.Arbitrary<MachineProfile> = fc.oneof(
  { weight: 7, arbitrary: arbProfile({ maxDimension: 8 }) },
  { weight: 1, arbitrary: fc.constant(GARIN_PROFILE) },
);

const arbCase: fc.Arbitrary<Case> = arbWidthProfile.chain((profile) =>
  fc.oneof(
    { weight: 3, arbitrary: arbBitmap(profile.readableCount).map((bitmap): Case => ({ kind: "valid", profile, bitmap })) },
    { weight: 2, arbitrary: arbMalformedBitmap(profile.readableCount).map((malformed): Case => ({ kind: "malformed", profile, malformed })) },
  ),
);

const indicesOfOnes = (row: readonly number[]): number[] => row.flatMap((bit, i) => (bit === 1 ? [i] : []));

describe("Property 14: bitmap to Deck to fabric round trip", () => {
  // Precondition: a profile with 1 to 64 readable positions (arbProfile up to 8 x 8, reserved positions allowed, any
  // permitted hook mappings and mirror options) or the Garín profile; and either (a) a binary bitmap of exactly
  // readableCount columns and 1 to 40 rows, or (b) a bitmap with one defect: wrong width, no rows, over 10,000 rows,
  // a value other than 0 or 1, or a later row of another length. Seed SEED_P14, 200 runs.
  it("lifted fabric cells equal the bitmap 1 values at threads-per-hook 1, and malformed bitmaps give the BITMAP_* codes", () => {
    let valid = 0;
    let malformed = 0;
    fc.assert(
      fc.property(arbCase, (c) => {
        if (c.kind === "malformed") {
          malformed += 1;
          const { bitmap, code, suppliedWidth, row, column } = c.malformed;
          const frozen = deepFreeze(bitmap.map((r) => [...r]));
          const result = bitmapToDeck(frozen, c.profile, OPTIONS);
          // No Deck, so nothing was cropped, padded or scaled into one.
          expect(result.ok).toBe(false);
          if (result.ok) return;
          expect("value" in result).toBe(false);
          expect(result.error.code).toBe(code);
          if (code === "BITMAP_WIDTH_UNSUPPORTED") {
            expect(result.error.message).toContain(String(c.profile.readableCount));
            expect(result.error.message).toContain(String(suppliedWidth));
          }
          if (row !== undefined) {
            expect(result.error.message).toContain(column === undefined ? `Row ${row}` : `Row ${row}, column ${column}`);
          }
          return;
        }

        valid += 1;
        const bitmap = deepFreeze(c.bitmap.map((r) => [...r]));
        const converted = bitmapToDeck(bitmap, c.profile, OPTIONS);
        expect(converted.ok).toBe(true);
        if (!converted.ok) return;
        expect(validateDeck(converted.value).ok).toBe(true);
        expect(converted.value.cards).toHaveLength(bitmap.length);
        // Approval goes through the public operation. Every cell is observed, so no policy is needed.
        const approved = requestApproval(converted.value, { actionId: "approve-1" });
        expect(approved.ok).toBe(true);
        if (!approved.ok) return;
        expect(currentApproval(approved.value)).toBe("approved");

        // Both hook mappings and both mirror settings the profile permits, at threads-per-hook 1.
        for (const mapping of c.profile.hookMappings) {
          for (const mirror of c.profile.mirrorOptions) {
            const cfg = makeLoomConfig({ threadsPerHook: 1, hookMapping: mapping.kind, mirror }, c.profile);
            expect(cfg.ok).toBe(true);
            if (!cfg.ok) return;
            const run = runToEnd(approved.value, cfg.value);
            expect(run.ok).toBe(true);
            if (!run.ok) return;
            const fabric = run.value.fabric;
            expect(fabric.warpCount).toBe(c.profile.readableCount);
            expect(fabric.rows).toHaveLength(bitmap.length);
            const cells = fabricToCells(fabric);
            bitmap.forEach((bits, r) => {
              // Design claim: mirror `none` reproduces the bitmap. At threads-per-hook 1 both mappings put hook h on
              // warp h. Mirror `mirrored` reverses the whole warp order (Req 8.7), so the row is the bitmap reversed.
              const expected = mirror === "mirrored" ? [...bits].reverse() : bits;
              expect(fabric.rows[r]?.liftedHooks).toEqual(indicesOfOnes(bits));
              expect(fabric.rows[r]?.liftedWarpIndices).toEqual(indicesOfOnes(expected));
              expect(cells[r]).toEqual(expected.map((bit) => (bit === 1 ? "warp" : "weft")));
            });
          }
        }
      }),
      { seed: SEED_P14, numRuns: 200 },
    );
    // Non-vacuity: both branches ran.
    expect(valid).toBeGreaterThan(0);
    expect(malformed).toBeGreaterThan(0);
  });
});
