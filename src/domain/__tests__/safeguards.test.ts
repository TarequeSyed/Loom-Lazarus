// Example tests for the review 1.2.0 resolutions (task 6.20) and the OBSERVED_CELL_PROTECTED cases.
// Requirements 5.10, 5.36 to 5.38, 5.43, 5.44, 6.16, 6.17, 13.27, 13.31.
import { describe, expect, it } from "vitest";
import { createCard } from "../card/card";
import type { InferenceInput } from "../card/edit";
import { setInferred, undoEdit, userEdit } from "../card/edit";
import { currentApproval, requestApproval } from "../deck/approval";
import { createDeck, insertCard, removeCard } from "../deck/deck";
import { validateDeck } from "../deck/validate";
import type { Card, Deck } from "../types";
import { TINY, codeOf, empty, must, observed, tinyDeck, viewOf } from "./exampleSupport";
import { deepFreeze } from "./helpers";

const POLICY = (note: string) => ({ ambiguousAs: "down" as const, note });

/** A Card that `createCard` would refuse: observed without a raw value and an out-of-range confidence. */
function handBuiltInvalidCard(cardId: string): Card {
  const good = must(createCard(TINY, cardId, observed(2)));
  const broken = structuredClone(good) as unknown as { cells: { raw: Record<string, unknown>; initial: Record<string, unknown> }[] };
  const cell = broken.cells[0];
  if (cell === undefined) throw new Error("missing cell");
  delete cell.raw["value"];
  cell.initial["restorationConfidence"] = 7;
  return broken as unknown as Card;
}

describe("policy note (Req 5.43)", () => {
  it.each([["", "EDIT_NOTE_REQUIRED"], ["   ", "EDIT_NOTE_REQUIRED"], ["x".repeat(1001), "EVIDENCE_TOO_LONG"]])(
    "a policy note %j is refused with %s and the deck is unchanged",
    (note, code) => {
      const deck = deepFreeze(tinyDeck());
      const before = structuredClone(deck);
      expect(codeOf(requestApproval(deck, { actionId: "a1", policy: POLICY(note) }))).toBe(code);
      expect(deck).toEqual(before);
    },
  );

  it("a 1,000-character note is accepted and the approved deck validates", () => {
    const approved = must(requestApproval(tinyDeck(), { actionId: "a1", policy: POLICY("x".repeat(1000)) }));
    expect(currentApproval(approved)).toBe("approved");
    expect(validateDeck(approved).ok).toBe(true);
  });

  it("DUPLICATE_ACTION_ID precedes the note checks", () => {
    expect(codeOf(requestApproval(tinyDeck(), { actionId: "init", policy: POLICY("") }))).toBe("DUPLICATE_ACTION_ID");
  });
});

describe("hand-built cells cannot enter or be approved (Req 5.44, 6.17)", () => {
  it("createDeck refuses an invalid hand-built card with INVALID_DECK and a report", () => {
    const result = createDeck(TINY, [handBuiltInvalidCard("bad")], "init");
    expect(codeOf(result)).toBe("INVALID_DECK");
    if (result.ok) return;
    const codes = result.error.report.violations.map((v) => v.code);
    expect(codes).toContain("PROBABILITY_OUT_OF_RANGE");
    expect(codes).toContain("OBSERVED_WITHOUT_OBSERVATION");
  });

  it("insertCard refuses an invalid hand-built card with INVALID_DECK and leaves the deck unchanged", () => {
    const deck = deepFreeze(tinyDeck());
    const before = structuredClone(deck);
    expect(codeOf(insertCard(deck, handBuiltInvalidCard("bad"), 1, "ins"))).toBe("INVALID_DECK");
    expect(deck).toEqual(before);
  });

  it("requestApproval refuses a deck made invalid by a cast with INVALID_DECK", () => {
    const deck = tinyDeck();
    const broken = structuredClone(deck) as unknown as { cards: { cells: { initial: Record<string, unknown> }[] }[] };
    const initial = broken.cards[0]?.cells[1]?.initial;
    if (initial === undefined) throw new Error("missing cell");
    initial["restorationConfidence"] = 2;
    const result = requestApproval(broken as unknown as Deck, { actionId: "a1", policy: POLICY("treated as down") });
    expect(codeOf(result)).toBe("INVALID_DECK");
  });
});

describe("removeCard (Req 6.16)", () => {
  it("refuses a card with history with INVALID_EDIT_HISTORY and leaves the deck unchanged", () => {
    const cards = [must(createCard(TINY, "a", observed(2))), must(createCard(TINY, "b", observed(2)))];
    let deck = must(createDeck(TINY, cards, "init"));
    deck = deepFreeze(must(userEdit(deck, { cardId: "a", readIndex: 0, value: 0, editNote: "checked", actionId: "e1" })));
    const before = structuredClone(deck);
    expect(codeOf(removeCard(deck, "a", "rm"))).toBe("INVALID_EDIT_HISTORY");
    expect(deck).toEqual(before);
    const removed = must(removeCard(deck, "b", "rm"));
    expect(validateDeck(removed).ok).toBe(true);
  });

  it("checks UNKNOWN_CARD before INVALID_EDIT_HISTORY", () => {
    expect(codeOf(removeCard(tinyDeck(), "nope", "rm"))).toBe("UNKNOWN_CARD");
  });
});

describe("observed cells are protected from inference (Req 5.36 to 5.38, 13.27)", () => {
  const base = () => must(createDeck(TINY, [must(createCard(TINY, "c0", observed(2)))], "init"));
  const input = (provenance: string, actionId = "i1"): InferenceInput => {
    const common = { cardId: "c0", readIndex: 0, actionId, provenance, confidence: 0.6, evidence: { text: "rows repeat", refs: [] } };
    return provenance === "ambiguous" ? common : { ...common, value: 0 };
  };

  it.each(["repeat-inferred", "symmetry-inferred", "ambiguous"])("refuses %s on an observed cell", (provenance) => {
    const deck = deepFreeze(base());
    const before = structuredClone(deck);
    expect(codeOf(setInferred(deck, input(provenance)))).toBe("OBSERVED_CELL_PROTECTED");
    expect(deck).toEqual(before);
  });

  it("an observed cell whose user edit was undone is protected again", () => {
    let deck = must(userEdit(base(), { cardId: "c0", readIndex: 0, value: 0, editNote: "checked", actionId: "e1" }));
    deck = must(undoEdit(deck, { cardId: "c0", readIndex: 0, actionId: "u1" }));
    expect(viewOf(deck, 0).provenance).toBe("observed");
    expect(codeOf(setInferred(deck, input("repeat-inferred")))).toBe("OBSERVED_CELL_PROTECTED");
  });

  it("DUPLICATE_ACTION_ID precedes OBSERVED_CELL_PROTECTED", () => {
    expect(codeOf(setInferred(base(), input("repeat-inferred", "init")))).toBe("DUPLICATE_ACTION_ID");
  });

  it("an un-reversed user edit gives INVALID_EDIT, and a user edit still overrides an observed cell", () => {
    const edited = must(userEdit(base(), { cardId: "c0", readIndex: 0, value: 0, editNote: "checked", actionId: "e1" }));
    expect(viewOf(edited, 0).provenance).toBe("user-edited");
    expect(viewOf(edited, 0).effectiveValue).toBe(0);
    expect(codeOf(setInferred(edited, input("repeat-inferred")))).toBe("INVALID_EDIT");
  });

  it("a cell with no observation accepts an inference", () => {
    const deck = must(createDeck(TINY, [must(createCard(TINY, "c0", empty(2)))], "init"));
    expect(codeOf(setInferred(deck, input("repeat-inferred")))).toBe("ok");
  });
});

describe("undo after a re-approval (Req 5.41, review N-3 item 7)", () => {
  it("edit on an approved deck, approve again, then undo the edit: the deck ends unapproved and valid", () => {
    let deck = must(requestApproval(must(createDeck(TINY, [must(createCard(TINY, "c0", observed(2)))], "init")), { actionId: "a1" }));
    deck = must(userEdit(deck, { cardId: "c0", readIndex: 0, value: 0, editNote: "checked", actionId: "e1" }));
    deck = must(requestApproval(deck, { actionId: "a2" }));
    expect(currentApproval(deck)).toBe("approved");
    deck = must(undoEdit(deck, { cardId: "c0", readIndex: 0, actionId: "u1" }));
    expect(currentApproval(deck)).toBe("unapproved");
    expect(deck.approvals.map((r) => `${r.cause}:${r.state}`)).toStrictEqual([
      "init:unapproved",
      "approve:approved",
      "edit:unapproved",
      "approve:approved",
      "undo:unapproved",
    ]);
    expect(validateDeck(deck).ok).toBe(true);
  });
});

describe("regression R3-1: undo never restores approval over an invalid Deck (Req 5.45)", () => {
  it("an out-of-type edit on an approved deck, then its undo, leaves the deck unapproved", () => {
    let deck = must(requestApproval(must(createDeck(TINY, [must(createCard(TINY, "c0", observed(2)))], "init")), { actionId: "a1" }));
    // Reproduction from docs/reviews/2026-11-27-g1-domain-interface-1.2.0-r3.md: an untyped caller passes value 2.
    deck = must(userEdit(deck, { cardId: "c0", readIndex: 0, value: 2 as unknown as 0, editNote: "checked", actionId: "e1" }));
    expect(currentApproval(deck)).toBe("unapproved");
    const undone = must(undoEdit(deck, { cardId: "c0", readIndex: 0, actionId: "u1" }));
    expect(currentApproval(undone)).toBe("unapproved");
    expect(validateDeck(undone).ok).toBe(false);
  });
});