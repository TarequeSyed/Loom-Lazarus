// Core unit and example tests (task 6.14). Requirements 3.5, 5.10, 5.11, 5.14, 5.15, 5.18a, 5.20, 5.23, 5.39, 6.2,
// 7.13, 12.2, 12.5, 13.5, 13.16, 17.1 to 17.4, 17.7.
import { describe, expect, it } from "vitest";
import type { GridColumn, GridRow, ReadIndex } from "../brand";
import { createCard } from "../card/card";
import type { InferenceInput } from "../card/edit";
import { setInferred, undoEdit, userEdit, withdrawInference } from "../card/edit";
import { currentApproval, requestApproval, revokeApproval } from "../deck/approval";
import { compareCells, deriveDamagedDeck } from "../deck/compare";
import { createDeck, reorderCards } from "../deck/deck";
import { validateDeck } from "../deck/validate";
import { GARIN_PROFILE } from "../profile/garinProfile";
import { validateProfile } from "../profile/machineProfile";
import type { MachineProfile } from "../profile/machineProfile";
import { gridToReadIndex } from "../profile/readOrder";
import type { ReportedError } from "../result";
import type { Deck, RawObservation } from "../types";
import { TINY, codeOf, empty, must, observed, tinyDeck, viewOf } from "./exampleSupport";
import { deepFreeze } from "./helpers";
import { SEED_AUX_DAMAGE } from "./seeds";

const POLICY = { ambiguousAs: "down" as const, note: "treated as down" };

describe("reserved positions (completes Properties 2 and 3)", () => {
  it("a reserved grid position has no read index, and the card is unchanged", () => {
    const card = deepFreeze(must(createCard(GARIN_PROFILE, "g0", observed(400))));
    const before = structuredClone(card);
    expect(codeOf(gridToReadIndex(GARIN_PROFILE, { gridRow: 25 as GridRow, gridColumn: 3 as GridColumn }))).toBe("RESERVED_POSITION");
    expect(card).toEqual(before);
  });

  it("a profile with replaced reserved positions validates, and its cards and deck validate and approve", () => {
    const role = GARIN_PROFILE.reservedPositions[0]?.role ?? "alignment";
    const alt: MachineProfile = {
      ...GARIN_PROFILE,
      profileId: "garin-alt-reserved",
      reservedPositions: Array.from({ length: 8 }, (_, gridColumn) => ({ gridRow: 0, gridColumn, role })),
    };
    expect(validateProfile(alt).ok).toBe(true);
    expect(codeOf(gridToReadIndex(alt, { gridRow: 0 as GridRow, gridColumn: 0 as GridColumn }))).toBe("RESERVED_POSITION");
    expect(codeOf(gridToReadIndex(alt, { gridRow: 25 as GridRow, gridColumn: 0 as GridColumn }))).toBe("ok");
    const deck = must(createDeck(alt, [must(createCard(alt, "a0", observed(400)))], "init"));
    expect(validateDeck(deck).ok).toBe(true);
    expect(currentApproval(must(requestApproval(deck, { actionId: "a1" })))).toBe("approved");
  });
});

describe("edits and undo", () => {
  it("a second undo on the same cell returns NOTHING_TO_UNDO", () => {
    let deck = must(userEdit(tinyDeck(), { cardId: "c0", readIndex: 1, value: 0, editNote: "checked", actionId: "e1" }));
    deck = must(undoEdit(deck, { cardId: "c0", readIndex: 1, actionId: "u1" }));
    expect(codeOf(undoEdit(deck, { cardId: "c0", readIndex: 1, actionId: "u2" }))).toBe("NOTHING_TO_UNDO");
  });

  it("undoing an edit made on an approved deck restores approved through a new record", () => {
    const approved = must(requestApproval(must(createDeck(TINY, [must(createCard(TINY, "c0", observed(2)))], "init")), { actionId: "a1" }));
    const edited = must(userEdit(approved, { cardId: "c0", readIndex: 0, value: 0, editNote: "checked", actionId: "e1" }));
    expect(currentApproval(edited)).toBe("unapproved");
    const undone = must(undoEdit(edited, { cardId: "c0", readIndex: 0, actionId: "u1" }));
    expect(currentApproval(undone)).toBe("approved");
    expect(undone.approvals.length).toBe(approved.approvals.length + 2);
    expect(undone.approvals[undone.approvals.length - 1]).toMatchObject({ actionId: "u1", state: "approved", cause: "undo" });
  });

  it("reports UNKNOWN_CARD, DUPLICATE_ACTION_ID, EDIT_NOTE_REQUIRED and EVIDENCE_TOO_LONG at the limit", () => {
    const deck = tinyDeck();
    const edit = (over: Partial<{ cardId: string; editNote: string; actionId: string }>) =>
      userEdit(deck, { cardId: "c0", readIndex: 1, value: 0, editNote: "checked", actionId: "e1", ...over });
    expect(codeOf(edit({ cardId: "nope" }))).toBe("UNKNOWN_CARD");
    expect(codeOf(edit({ actionId: "init" }))).toBe("DUPLICATE_ACTION_ID");
    expect(codeOf(edit({ editNote: "" }))).toBe("EDIT_NOTE_REQUIRED");
    expect(codeOf(edit({ editNote: "   " }))).toBe("EDIT_NOTE_REQUIRED");
    expect(codeOf(edit({ editNote: "x".repeat(1000) }))).toBe("ok");
    expect(codeOf(edit({ editNote: "x".repeat(1001) }))).toBe("EVIDENCE_TOO_LONG");
  });
});

describe("approval", () => {
  it("UNRESOLVED_CELLS lists 100 cells and carries the true total", () => {
    const deck = must(createDeck(GARIN_PROFILE, [must(createCard(GARIN_PROFILE, "g0", empty(400)))], "init"));
    const result = requestApproval(deck, { actionId: "a1" });
    expect(codeOf(result)).toBe("UNRESOLVED_CELLS");
    if (result.ok) return;
    const report = (result.error as ReportedError).report;
    expect(report.violations.length).toBe(100);
    expect(report.totalViolations).toBe(400);
    expect(report.violations[0]?.path).toBe("cards[0].cells[0]");
  });

  it("a derived policy action id that collides returns DUPLICATE_ACTION_ID and leaves the deck unchanged", () => {
    const deck = deepFreeze(
      must(setInferred(tinyDeck(), { cardId: "c0", readIndex: 0, actionId: "ap#c0#0", provenance: "ambiguous", confidence: 0.3, evidence: { text: "conflict", refs: [] } })),
    );
    const before = structuredClone(deck);
    expect(codeOf(requestApproval(deck, { actionId: "ap", policy: POLICY }))).toBe("DUPLICATE_ACTION_ID");
    expect(deck).toEqual(before);
  });
});

describe("deck size", () => {
  it("accepts 10,000 cards and rejects 10,001 with DECK_SIZE_OUT_OF_RANGE", () => {
    const cards = Array.from({ length: 10_001 }, (_, n) => must(createCard(TINY, `c${n}`, observed(2))));
    expect(codeOf(createDeck(TINY, cards.slice(0, 10_000), "init"))).toBe("ok");
    expect(codeOf(createDeck(TINY, cards, "init"))).toBe("DECK_SIZE_OUT_OF_RANGE");
  });
});

describe("confidence boundaries (Req 17.1, 17.2, 17.7)", () => {
  function withConfidence(deck: Deck, value: unknown, remove = false): unknown {
    const copy = structuredClone(deck) as unknown as { cards: { cells: { initial: Record<string, unknown> }[] }[] };
    const initial = copy.cards[0]?.cells[0]?.initial;
    if (initial === undefined) throw new Error("missing cell");
    if (remove) delete initial["restorationConfidence"];
    else initial["restorationConfidence"] = value;
    return copy;
  }
  const base = must(createDeck(TINY, [must(createCard(TINY, "c0", observed(2)))], "init"));

  it.each([null, 0, 1])("validator accepts restorationConfidence %s", (value) => {
    expect(validateDeck(withConfidence(base, value)).ok).toBe(true);
  });

  it.each([-0.0001, 1.0001, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "validator rejects restorationConfidence %s with PROBABILITY_OUT_OF_RANGE naming the cell",
    (value) => {
      const result = validateDeck(withConfidence(base, value));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      const v = result.error.report.violations.find((x) => x.code === "PROBABILITY_OUT_OF_RANGE");
      expect(v?.path).toContain("cards[0].cells[0]");
    },
  );

  it("an absent or undefined restorationConfidence is MISSING_REQUIRED_FIELD, never null", () => {
    for (const input of [withConfidence(base, undefined, true), withConfidence(base, undefined)]) {
      const result = validateDeck(input);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      const v = result.error.report.violations.find((x) => x.code === "MISSING_REQUIRED_FIELD");
      expect(v?.path).toContain("cells[0].initial.restorationConfidence");
    }
  });

  it("setInferred with a null confidence returns PROBABILITY_OUT_OF_RANGE and leaves the deck unchanged", () => {
    const deck = deepFreeze(tinyDeck());
    const before = structuredClone(deck);
    const input = { cardId: "c0", readIndex: 0, actionId: "i1", provenance: "repeat-inferred", value: 1, confidence: null, evidence: { text: "x", refs: [] } } as unknown as InferenceInput;
    expect(codeOf(setInferred(deck, input))).toBe("PROBABILITY_OUT_OF_RANGE");
    expect(deck).toEqual(before);
  });

  it("createCard gives every cell restorationConfidence null", () => {
    const seeds = Array.from({ length: 400 }, (_, n) => (n % 3 === 0 ? { raw: {} } : { raw: { value: (n % 2) as 0 | 1, holeLikelihood: 0.8 } }));
    const card = must(createCard(GARIN_PROFILE, "g0", seeds));
    expect(card.cells.every((cell) => cell.initial.restorationConfidence === null)).toBe(true);
  });

  it("edit, undo, approval with and without policy, and structure operations keep null and 0 unchanged and distinct", () => {
    const zero = () => Object.is(viewOf(deck, 0).restorationConfidence, 0);
    const nul = () => viewOf(deck, 1).restorationConfidence === null;
    let deck = must(setInferred(tinyDeck(), { cardId: "c0", readIndex: 0, actionId: "i0", provenance: "ambiguous", confidence: 0, evidence: { text: "conflicting rows", refs: [] } }));
    expect(zero() && nul()).toBe(true);
    deck = must(userEdit(deck, { cardId: "c0", readIndex: 1, value: 0, editNote: "checked", actionId: "e1" }));
    expect(zero() && nul()).toBe(true);
    deck = must(undoEdit(deck, { cardId: "c0", readIndex: 1, actionId: "u1" }));
    expect(zero() && nul()).toBe(true);
    deck = must(requestApproval(deck, { actionId: "a1", policy: POLICY }));
    expect(zero() && nul()).toBe(true);
    deck = must(reorderCards(deck, ["c0"], "r1"));
    expect(zero() && nul()).toBe(true);
    deck = must(requestApproval(deck, { actionId: "a2" }));
    expect(zero() && nul()).toBe(true);
  });
});

describe("neutral comparison and damage hook", () => {
  function lcg(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }

  it("deriveDamagedDeck leaves the truth deck unchanged and returns a valid unapproved deck", () => {
    const seeds = Array.from({ length: 400 }, (_, n) => ({ raw: { value: (n % 2) as 0 | 1 } }));
    const truth = deepFreeze(must(createDeck(GARIN_PROFILE, [must(createCard(GARIN_PROFILE, "g0", seeds))], "init")));
    const before = structuredClone(truth);
    let dropped = 0;
    const damage = (rng: () => number, ctx: { raw: RawObservation }): RawObservation => {
      if (rng() < 0.3) {
        dropped += 1;
        return {};
      }
      return ctx.raw;
    };
    const damaged = deriveDamagedDeck(truth, damage, lcg(SEED_AUX_DAMAGE), "dmg");
    expect(damaged.ok).toBe(true);
    if (!damaged.ok) return;
    expect(truth).toEqual(before);
    expect(currentApproval(damaged.value)).toBe("unapproved");
    expect(validateDeck(damaged.value).ok).toBe(true);
    expect(dropped).toBeGreaterThan(0);

    const self = must(compareCells(truth, truth));
    expect(self).toStrictEqual({ total: 400, matching: 400, mismatchTotal: 0, mismatches: [] });
    const diff = must(compareCells(truth, damaged.value));
    expect(diff.mismatchTotal).toBe(dropped);
    expect(diff.mismatches[0]?.candidate).toBeUndefined();
    expect(typeof (diff.mismatches[0]?.readIndex as ReadIndex)).toBe("number");
  });

  it("compareCells refuses decks of different shapes with DECK_SHAPE_MISMATCH", () => {
    const a = must(createDeck(TINY, [must(createCard(TINY, "c0", observed(2)))], "init"));
    const b = must(createDeck(TINY, [must(createCard(TINY, "other", observed(2)))], "init"));
    expect(codeOf(compareCells(a, b))).toBe("DECK_SHAPE_MISMATCH");
  });
});

describe("approval integrity (Req 5.40, 5.41, 5.42, 13.30)", () => {
  const approvedTiny = () => must(requestApproval(must(createDeck(TINY, [must(createCard(TINY, "c0", observed(2)))], "init")), { actionId: "a1" }));
  const inferInput = (actionId: string): InferenceInput => ({
    cardId: "c0",
    readIndex: 0,
    actionId,
    provenance: "ambiguous",
    confidence: 0.2,
    evidence: { text: "conflicting rows", refs: [] },
  });

  it("setInferred on an approved deck returns DECK_APPROVED and leaves the deck unchanged", () => {
    const deck = deepFreeze(approvedTiny());
    const before = structuredClone(deck);
    expect(codeOf(setInferred(deck, inferInput("i1")))).toBe("DECK_APPROVED");
    expect(deck).toEqual(before);
  });

  it("DUPLICATE_ACTION_ID precedes DECK_APPROVED", () => {
    expect(codeOf(setInferred(approvedTiny(), inferInput("a1")))).toBe("DUPLICATE_ACTION_ID");
  });

  it("undo after a later entry leaves the deck unapproved", () => {
    let deck = must(userEdit(approvedTiny(), { cardId: "c0", readIndex: 0, value: 0, editNote: "checked", actionId: "e1" }));
    deck = must(userEdit(deck, { cardId: "c0", readIndex: 1, value: 0, editNote: "checked", actionId: "e2" }));
    deck = must(undoEdit(deck, { cardId: "c0", readIndex: 0, actionId: "u1" }));
    expect(currentApproval(deck)).toBe("unapproved");
    expect(validateDeck(deck).ok).toBe(true);
  });

  it("undo after a later approval record leaves the deck unapproved", () => {
    let deck = must(userEdit(approvedTiny(), { cardId: "c0", readIndex: 0, value: 0, editNote: "checked", actionId: "e1" }));
    deck = must(requestApproval(deck, { actionId: "a2" }));
    deck = must(revokeApproval(deck, { actionId: "r1" }));
    deck = must(undoEdit(deck, { cardId: "c0", readIndex: 0, actionId: "u1" }));
    expect(currentApproval(deck)).toBe("unapproved");
  });

  it("the reported hole: edit, inference elsewhere, undo no longer yields an approved deck with an unreviewed value", () => {
    const seeds = [{ raw: {} }, { raw: { value: 1 as const } }];
    let deck = must(createDeck(TINY, [must(createCard(TINY, "c0", seeds))], "init"));
    deck = must(setInferred(deck, { ...inferInput("i0"), provenance: "repeat-inferred", value: 1 }));
    deck = must(requestApproval(deck, { actionId: "a1" }));
    deck = must(userEdit(deck, { cardId: "c0", readIndex: 1, value: 0, editNote: "checked", actionId: "e1" }));
    deck = must(withdrawInference(deck, { cardId: "c0", readIndex: 0, actionId: "w1" }));
    deck = must(undoEdit(deck, { cardId: "c0", readIndex: 1, actionId: "u1" }));
    expect(currentApproval(deck)).toBe("unapproved");
    expect(validateDeck(deck).ok).toBe(true);
  });
});