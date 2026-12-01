// Property 28: Session replay with withdraw-inference.
// Validates: Requirements 15.3, 15.21, 15.22, 13.24
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createCard } from "../card/card";
import { withdrawInference } from "../card/edit";
import { currentApproval } from "../deck/approval";
import { appendAction } from "../session/record";
import { stateDigest } from "../session/digest";
import { replaySession } from "../session/replay";
import type { SessionAction, SessionLog, WithdrawInferencePayload } from "../session/sessionLog";
import type { ErrorCode } from "../result";
import { arbRecordedSession, must, recordPlan, stateJson } from "./generators/session";
import { SEED_P28 } from "./seeds";

const DIGEST_PLACEHOLDER = "0000000000000000";

/** A log with one more action that is written by hand, so an invalid action can be appended. */
function withRawAction(log: SessionLog, actionId: string, payload: unknown): SessionLog {
  const action = {
    sequence: log.actionCount + 1,
    actionId,
    kind: "withdraw-inference",
    payload,
    stateDigest: DIGEST_PLACEHOLDER,
  } as SessionAction;
  return { ...log, actionCount: log.actionCount + 1, actions: [...log.actions, action] };
}

describe("Property 28: replay with withdraw-inference", { timeout: 180_000 }, () => {
  // Precondition: a valid unapproved initial Deck of 1 to 4 cards, up to 30 accepted actions of the 16 kinds, and at
  // least one withdraw-inference (an inserted card, an inference on it and its withdrawal are added when the draw
  // had none). Seed SEED_P28, 100 runs.
  it("replays twice to identical states, digests match, and each withdrawal equals a direct withdrawInference", () => {
    let withdrawals = 0;
    let withdrawnWhileApproved = 0;
    fc.assert(
      fc.property(arbRecordedSession({ maxActions: 27, guaranteeWithdrawal: true }), ({ recording, states }) => {
        const log = recording.log;
        const first = must(replaySession(log));
        const second = must(replaySession(log));
        expect(first.map(stateJson)).toEqual(second.map(stateJson));
        first.forEach((state, i) => {
          if (i > 0) expect(stateDigest(state)).toBe(log.actions[i - 1]?.stateDigest);
        });
        let seen = 0;
        log.actions.forEach((action, i) => {
          if (action.kind !== "withdraw-inference") return;
          seen += 1;
          const payload = action.payload as WithdrawInferencePayload;
          const before = first[i]?.deck;
          const after = first[i + 1]?.deck;
          if (before === undefined || after === undefined) throw new Error("missing state");
          const direct = must(
            withdrawInference(before, { cardId: payload.cardId, readIndex: payload.readIndex, actionId: action.actionId }),
          );
          expect(after).toEqual(direct);
          expect(stateJson({ deck: after })).toBe(stateJson({ deck: direct }));
          const history = after.cards.find((c) => c.cardId === payload.cardId)?.cells[payload.readIndex]?.history ?? [];
          const last = history[history.length - 1];
          expect(last?.kind).toBe("withdrawal");
          expect(last?.actionId).toBe(action.actionId);
          if (currentApproval(before) === "approved") {
            withdrawnWhileApproved += 1;
            const record = after.approvals[after.approvals.length - 1];
            expect(record).toMatchObject({ state: "unapproved", cause: "withdrawal", actionId: action.actionId });
            expect(after.approvals).toHaveLength(before.approvals.length + 1);
          } else {
            expect(after.approvals).toEqual(before.approvals);
          }
          expect(states[i + 1]?.deck).toEqual(after);
        });
        expect(seen).toBeGreaterThan(0);
        withdrawals += seen;
      }),
      { seed: SEED_P28, numRuns: 100 },
    );
    expect(withdrawals).toBeGreaterThanOrEqual(100);
    // The approved-deck branch (a withdrawal-cause approval record) is reached by the generator.
    expect(withdrawnWhileApproved).toBeGreaterThan(0);
  });

  // Precondition: a recorded session as above (up to 12 actions) followed by a forced valid insert of card "v-card"
  // (every cell without a value), then one invalid withdraw-inference written by hand: unknown card; read index
  // outside 0 to readableCount - 1, negative or fractional; an action id already used in the Deck ("init"); a cell
  // whose latest Live_Entry is a user edit; a cell with no inference; a cell whose inference was already withdrawn.
  it("an invalid withdraw-inference returns SESSION_ACTION_FAILED with the action path, the underlying code and no states", () => {
    const variants = ["unknown card", "index past end", "index negative", "index fractional", "reused id", "user edit", "no inference", "already withdrawn"] as const;
    fc.assert(
      fc.property(arbRecordedSession({ maxActions: 12 }), fc.constantFrom(...variants), ({ plan, recording }, variant) => {
        const readable = plan.deck.profile.readableCount;
        const fresh = createCard(
          plan.deck.profile,
          "v-card",
          Array.from({ length: readable }, () => ({ raw: {} })),
        );
        let session = recording;
        const push = (input: Parameters<typeof appendAction>[1]) => {
          session = must(appendAction(session, input));
        };
        push({ actionId: "v-insert", kind: "insert-card", payload: { card: must(fresh), at: 0 } });
        if (currentApproval(session.state.deck) === "approved") push({ actionId: "v-revoke", kind: "revoke-approval", payload: {} });
        const cell = { cardId: "v-card", readIndex: 0 };
        let payload: unknown = cell;
        let actionId = "v-bad";
        let expected: ErrorCode;
        switch (variant) {
          case "unknown card":
            payload = { cardId: "no-such-card", readIndex: 0 };
            expected = "UNKNOWN_CARD";
            break;
          case "index past end":
            payload = { ...cell, readIndex: readable };
            expected = "READ_INDEX_OUT_OF_RANGE";
            break;
          case "index negative":
            payload = { ...cell, readIndex: -1 };
            expected = "READ_INDEX_OUT_OF_RANGE";
            break;
          case "index fractional":
            payload = { ...cell, readIndex: 0.5 };
            expected = "READ_INDEX_OUT_OF_RANGE";
            break;
          case "reused id":
            actionId = plan.deck.approvals[0]?.actionId ?? "init";
            expected = "DUPLICATE_ACTION_ID";
            break;
          case "user edit":
            push({ actionId: "v-edit", kind: "user-edit", payload: { ...cell, value: 1, editNote: "checked by hand" } });
            expected = "INVALID_EDIT";
            break;
          case "no inference":
            expected = "NOTHING_TO_WITHDRAW";
            break;
          case "already withdrawn":
            push({
              actionId: "v-infer",
              kind: "set-inferred",
              payload: { ...cell, provenance: "repeat-inferred", value: 1, confidence: 0.25, evidence: { text: "repeat", refs: [] } },
            });
            push({ actionId: "v-withdraw", kind: "withdraw-inference", payload: cell });
            expected = "NOTHING_TO_WITHDRAW";
            break;
        }
        const good = session.log;
        const bad = withRawAction(good, actionId, payload);
        const before = structuredClone(bad);
        const result = replaySession(bad);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error.code).toBe("SESSION_ACTION_FAILED");
        expect(result.error.path).toBe(`actions[${good.actionCount}]`);
        expect(result.error.report.violations[0]?.code).toBe(expected);
        expect(result.error.message).toContain(expected);
        expect("value" in result).toBe(false);
        expect(bad).toEqual(before);
        // The same log without the invalid action still replays.
        expect(replaySession(good).ok).toBe(true);
      }),
      { seed: SEED_P28, numRuns: 100 },
    );
  });

  // recordPlan is the helper the other tests rely on: it must record every planned input.
  it("recordPlan records every planned input", () => {
    fc.assert(
      fc.property(arbRecordedSession({ maxActions: 10 }), ({ plan }) => {
        expect(recordPlan(plan).recording.log.actionCount).toBe(plan.inputs.length);
      }),
      { seed: SEED_P28, numRuns: 20 },
    );
  });
});
