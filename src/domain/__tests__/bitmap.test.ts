import { describe, expect, it } from "vitest";
import { bitmapToDeck } from "../bitmap/bitmapToDeck";
import type { Bitmap } from "../bitmap/bitmapToDeck";
import { validateDeck } from "../deck/validate";
import type { MachineProfile } from "../profile/machineProfile";
import { TINY, must } from "./exampleSupport";
import { uniformProfile } from "./generators/loom";
import { cloneBefore, deepFreeze } from "./helpers";

const OPTIONS = { cardIdPrefix: "bm", actionId: "init-1" };
const WIDE = { ...TINY, readableCount: 2049 } as MachineProfile;
const THREE: MachineProfile = { ...TINY, profileId: "tiny-1x3", gridColumns: 3, readableCount: 3 };

function fail(r: { readonly ok: boolean; readonly error?: { readonly code: string; readonly message: string } }) {
  if (r.ok || r.error === undefined) throw new Error("expected an error");
  return r.error;
}

describe("bitmapToDeck", () => {
  it("builds one observed card per row with confidence 1, unapproved init, and validates (Req 10.1, 10.2)", () => {
    const bitmap: Bitmap = [
      [1, 0, 1],
      [0, 0, 1],
    ];
    const deck = must(bitmapToDeck(bitmap, THREE, OPTIONS));
    expect(deck.cards.map((c) => c.cardId)).toEqual(["bm-0000", "bm-0001"]);
    expect(deck.approvals).toEqual([{ actionId: "init-1", sequence: 1, state: "unapproved", cause: "init" }]);
    deck.cards.forEach((card, r) => {
      card.cells.forEach((cell, c) => {
        const bit = bitmap[r]?.[c];
        expect(cell.raw).toEqual({ value: bit });
        expect("holeLikelihood" in cell.raw).toBe(false);
        expect(cell.initial.provenance).toBe("observed");
        expect(cell.initial.effectiveValue).toBe(bit);
        expect(cell.initial.restorationConfidence).toBe(1);
        expect(cell.initial.evidence).toEqual({ text: "Value supplied from a binary bitmap.", refs: [{ kind: "note" }] });
        expect(cell.history).toEqual([]);
      });
    });
    expect(validateDeck(deck).ok).toBe(true);
  });

  it("is deterministic: equal inputs give equal decks", () => {
    const bitmap: Bitmap = [[1, 1, 0], [0, 1, 0]];
    expect(bitmapToDeck(bitmap, THREE, OPTIONS)).toEqual(bitmapToDeck(bitmap, THREE, OPTIONS));
  });

  it("does not mutate the input bitmap or the profile", () => {
    const bitmap = deepFreeze([[1, 0, 1], [0, 1, 0]]);
    const profile = deepFreeze({ ...THREE });
    const before = cloneBefore(bitmap);
    must(bitmapToDeck(bitmap, profile, OPTIONS));
    expect(bitmap).toEqual(before);
    // The error paths also leave the input alone.
    deepFreeze([[1, 2, 0]]);
    expect(bitmapToDeck([[1, 2, 0]], profile, OPTIONS).ok).toBe(false);
  });

  it("pads card ids to 4 digits, up to row 9999", () => {
    const rows: Bitmap = Array.from({ length: 10_000 }, () => [1, 0]);
    const deck = must(bitmapToDeck(rows, TINY, OPTIONS));
    expect(deck.cards[0]?.cardId).toBe("bm-0000");
    expect(deck.cards[10]?.cardId).toBe("bm-0010");
    expect(deck.cards[9_999]?.cardId).toBe("bm-9999");
  });

  it("rejects 10,001 rows with BITMAP_HEIGHT_UNSUPPORTED (accepts 10,000 above)", () => {
    const rows: Bitmap = Array.from({ length: 10_001 }, () => [1, 0]);
    expect(fail(bitmapToDeck(rows, TINY, OPTIONS)).code).toBe("BITMAP_HEIGHT_UNSUPPORTED");
  });

  it("reports an empty bitmap as BITMAP_HEIGHT_UNSUPPORTED, before any width check (Req 10.10)", () => {
    expect(fail(bitmapToDeck([], THREE, OPTIONS)).code).toBe("BITMAP_HEIGHT_UNSUPPORTED");
    expect(fail(bitmapToDeck([], WIDE, OPTIONS)).code).toBe("BITMAP_HEIGHT_UNSUPPORTED");
  });

  it("rejects a profile readableCount above 2,048 with BITMAP_WIDTH_UNSUPPORTED (Req 10.9)", () => {
    const row = Array.from({ length: 2049 }, () => 0);
    expect(fail(bitmapToDeck([row], WIDE, OPTIONS)).code).toBe("BITMAP_WIDTH_UNSUPPORTED");
  });

  it("rejects a width mismatch with expected and supplied widths, with no crop or pad (Req 10.4)", () => {
    for (const row of [[1, 0], [1, 0, 1, 0]]) {
      const e = fail(bitmapToDeck([row], THREE, OPTIONS));
      expect(e.code).toBe("BITMAP_WIDTH_UNSUPPORTED");
      expect(e.message).toContain("3");
      expect(e.message).toContain(String(row.length));
    }
  });

  it("rejects values other than 0 or 1, naming the first row and column (Req 10.6)", () => {
    for (const bad of [2, -1, 0.5, Number.NaN, Infinity]) {
      const e = fail(bitmapToDeck([[1, 0, 1], [0, bad, 1], [bad, 0, 0]], THREE, OPTIONS));
      expect(e.code).toBe("BITMAP_NOT_BINARY");
      expect(e.message).toContain("Row 1, column 1");
    }
  });

  it("rejects unequal row lengths with BITMAP_NOT_BINARY naming the row", () => {
    const e = fail(bitmapToDeck([[1, 0, 1], [0, 1], [1, 0, 1]], THREE, OPTIONS));
    expect(e.code).toBe("BITMAP_NOT_BINARY");
    expect(e.message).toContain("Row 1");
    const longer = fail(bitmapToDeck([[1, 0, 1], [0, 1, 0, 1]], THREE, OPTIONS));
    expect(longer.code).toBe("BITMAP_NOT_BINARY");
    expect(longer.message).toContain("Row 1");
  });

  it("applies checks in order: width, then height, then binary", () => {
    const tall = (w: number, n: number, v = 0): Bitmap => Array.from({ length: n }, () => Array.from({ length: w }, () => v));
    // Wrong width and too tall: width wins.
    expect(fail(bitmapToDeck(tall(2, 10_001), THREE, OPTIONS)).code).toBe("BITMAP_WIDTH_UNSUPPORTED");
    // Right width, too tall, and non-binary values: height wins.
    expect(fail(bitmapToDeck(tall(3, 10_001, 7), THREE, OPTIONS)).code).toBe("BITMAP_HEIGHT_UNSUPPORTED");
    // Wrong width and non-binary: width wins.
    expect(fail(bitmapToDeck([[7, 7]], THREE, OPTIONS)).code).toBe("BITMAP_WIDTH_UNSUPPORTED");
    // Too-wide profile and empty rows: width wins over the first row's content.
    expect(fail(bitmapToDeck([[7]], WIDE, OPTIONS)).code).toBe("BITMAP_WIDTH_UNSUPPORTED");
  });
});
// Review Group B (2026-12-01-group-b-deckjson-bitmap.md) N-2 and N-3.
describe("bitmap boundaries found in review", () => {
  // Precondition: a profile with exactly 2,048 readable positions (256 x 8, none reserved) and one all-zero row.
  it("accepts readableCount of exactly 2,048", () => {
    const profile = uniformProfile(256, 8);
    expect(profile.readableCount).toBe(2048);
    const deck = must(bitmapToDeck([Array.from({ length: 2048 }, () => 0)], profile, { cardIdPrefix: "bm", actionId: "a1" as never }));
    expect(validateDeck(deck).ok).toBe(true);
  });
  // Precondition: the TINY profile (2 readable positions) and a bitmap whose first bit is -0.
  it("stores a -0 bit as +0", () => {
    const deck = must(bitmapToDeck([[-0, 1]], TINY, { cardIdPrefix: "bm", actionId: "a1" as never }));
    const cell = deck.cards[0]!.cells[0]!;
    expect(Object.is(cell.raw.value, 0)).toBe(true);
    expect(Object.is(cell.initial.effectiveValue, 0)).toBe(true);
  });
});
