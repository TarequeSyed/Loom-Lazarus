// Property 21: SVG export is deterministic and carries the caveat.
// Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.10
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { effectiveView } from "../card/card";
import { currentApproval } from "../deck/approval";
import type { MachineProfile } from "../profile/machineProfile";
import { SVG_CAVEAT, exportCardSvg, exportDeckSvg } from "../svg/exportSvg";
import type { SvgExportOptions } from "../svg/exportSvg";
import type { Deck } from "../types";
import { arbApprovedDeck, arbDeck } from "./generators/deck";
import { SEED_P21 } from "./seeds";

const FORBIDDEN = [["laser", "ready"], ["cut", "ready"], ["machine", "ready"]].map((p) => p.join("-"));

/** Declared dimensions for a generated profile, and an optional geometric-inference basis for the reserved field. */
const arbShapedDeck: fc.Arbitrary<Deck> = fc
  .tuple(fc.oneof(arbDeck, arbApprovedDeck), fc.boolean(), fc.boolean())
  .map(([deck, withDims, inferredReserved]) => {
    const profile: MachineProfile = {
      ...deck.profile,
      ...(withDims
        ? {
            physicalDimensions: {
              cardWidthMm: 40,
              cardHeightMm: 60,
              originXMm: 2,
              originYMm: 3,
              rowPitchMm: 4,
              columnPitchMm: 5,
              holeDiameterMm: 1.5,
            },
          }
        : {}),
      verification: {
        ...deck.profile.verification,
        reservedPositions: {
          ...deck.profile.verification.reservedPositions,
          basis: inferredReserved ? "geometric-inference" : "unknown",
        },
      },
    };
    return { ...deck, profile };
  });

interface Case {
  readonly deck: Deck;
  readonly options: SvgExportOptions;
  readonly cardIndex: number;
}

/** Options for a deck: valid or invalid scale, unit px, mm or cm, the deck profile or one with another id. */
function arbSvgOptions(deck: Deck): fc.Arbitrary<SvgExportOptions> {
  const scale = fc.oneof(
    { weight: 6, arbitrary: fc.double({ min: 0.001, max: 50, noNaN: true }) },
    { weight: 1, arbitrary: fc.constantFrom(0, -1, Number.NaN, Number.POSITIVE_INFINITY) },
  );
  const unit = fc.oneof(
    { weight: 5, arbitrary: fc.constantFrom("px", "mm") },
    { weight: 1, arbitrary: fc.constant("cm") },
  );
  const profile = fc.oneof(
    { weight: 6, arbitrary: fc.constant(deck.profile) },
    { weight: 1, arbitrary: fc.constant({ ...deck.profile, profileId: `${deck.profile.profileId}-other` }) },
  );
  return fc.record({ scale, unit, profile }) as unknown as fc.Arbitrary<SvgExportOptions>;
}

const arbCase: fc.Arbitrary<Case> = arbShapedDeck.chain((deck) =>
  fc.record({
    deck: fc.constant(deck),
    options: arbSvgOptions(deck),
    cardIndex: fc.nat({ max: deck.cards.length - 1 }),
  }),
);

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

describe("Property 21: SVG export", () => {
  // Precondition: a valid generated Deck (approved or not, 1 to 3 cards) and options that may be invalid
  // (scale 0, negative, NaN or infinite; unit cm; a profile with another id; mm without declared dimensions).
  it("returns the expected error for bad options, otherwise deterministic SVG with the required content", () => {
    fc.assert(
      fc.property(arbCase, ({ deck, options, cardIndex }) => {
        const expected = ((): string | undefined => {
          if (!Number.isFinite(options.scale) || options.scale <= 0 || (options.unit as string) === "cm") {
            return "INVALID_EXPORT_OPTIONS";
          }
          if (options.profile.profileId !== deck.profile.profileId) return "INVALID_FORMAT";
          if (options.unit === "mm" && deck.profile.physicalDimensions === undefined) {
            return "PHYSICAL_DIMENSIONS_UNAVAILABLE";
          }
          return undefined;
        })();
        const card = deck.cards[cardIndex]!;
        const whole = exportDeckSvg(deck, options);
        const single = exportCardSvg(card, deck, options);
        if (expected !== undefined) {
          expect(whole.ok).toBe(false);
          expect(single.ok).toBe(false);
          if (!whole.ok) expect(whole.error.code).toBe(expected);
          if (!single.ok) expect(single.error.code).toBe(expected);
          return;
        }
        expect(whole.ok).toBe(true);
        expect(single.ok).toBe(true);
        if (!whole.ok || !single.ok) return;

        // Determinism (Req 11.8): equal inputs, byte-identical text.
        const again = exportDeckSvg(structuredClone(deck), { ...options, profile: structuredClone(options.profile) });
        expect(again).toStrictEqual(whole);

        const profile = deck.profile;
        const approval = currentApproval(deck);
        const cardsLifted = (indexes: number[]): number =>
          indexes.reduce(
            (n, i) => n + deck.cards[i]!.cells.filter((c) => effectiveView(c).effectiveValue === 1).length,
            0,
          );
        const cases: [string, number[]][] = [
          [whole.value, deck.cards.map((_, i) => i)],
          [single.value, [cardIndex]],
        ];
        for (const [text, indexes] of cases) {
          // Caveat in a desc and in a visible text (Req 11.6).
          expect(text).toContain(`<desc>${SVG_CAVEAT}</desc>`);
          expect(text).toMatch(new RegExp(`<text [^>]*>${SVG_CAVEAT}</text>`));
          // Metadata (Req 11.4).
          expect(text).toContain(`profileId="${profile.profileId}"`);
          expect(text).toContain(`unit="${options.unit}"`);
          expect(text).toMatch(/scale="[0-9.e+-]+"/);
          for (const field of ["gridSize", "reservedPositions", "endHoles", "readOrder", "physicalDimensions"] as const) {
            const v = profile.verification[field];
            expect(text).toContain(`<verification field="${field}" status="${v.status}" basis="${v.basis}"`);
          }
          expect(text.includes('geometry="schematic-grid"')).toBe(options.unit === "px");
          // One element per lifted readable cell, reserved elements identified separately.
          expect(count(text, 'class="lifted')).toBe(cardsLifted(indexes));
          // No other circles (review 2026-12-01-group-b-svg-docs.md, B-1): every circle is a lifted cell, a reserved
          // element, or an inferred cell that is not lifted.
          expect(text).not.toMatch(/class="(down|unresolved)"/);
          expect(count(text, "<circle")).toBe(
            cardsLifted(indexes) +
              count(text, 'class="reserved"') +
              count(text, 'class="down inferred"') +
              count(text, 'class="unresolved inferred"'),
          );
          expect(count(text, 'class="reserved"')).toBe(indexes.length * profile.reservedPositions.length);
          // Approval marker (Req 11.7).
          expect(count(text, ">unapproved</text>")).toBe(approval === "unapproved" ? indexes.length : 0);
          // Inferred location label (Req 11.10).
          const reservedLabels = profile.verification.reservedPositions.basis === "geometric-inference"
            ? indexes.length * profile.reservedPositions.length
            : 0;
          expect(count(text, "<title>inferred location</title>")).toBe(reservedLabels);
          // Inferred cells carry class and provenance.
          const inferredCells = indexes.reduce(
            (n, i) =>
              n +
              deck.cards[i]!.cells.filter((c) =>
                ["repeat-inferred", "symmetry-inferred", "ambiguous"].includes(effectiveView(c).provenance),
              ).length,
            0,
          );
          expect(count(text, " inferred\"")).toBe(inferredCells);
          expect(count(text, " data-provenance=\"")).toBe(inferredCells);
          // Wording (Req 11.5).
          for (const word of FORBIDDEN) expect(text.toLowerCase()).not.toContain(word);
        }
        expect(whole.value.startsWith("<svg ")).toBe(true);
      }),
      { seed: SEED_P21, numRuns: 100 },
    );
  });
});
