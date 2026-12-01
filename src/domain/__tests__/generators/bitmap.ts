// Bitmap generators (task 16.1, design "Generators").
// Randomness comes only from fast-check. A bitmap is plain data: rows of numbers.
import fc from "fast-check";
import type { Bitmap } from "../../bitmap/bitmapToDeck";
import { LIMITS } from "../../limits";

const arbBit01 = fc.constantFrom(0, 1);

/** Binary bitmap of `readableCount` columns and 1 to 40 rows. */
export function arbBitmap(readableCount: number): fc.Arbitrary<Bitmap> {
  return fc.array(fc.array(arbBit01, { minLength: readableCount, maxLength: readableCount }), { minLength: 1, maxLength: 40 });
}

/** The code `bitmapToDeck` must return, with the row and column it must name where the spec says so. */
export interface MalformedBitmap {
  readonly name: string;
  readonly bitmap: Bitmap;
  readonly code: "BITMAP_WIDTH_UNSUPPORTED" | "BITMAP_HEIGHT_UNSUPPORTED" | "BITMAP_NOT_BINARY";
  /** Width of the first row, for a width error. */
  readonly suppliedWidth?: number;
  /** First offending row (and column, when a value rather than a length is wrong), for a binary error. */
  readonly row?: number;
  readonly column?: number;
}

const BAD_VALUES: readonly number[] = [2, -1, 0.5, 7, 1.0000001, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

/** A length other than `n`, from 0 to n + 3. */
const otherLength = (n: number): fc.Arbitrary<number> => fc.integer({ min: 0, max: n + 3 }).filter((w) => w !== n);

/**
 * A bitmap with exactly one kind of defect, tagged with the code the converter must return:
 * wrong width (every row the same wrong length, including 0), no rows, over 10,000 rows (the row array is
 * shared, so nothing large is allocated), values other than 0 or 1, or a later row of a different length.
 */
export function arbMalformedBitmap(readableCount: number): fc.Arbitrary<MalformedBitmap> {
  const n = readableCount;
  const wrongWidth = fc
    .tuple(otherLength(n), fc.integer({ min: 1, max: 6 }))
    .map(([w, height]): MalformedBitmap => ({
      name: "wrong width",
      bitmap: Array.from({ length: height }, () => Array.from({ length: w }, () => 0)),
      code: "BITMAP_WIDTH_UNSUPPORTED",
      suppliedWidth: w,
    }));
  const empty = fc.constant<MalformedBitmap>({ name: "no rows", bitmap: [], code: "BITMAP_HEIGHT_UNSUPPORTED" });
  const tooTall = fc.integer({ min: LIMITS.maxBitmapRows + 1, max: LIMITS.maxBitmapRows + 50 }).map((height): MalformedBitmap => {
    const row = Array.from({ length: n }, () => 1);
    return { name: "too tall", bitmap: Array.from({ length: height }, () => row), code: "BITMAP_HEIGHT_UNSUPPORTED" };
  });
  const nonBinary = arbBitmap(n).chain((base) =>
    fc
      .uniqueArray(fc.tuple(fc.nat({ max: base.length - 1 }), fc.nat({ max: n - 1 })), {
        minLength: 1,
        maxLength: 4,
        selector: ([r, c]) => `${r}:${c}`,
      })
      .chain((spots) =>
        // One bad value per bitmap, so each value class is exercised alone.
        fc.constantFrom(...BAD_VALUES).map((bad): MalformedBitmap => {
          const rows = base.map((row) => [...row]);
          spots.forEach(([r, c]) => {
            (rows[r] as number[])[c] = bad;
          });
          const first = [...spots].sort((a, b) => a[0] - b[0] || a[1] - b[1])[0] as [number, number];
          return { name: "non-binary value", bitmap: rows, code: "BITMAP_NOT_BINARY", row: first[0], column: first[1] };
        }),
      ),
  );
  const ragged = fc
    .tuple(fc.array(fc.array(arbBit01, { minLength: n, maxLength: n }), { minLength: 2, maxLength: 8 }), otherLength(n))
    .chain(([base, length]) =>
      fc.integer({ min: 1, max: base.length - 1 }).map((r): MalformedBitmap => {
        const rows = base.map((row) => [...row]);
        rows[r] = Array.from({ length }, () => 1);
        return { name: "unequal row lengths", bitmap: rows, code: "BITMAP_NOT_BINARY", row: r };
      }),
    );
  return fc.oneof(
    { weight: 3, arbitrary: wrongWidth },
    { weight: 1, arbitrary: empty },
    { weight: 1, arbitrary: tooTall },
    { weight: 3, arbitrary: nonBinary },
    { weight: 3, arbitrary: ragged },
  );
}
