/**
 * Bitmap converter (design.md, "Bitmap converter").
 *
 * Every created cell has `raw.value` = the bit, provenance `observed` and `restorationConfidence` the number 1
 * (the specified import value for ground-truth input; not `null`). Image decoding and thresholding are the
 * caller's job.
 *
 * Representable pattern space (Req 10.3): bitmaps whose width equals the profile `readableCount`, with
 * Reserved_Positions carrying no data. With threads-per-hook t, the rendered fabric is `readableCount * t` wide and
 * each hook's value spans its t threads by the selected Hook_Mapping: adjacent threads under
 * `contiguous-visualization`, threads spaced `readableCount` apart under `repeat`. At t = 1, mirror `none` and
 * either mapping, lifted fabric cells equal the bitmap 1 values row for row.
 */
import { createCard } from "../card/card";
import type { CellSeed } from "../card/card";
import { createDeck } from "../deck/deck";
import type { ActionId } from "../brand";
import { LIMITS } from "../limits";
import type { MachineProfile } from "../profile/machineProfile";
import type { Result } from "../result";
import { err, makeError } from "../result";
import type { Card, Deck, Evidence } from "../types";

export type Bitmap = readonly (readonly number[])[];

const BITMAP_EVIDENCE: Evidence = { text: "Value supplied from a binary bitmap.", refs: [{ kind: "note" }] };

/** Card ids pad the row to 4 digits, enough for the largest row index (9,999). */
const ROW_DIGITS = String(LIMITS.maxBitmapRows - 1).length;

/**
 * Convert a binary bitmap to a Deck, one card per row, bitmap column c = readIndex c, card ids
 * `${cardIdPrefix}-${zero-padded row}`.
 *
 * An empty bitmap `[]` has no width, so it reports `BITMAP_HEIGHT_UNSUPPORTED` (the height check runs first when
 * the bitmap has no rows, Req 10.10).
 *
 * Errors, in check order: `BITMAP_WIDTH_UNSUPPORTED` (readableCount above 2,048 or width differs from
 * readableCount; no crop, pad or scale), `BITMAP_HEIGHT_UNSUPPORTED` (0 or above 10,000 rows),
 * `BITMAP_NOT_BINARY` (a value other than 0 or 1, or unequal row lengths, naming the first row and column).
 * Width is the length of the first row. For a row whose length differs from it, the reported column is the first
 * missing or extra column.
 */
export function bitmapToDeck(
  bitmap: Bitmap,
  profile: MachineProfile,
  options: { cardIdPrefix: string; actionId: ActionId },
): Result<Deck> {
  const height = bitmap.length;
  if (height === 0) {
    return err(makeError("BITMAP_HEIGHT_UNSUPPORTED", "The bitmap is empty (0 rows); allowed 1 to 10000."));
  }
  const width = bitmap[0]?.length ?? 0;
  if (profile.readableCount > LIMITS.maxBitmapColumns) {
    return err(
      makeError(
        "BITMAP_WIDTH_UNSUPPORTED",
        `The profile has ${profile.readableCount} readable positions; the maximum is ${LIMITS.maxBitmapColumns}.`,
      ),
    );
  }
  if (width !== profile.readableCount) {
    return err(
      makeError("BITMAP_WIDTH_UNSUPPORTED", `Expected width ${profile.readableCount}, supplied width ${width}.`),
    );
  }
  if (height > LIMITS.maxBitmapRows) {
    return err(makeError("BITMAP_HEIGHT_UNSUPPORTED", `${height} rows; allowed 1 to ${LIMITS.maxBitmapRows}.`));
  }
  for (let r = 0; r < height; r += 1) {
    const row = bitmap[r] ?? [];
    const common = Math.min(row.length, width);
    for (let c = 0; c < common; c += 1) {
      if (row[c] !== 0 && row[c] !== 1) {
        return err(makeError("BITMAP_NOT_BINARY", `Row ${r}, column ${c} is not 0 or 1.`));
      }
    }
    if (row.length !== width) {
      return err(
        makeError("BITMAP_NOT_BINARY", `Row ${r} has length ${row.length}; expected ${width} (first offending column ${common}).`),
      );
    }
  }

  const cards: Card[] = [];
  for (let r = 0; r < height; r += 1) {
    const row = bitmap[r] ?? [];
    const seeds: CellSeed[] = row.map((bit) => {
      // -0 passes the binary check (-0 === 0); store +0 so the Deck round-trips through JSON unchanged.
      const value: 0 | 1 = bit === 1 ? 1 : 0;
      return { raw: { value }, initial: { provenance: "observed", effectiveValue: value, evidence: BITMAP_EVIDENCE } };
    });
    const card = createCard(profile, `${options.cardIdPrefix}-${String(r).padStart(ROW_DIGITS, "0")}`, seeds);
    if (!card.ok) return card;
    // createCard assigns null confidence (nothing evaluated). A supplied bitmap is ground truth: confidence 1.
    cards.push({
      ...card.value,
      cells: card.value.cells.map((cell) => ({ ...cell, initial: { ...cell.initial, restorationConfidence: 1 } })),
    });
  }
  return createDeck(profile, cards, options.actionId);
}