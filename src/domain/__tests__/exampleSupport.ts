// Shared fixtures for the example tests (test support, not production code).
import { createCard, effectiveView } from "../card/card";
import type { CellSeed } from "../card/card";
import { setInferred } from "../card/edit";
import { createDeck } from "../deck/deck";
import { GARIN_PROFILE } from "../profile/garinProfile";
import type { MachineProfile } from "../profile/machineProfile";
import type { Deck } from "../types";

/** A 1 x 2 profile with no reserved positions; a deck of up to 10,000 such cards stays small. */
export const TINY: MachineProfile = {
  ...GARIN_PROFILE,
  profileId: "tiny-1x2",
  displayName: "Tiny test profile",
  gridRows: 1,
  gridColumns: 2,
  readableCount: 2,
  reservedPositions: [],
};

type AnyResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly code: string } };

export function must<T>(r: AnyResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}`);
  return r.value;
}

export function codeOf(r: AnyResult<unknown>): string {
  return r.ok ? "ok" : r.error.code;
}

export const empty = (n: number): CellSeed[] => Array.from({ length: n }, () => ({ raw: {} }));
export const observed = (n: number, value: 0 | 1 = 1): CellSeed[] => Array.from({ length: n }, () => ({ raw: { value } }));

/** One TINY card "c0": cell 0 has no raw value (ambiguous, null confidence), cell 1 is observed as 1. */
export function tinyDeck(): Deck {
  const card = must(createCard(TINY, "c0", [{ raw: {} }, { raw: { value: 1 } }]));
  return must(createDeck(TINY, [card], "init"));
}

/** Accept a repeat-inferred value 1 on cell 0. */
export function inferCell0(deck: Deck, actionId: string, confidence = 0.7): Deck {
  return must(
    setInferred(deck, {
      cardId: "c0",
      readIndex: 0,
      actionId,
      provenance: "repeat-inferred",
      value: 1,
      confidence,
      evidence: { text: "rows 1 to 4 repeat at period 2", refs: [] },
    }),
  );
}

export function viewOf(deck: Deck, readIndex: number, cardIndex = 0) {
  const cell = deck.cards[cardIndex]?.cells[readIndex];
  if (cell === undefined) throw new Error("missing cell");
  return effectiveView(cell);
}