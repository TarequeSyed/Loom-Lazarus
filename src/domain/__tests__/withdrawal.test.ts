// Withdrawal example tests (task 6.18). Requirements 5.26, 5.28 to 5.33, 6.11, 6.12, 13.23, 17.8.
import { describe, expect, it } from "vitest";
import { setInferred, undoEdit, userEdit, withdrawInference } from "../card/edit";
import { requestApproval } from "../deck/approval";
import { validateDeck } from "../deck/validate";
import { codeOf, inferCell0, must, tinyDeck, viewOf } from "./exampleSupport";

const w = (actionId: string, readIndex = 0, cardId = "c0") => ({ cardId, readIndex, actionId });

describe("withdrawInference examples", () => {
  it("a second withdrawal of the same single inference returns NOTHING_TO_WITHDRAW", () => {
    const once = must(withdrawInference(inferCell0(tinyDeck(), "i1"), w("w1")));
    expect(codeOf(withdrawInference(once, w("w2")))).toBe("NOTHING_TO_WITHDRAW");
  });

  it("refuses beneath an un-reversed user edit and succeeds after that edit is undone", () => {
    let deck = inferCell0(tinyDeck(), "i1");
    deck = must(userEdit(deck, { cardId: "c0", readIndex: 0, value: 0, editNote: "checked by hand", actionId: "e1" }));
    expect(codeOf(withdrawInference(deck, w("w1")))).toBe("INVALID_EDIT");
    deck = must(undoEdit(deck, { cardId: "c0", readIndex: 0, actionId: "u1" }));
    const after = must(withdrawInference(deck, w("w1")));
    expect(viewOf(after, 0).provenance).toBe("ambiguous");
    expect(viewOf(after, 0).effectiveValue).toBeUndefined();
  });

  it("checks UNKNOWN_CARD, READ_INDEX_OUT_OF_RANGE and DUPLICATE_ACTION_ID before INVALID_EDIT and NOTHING_TO_WITHDRAW", () => {
    let deck = inferCell0(tinyDeck(), "i1");
    deck = must(userEdit(deck, { cardId: "c0", readIndex: 0, value: 0, editNote: "checked by hand", actionId: "e1" }));
    expect(codeOf(withdrawInference(deck, w("init", 99, "nope")))).toBe("UNKNOWN_CARD");
    expect(codeOf(withdrawInference(deck, w("init", 99)))).toBe("READ_INDEX_OUT_OF_RANGE");
    expect(codeOf(withdrawInference(deck, w("init", 0)))).toBe("DUPLICATE_ACTION_ID");
    expect(codeOf(withdrawInference(deck, w("fresh", 0)))).toBe("INVALID_EDIT");
    expect(codeOf(withdrawInference(deck, w("fresh", 1)))).toBe("NOTHING_TO_WITHDRAW");
  });

  it("unapproves an approved deck with cause withdrawal and adds no record to an unapproved deck", () => {
    const inferred = inferCell0(tinyDeck(), "i1");
    const plain = must(withdrawInference(inferred, w("w1")));
    expect(plain.approvals).toStrictEqual(inferred.approvals);

    const approved = must(requestApproval(inferred, { actionId: "a1" }));
    const after = must(withdrawInference(approved, w("w1")));
    expect(after.approvals.length).toBe(approved.approvals.length + 1);
    expect(after.approvals[after.approvals.length - 1]).toStrictEqual({ actionId: "w1", sequence: approved.approvals.length + 1, state: "unapproved", cause: "withdrawal" });
  });

  it("restores a previous null as null and a previous 0 as 0, and leaves raw untouched", () => {
    const fromNull = must(withdrawInference(inferCell0(tinyDeck(), "i1"), w("w1")));
    expect(viewOf(fromNull, 0).restorationConfidence).toBeNull();

    let deck = must(setInferred(tinyDeck(), { cardId: "c0", readIndex: 0, actionId: "a0", provenance: "ambiguous", confidence: 0, evidence: { text: "conflicting rows", refs: [] } }));
    deck = inferCell0(deck, "i1", 0.9);
    const fromZero = must(withdrawInference(deck, w("w1")));
    expect(Object.is(viewOf(fromZero, 0).restorationConfidence, 0)).toBe(true);
    expect(fromZero.cards[0]?.cells[0]?.raw).toStrictEqual({});
  });

  it("undoEdit after a withdrawal returns NOTHING_TO_UNDO; a new inference after a withdrawal is accepted", () => {
    const after = must(withdrawInference(inferCell0(tinyDeck(), "i1"), w("w1")));
    expect(codeOf(undoEdit(after, { cardId: "c0", readIndex: 0, actionId: "u1" }))).toBe("NOTHING_TO_UNDO");
    expect(codeOf(setInferred(after, { cardId: "c0", readIndex: 0, actionId: "i2", provenance: "symmetry-inferred", value: 0, confidence: 0.4, evidence: { text: "mirror of column 3", refs: [] } }))).toBe("ok");
  });

  it("the validator reports a withdrawal whose restored lacks confidence as MISSING_REQUIRED_FIELD", () => {
    const after = must(withdrawInference(inferCell0(tinyDeck(), "i1"), w("w1")));
    const broken = structuredClone(after) as unknown as { cards: { cells: { history: Record<string, unknown>[] }[] }[] };
    const entry = broken.cards[0]?.cells[0]?.history[1] as Record<string, unknown>;
    const restored = { ...(entry["restored"] as Record<string, unknown>) };
    delete restored["confidence"];
    entry["restored"] = restored;
    const result = validateDeck(broken);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const missing = result.error.report.violations.find((v) => v.code === "MISSING_REQUIRED_FIELD");
    expect(missing?.path).toContain("restored.confidence");
  });
});