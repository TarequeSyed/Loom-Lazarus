// Property 10: Approval is an append-only audit trail.
// Validates: Requirements 5.2, 5.21, 5.22, 5.23, 5.24, 5.25, 5.42, 5.44, 13.30, 13.31
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { effectiveView } from "../card/card";
import { currentApproval, requestApproval } from "../deck/approval";
import { validateDeck } from "../deck/validate";
import type { ReportedError } from "../result";
import type { Deck } from "../types";
import { applyOp, arbDeck, arbOp } from "./generators/deck";
import type { Op } from "./generators/deck";
import { deepFreeze } from "./helpers";
import { SEED_P10 } from "./seeds";

/** Every effective value and provenance of the Deck, as one comparable string. */
function valuesOf(deck: Deck): string {
  return JSON.stringify(
    deck.cards.map((card) => [card.cardId, card.cells.map((cell) => {
      const view = effectiveView(cell);
      return [view.effectiveValue ?? null, view.provenance];
    })]),
  );
}

function unresolvedCount(deck: Deck): number {
  return deck.cards.reduce((n, card) => n + card.cells.filter((cell) => effectiveView(cell).effectiveValue === undefined).length, 0);
}

describe("Property 10: approval audit trail", () => {
  // Precondition: any valid generated Deck and 0 to 10 operations drawn from approval (with and without the
  // ambiguous-as-down policy), revoke, edit, undo, inference and withdrawal, each with a unique action id.
  it("only appends approval records, stays contiguous and unique, and an approved deck is always valid", () => {
    fc.assert(
      fc.property(arbDeck, fc.array(arbOp({ withApproval: true }), { maxLength: 10 }), (deck, ops: Op[]) => {
        let current = deck;
        let approvedValues: string | undefined = currentApproval(deck) === "approved" ? valuesOf(deck) : undefined;
        ops.forEach((op, n) => {
          deepFreeze(current);
          const result = applyOp(current, op, `p10-${n}`);
          if (!result.ok) {
            if (op.kind === "approve" && !op.policy && result.error.code === "UNRESOLVED_CELLS") {
              const report = (result.error as ReportedError).report;
              expect(report.totalViolations).toBe(unresolvedCount(current));
              expect(report.violations.length).toBe(Math.min(100, report.totalViolations));
            }
            return;
          }
          const next = result.value;
          expect(next.approvals.length).toBeGreaterThanOrEqual(current.approvals.length);
          expect(next.approvals.slice(0, current.approvals.length)).toStrictEqual(current.approvals);
          next.approvals.forEach((record, index) => expect(record.sequence).toBe(index + 1));
          expect(new Set(next.approvals.map((r) => r.actionId)).size).toBe(next.approvals.length);
          if (op.kind === "approve") {
            // Approval changes no confidence, evidence or raw observation of an already resolved cell.
            current.cards.forEach((card, c) =>
              card.cells.forEach((cell, r) => {
                const after = next.cards[c]?.cells[r];
                if (after === undefined) throw new Error("missing cell");
                expect(after.raw).toStrictEqual(cell.raw);
                const before = effectiveView(cell);
                const now = effectiveView(after);
                expect(Object.is(now.restorationConfidence, before.restorationConfidence)).toBe(true);
                expect(now.evidence).toStrictEqual(before.evidence);
                if (before.effectiveValue === undefined) {
                  expect(now.effectiveValue).toBe(0);
                  expect(now.provenance).toBe("ambiguous");
                  const last = after.history[after.history.length - 1];
                  expect(last?.kind === "inference" && last.policyNote).toBe("treated as down");
                } else {
                  expect(now.effectiveValue).toBe(before.effectiveValue);
                }
              }),
            );
          }
          if (currentApproval(next) === "approved") {
            const valid = validateDeck(next);
            if (!valid.ok) throw new Error(JSON.stringify(valid.error.report.violations.slice(0, 3)));
            const last = next.approvals[next.approvals.length - 1];
            if (last?.cause === "approve" && last.actionId === `p10-${n}`) approvedValues = valuesOf(next);
            // No value may change while a Deck stays approved (Req 5.42).
            expect(valuesOf(next), "approved deck holds an unreviewed value").toBe(approvedValues);
          }
          current = next;
        });
      }),
      { seed: SEED_P10, numRuns: 150 },
    );
  });

  // Precondition: any valid generated Deck that still has at least one cell without an effective value.
  it("requestApproval without a policy refuses an unresolved deck and leaves it unchanged", () => {
    fc.assert(
      fc.property(arbDeck.filter((d) => currentApproval(d) === "unapproved" && unresolvedCount(d) > 0), (deck) => {
        deepFreeze(deck);
        const before = structuredClone(deck);
        const result = requestApproval(deck, { actionId: "p10-approve" });
        expect(result.ok ? "ok" : result.error.code).toBe("UNRESOLVED_CELLS");
        expect(deck).toEqual(before);
      }),
      { seed: SEED_P10, numRuns: 100 },
    );
  });
});
