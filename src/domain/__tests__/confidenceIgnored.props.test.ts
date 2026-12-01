// Property 24: Interpreter and SVG ignore confidence.
// Validates: Requirements 17.5
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateDeck } from "../deck/validate";
import { runToEnd } from "../loom/simulation";
import { exportCardSvg, exportDeckSvg } from "../svg/exportSvg";
import type { SvgExportOptions } from "../svg/exportSvg";
import type { Card, Cell, Deck, EditEntry, InferenceEntry, PreviousFields } from "../types";
import { arbApprovedRun } from "./generators/loom";
import { SEED_P24 } from "./seeds";

/** Replacement confidences: null, 0 and 1 over-represented, otherwise any number in [0, 1]. */
const arbConfidenceOrNull: fc.Arbitrary<number | null> = fc.oneof(
  { weight: 1, arbitrary: fc.constantFrom<number | null>(null, 0, 1) },
  { weight: 2, arbitrary: fc.double({ min: 0, max: 1, noNaN: true }) },
);

/**
 * Rewrite every confidence in the Deck from `picks` (used in order, cycling), keeping the history valid:
 * the initial confidence, each inference's `confidence` and `previous.confidence`, and each withdrawal's `restored`.
 * An inference entry may carry null only when it has a policy note (validator rule), so other inferences get a number.
 */
function rewriteConfidences(deck: Deck, picks: readonly (number | null)[]): Deck {
  let next = 0;
  const pick = (): number | null => picks[next++ % picks.length] as number | null;
  const cards: Card[] = deck.cards.map((card) => ({
    ...card,
    cells: card.cells.map((cell): Cell => {
      let running = pick();
      const initial = { ...cell.initial, restorationConfidence: running };
      const inferences = new Map<string, InferenceEntry>();
      const history: EditEntry[] = cell.history.map((entry): EditEntry => {
        if (entry.kind === "inference") {
          const previous: PreviousFields = { ...entry.previous, confidence: running };
          const drawn = pick();
          const confidence = drawn === null && entry.policyNote === undefined ? 0.5 : drawn;
          running = confidence;
          const rewritten: InferenceEntry = { ...entry, previous, confidence };
          inferences.set(entry.actionId, rewritten);
          return rewritten;
        }
        if (entry.kind === "withdrawal") {
          const target = inferences.get(entry.reverses);
          const restored = target === undefined ? entry.restored : target.previous;
          running = restored.confidence;
          return { ...entry, restored };
        }
        return entry;
      });
      return { ...cell, initial, history };
    }),
  }));
  return { ...deck, cards };
}

const arbCase = arbApprovedRun(1, 8).chain(({ deck, cfg }) =>
  fc.record({
    deck: fc.constant(deck),
    cfg: fc.constant(cfg),
    picks: fc.array(arbConfidenceOrNull, { minLength: 1, maxLength: 24 }),
    scale: fc.double({ min: 0.1, max: 8, noNaN: true }),
    useMm: fc.boolean(),
  }),
);

describe("Property 24: interpreter and SVG ignore confidence", () => {
  // Precondition: an approved Deck of 1 to 8 cards on a profile of up to 6 x 6 positions with history built by public
  // operations (arbApprovedRun), a valid LoomConfiguration, and a second Deck equal to it except that every confidence
  // (initial, inference, previous, restored) is rewritten from null and [0, 1], with histories kept valid. Exception:
  // the validator allows a null inference confidence only with a policy note, so a drawn null there becomes 0.5.
  // Seed SEED_P24, 100 runs.
  it("runToEnd output and both SVG exports are byte-identical for decks that differ only in confidence", () => {
    let rewrittenDiffers = 0;
    fc.assert(
      fc.property(arbCase, ({ deck: base, cfg, picks, scale, useMm }) => {
        const profile = useMm
          ? {
              ...base.profile,
              physicalDimensions: { cardWidthMm: 40, cardHeightMm: 60, originXMm: 2, originYMm: 3, rowPitchMm: 4, columnPitchMm: 5, holeDiameterMm: 1.5 },
            }
          : base.profile;
        const a: Deck = { ...base, profile };
        const b = rewriteConfidences(a, picks);
        // The rewrite must itself be a valid approved Deck, or the comparison below proves nothing.
        expect(validateDeck(b).ok).toBe(true);
        if (JSON.stringify(a) !== JSON.stringify(b)) rewrittenDiffers += 1;

        // Interpreter. The state's `deck` snapshot differs by construction, so compare everything else as text.
        const runA = runToEnd(a, cfg);
        const runB = runToEnd(b, cfg);
        expect(runA.ok).toBe(true);
        expect(runB.ok).toBe(true);
        if (!runA.ok || !runB.ok) return;
        // shortcut: no canonical writer exists for a SimulationState; JSON.stringify of one code path has a stable
        // key order, so equal text is the byte-identical check. Upgrade if a state writer is added.
        const { deck: _deckA, ...stateA } = runA.value;
        const { deck: _deckB, ...stateB } = runB.value;
        expect(JSON.stringify(stateB)).toBe(JSON.stringify(stateA));

        // SVG, whole deck and every card.
        const options: SvgExportOptions = { scale, unit: useMm ? "mm" : "px", profile };
        const svgA = exportDeckSvg(a, options);
        const svgB = exportDeckSvg(b, options);
        expect(svgA.ok).toBe(true);
        expect(svgB).toStrictEqual(svgA);
        a.cards.forEach((cardA, i) => {
          const cardSvgA = exportCardSvg(cardA, a, options);
          expect(cardSvgA.ok).toBe(true);
          expect(exportCardSvg(b.cards[i] as Card, b, options)).toStrictEqual(cardSvgA);
        });
      }),
      { seed: SEED_P24, numRuns: 100 },
    );
    // Non-vacuity: the rewrite changed the Deck in at least one run.
    expect(rewrittenDiffers).toBeGreaterThan(0);
  });
});
