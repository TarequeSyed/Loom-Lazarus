// Generators for the deck JSON properties (tasks 8.3, 8.5, 8.6). Randomness comes only from fast-check.
import fc from "fast-check";
import { createCard } from "../../card/card";
import { setInferred, withdrawInference } from "../../card/edit";
import { createDeck } from "../../deck/deck";
import { GARIN_PROFILE } from "../../profile/garinProfile";
import type { MachineProfile } from "../../profile/machineProfile";
import type { Card, Deck } from "../../types";
import { applyOps, arbBit, arbCellSeed, arbConfidence, arbEvidence, arbOp } from "./deck";
import { arbProfile } from "./profile";

/** `null`, 0, 1 and numbers in [0, 1]. `-0` is mapped to `0`: JSON text cannot tell them apart. */
export const arbNullableConfidence: fc.Arbitrary<number | null> = fc.oneof(
  { weight: 2, arbitrary: fc.constant(null) },
  { weight: 1, arbitrary: fc.constantFrom(0, 1) },
  { weight: 3, arbitrary: fc.double({ min: 0, max: 1, noNaN: true }).map((v) => (v === 0 ? 0 : v)) },
);

export interface ArbJsonDeckOptions {
  readonly minCards?: number;
  readonly maxCards?: number;
  /** Largest profile dimension (Garin is added as an alternative when the card count is small). */
  readonly maxDimension?: number;
  readonly maxOps?: number;
  /** When true, every cell's initial confidence is drawn from `arbNullableConfidence`, not left `null`. */
  readonly initialConfidences?: boolean;
  /**
   * When true, cell (card-0, 0) has no raw value, receives an accepted inference with a confidence from
   * `arbConfidence`, and that inference is withdrawn before the random operations run.
   */
  readonly withWithdrawal?: boolean;
}

const MAX_GARIN_CARDS = 2;

function arbProfileChoice(maxDimension: number, maxCards: number): fc.Arbitrary<MachineProfile> {
  const generated = arbProfile({ maxDimension });
  if (maxCards > MAX_GARIN_CARDS) return generated;
  return fc.oneof({ weight: 4, arbitrary: generated }, { weight: 1, arbitrary: fc.constant(GARIN_PROFILE) });
}

function normalizeSeed<T extends { raw: { value?: 0 | 1; holeLikelihood?: number } }>(seed: T): T {
  const { holeLikelihood } = seed.raw;
  if (holeLikelihood === undefined || holeLikelihood !== 0) return seed;
  return { ...seed, raw: { ...seed.raw, holeLikelihood: 0 } };
}

/**
 * Valid Decks with 1 to `maxCards` cards, history built by public operations (edit, undo, inference, withdrawal,
 * approve, revoke), and confidences from `null` and [0, 1].
 */
export function arbJsonDeck(options: ArbJsonDeckOptions = {}): fc.Arbitrary<Deck> {
  const minCards = options.minCards ?? 1;
  const maxCards = options.maxCards ?? 6;
  const maxDimension = options.maxDimension ?? 16;
  const maxOps = options.maxOps ?? 14;
  const initialConfidences = options.initialConfidences ?? true;
  const withWithdrawal = options.withWithdrawal ?? false;
  return arbProfileChoice(maxDimension, maxCards).chain((profile) => {
    const cardCount =
      profile === GARIN_PROFILE
        ? fc.integer({ min: 1, max: Math.min(maxCards, MAX_GARIN_CARDS) })
        : fc.integer({ min: minCards, max: maxCards });
    return cardCount.chain((count) =>
      fc
        .tuple(
          fc.array(fc.array(arbCellSeed, { minLength: profile.readableCount, maxLength: profile.readableCount }), {
            minLength: count,
            maxLength: count,
          }),
          fc.array(arbNullableConfidence, { minLength: count * profile.readableCount, maxLength: count * profile.readableCount }),
          fc.array(arbOp({ withApproval: true }), { maxLength: maxOps }),
          fc.tuple(arbEvidence, arbConfidence, arbBit),
        )
        .map(([seeds, confidences, ops, [evidence, confidence, value]]) => {
          const cards: Card[] = seeds.map((cardSeeds, cardIndex) => {
            const normalized = cardSeeds.map(normalizeSeed);
            const adjusted = withWithdrawal && cardIndex === 0 ? [{ raw: {} }, ...normalized.slice(1)] : normalized;
            const made = createCard(profile, `card-${cardIndex}`, adjusted);
            if (!made.ok) throw new Error(`generator: createCard failed: ${made.error.code}`);
            if (!initialConfidences) return made.value;
            return {
              ...made.value,
              cells: made.value.cells.map((cell, readIndex) => ({
                ...cell,
                initial: {
                  ...cell.initial,
                  restorationConfidence: confidences[cardIndex * profile.readableCount + readIndex] ?? null,
                },
              })),
            };
          });
          const deck = createDeck(profile, cards, "init");
          if (!deck.ok) throw new Error(`generator: createDeck failed: ${deck.error.code}`);
          let current = deck.value;
          if (withWithdrawal) {
            const inferred = setInferred(current, {
              cardId: "card-0",
              readIndex: 0,
              actionId: "forced-infer",
              provenance: "repeat-inferred",
              value,
              confidence,
              evidence,
            });
            if (!inferred.ok) throw new Error(`generator: forced inference failed: ${inferred.error.code}`);
            const withdrawn = withdrawInference(inferred.value, { cardId: "card-0", readIndex: 0, actionId: "forced-withdraw" });
            if (!withdrawn.ok) throw new Error(`generator: forced withdrawal failed: ${withdrawn.error.code}`);
            current = withdrawn.value;
          }
          return applyOps(current, ops, "gen");
        }),
    );
  });
}
