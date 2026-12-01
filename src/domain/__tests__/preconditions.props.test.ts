// Property 16: Preconditions are checked in a fixed order.
// Validates: Requirements 8.4, 8.6, 8.8, 8.9, 8.11, 8.14, 8.17, 8.18, 8.19, 14.2, 14.3, 14.4, 14.11
//
// Order under test (Req 8.19 then 8.18): fresh validateDeck (INVALID_DECK), loom configuration, DECK_NOT_APPROVED,
// UNRESOLVED_CELL, FABRIC_TOO_LARGE, colour layer. UNRESOLVED_CELL cannot be the first failure of create, runToEnd or
// passResult: an approved Deck with an unresolved cell fails validateDeck, so it surfaces as INVALID_DECK whose
// report names UNRESOLVED_CELL, and an unapproved Deck stops at DECK_NOT_APPROVED. The code itself is reachable
// through decodeCard, covered in loom.test.ts.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { PassIndex } from "../brand";
import { effectiveView } from "../card/card";
import { currentApproval } from "../deck/approval";
import { LIMITS } from "../limits";
import { makeLoomConfig } from "../loom/config";
import { passResult } from "../loom/interpreter";
import { create, runToEnd } from "../loom/simulation";
import { GARIN_PROFILE } from "../profile/garinProfile";
import { warpCount } from "../profile/hookMapping";
import type { ErrorCode, ReportedError } from "../result";
import type { Deck, LoomConfiguration } from "../types";
import { arbColourLayer } from "./generators/deck";
import {
  approve,
  arbBadColourLayer,
  arbBadConfig,
  arbBadConfigCombo,
  arbConfig,
  arbFabricShape,
  arbFabricSize,
  arbUnapprovedDeckOf,
  fabricCells,
  maxPassesFor,
  uniformApprovedDeck,
} from "./generators/loom";
import { SEED_P16 } from "./seeds";

type DeckVariant = "approved" | "unapproved" | "approved-but-invalid" | "forged-approval";

const FORGED = { actionId: "forged-approval", state: "approved", cause: "approve" } as const;

function unresolvedCount(deck: Deck): number {
  return deck.cards.reduce((n, card) => n + card.cells.filter((cell) => effectiveView(cell).effectiveValue === undefined).length, 0);
}

/** The Deck of each variant, and whether validateDeck must refuse it (decided here, not by calling the validator). */
function variantOf(base: Deck, variant: DeckVariant): { deck: Deck; invalid: boolean; approved: boolean } {
  switch (variant) {
    case "approved":
      return { deck: approve(base), invalid: false, approved: true };
    case "unapproved":
      return { deck: base, invalid: false, approved: false };
    case "approved-but-invalid": {
      const approved = approve(base);
      return { deck: { ...approved, lastEntrySequence: approved.lastEntrySequence + 1 }, invalid: true, approved: true };
    }
    case "forged-approval": {
      // An approval record added by hand. It is only a problem when the Deck still holds an unresolved cell.
      const forged = { ...base, approvals: [...base.approvals, { ...FORGED, sequence: base.approvals.length + 1 }] };
      return { deck: forged, invalid: unresolvedCount(base) > 0, approved: true };
    }
  }
}

interface Scenario {
  readonly deck: Deck;
  readonly cfg: unknown;
  readonly expected: ErrorCode | "ok";
  readonly deckInvalid: boolean;
  readonly label: string;
}

/** Configuration part: no defect, a configuration defect (one or several), or a colour-layer defect. */
function arbConfigPart(deck: Deck, approvedDeckPassCount: number) {
  const profile = deck.profile;
  const passes = approvedDeckPassCount;
  return fc.oneof(
    arbConfig(profile).map((cfg) => ({ cfg: cfg as unknown, kind: "none" as const, code: "ok" as const })),
    arbConfig(profile).chain((cfg) =>
      arbColourLayer(passes, profile.readableCount * cfg.threadsPerHook).map((colourLayer) => ({
        cfg: { ...cfg, colourLayer } as unknown,
        kind: "none" as const,
        code: "ok" as const,
      })),
    ),
    arbConfig(profile).chain((cfg) =>
      arbBadColourLayer(passes, profile.readableCount * cfg.threadsPerHook).map((bad) => ({
        cfg: { ...cfg, colourLayer: bad.layer } as unknown,
        kind: "layer" as const,
        code: bad.code as ErrorCode,
      })),
    ),
    arbBadConfig(profile).map((bad) => ({ cfg: bad.cfg, kind: "config" as const, code: bad.code })),
    arbBadConfigCombo(profile).map((bad) => ({ cfg: bad.cfg, kind: "config" as const, code: bad.code })),
  );
}

const arbScenario: fc.Arbitrary<Scenario> = arbUnapprovedDeckOf(1, 4).chain((base) =>
  fc
    .constantFrom<DeckVariant>("approved", "unapproved", "approved-but-invalid", "forged-approval")
    .chain((variant) => {
      const { deck, invalid, approved } = variantOf(base, variant);
      return arbConfigPart(deck, deck.cards.length).map((part): Scenario => {
        const expected: ErrorCode | "ok" = invalid
          ? "INVALID_DECK"
          : part.kind === "config"
            ? part.code
            : !approved
              ? "DECK_NOT_APPROVED"
              : part.kind === "layer"
                ? part.code
                : "ok";
        return { deck, cfg: part.cfg, expected, deckInvalid: invalid, label: `${variant} / ${part.kind}` };
      });
    }),
);

const codeOf = (r: { readonly ok: boolean; readonly error?: { readonly code: string } }): string => (r.ok ? "ok" : (r.error?.code ?? "?"));

describe("Property 16: preconditions are checked in a fixed order", () => {
  // Precondition: an unapproved Deck of 1 to 4 cards on a profile of up to 6 x 6 positions (cell (card-0, 0) has no
  // raw value, so the Deck is usually unresolved), in one of four states: approved, unapproved, approved but invalid
  // (a cast), or an approval record forged by hand; a configuration with no defect, a defect at one or several check
  // levels (shape, threads-per-hook, hook mapping, mirror; absent or not permitted), or a valid configuration with a
  // bad or good colour layer. The expected first error is decided by this test's own order table.
  // Seed SEED_P16, 200 runs.
  it("returns the error of the first failing check from create, runToEnd and passResult, and produces nothing", () => {
    fc.assert(
      fc.property(arbScenario, (s) => {
        const cfg = s.cfg as LoomConfiguration;
        const results = [create(s.deck, cfg), runToEnd(s.deck, cfg), passResult(s.deck, cfg, 0 as PassIndex)];
        for (const r of results) {
          expect(codeOf(r), s.label).toBe(s.expected);
          if (!r.ok) {
            const e = r.error as ReportedError;
            expect(e.report.totalViolations).toBeGreaterThan(0);
            expect(e.report.violations.length).toBeGreaterThan(0);
            if (s.deckInvalid) expect(e.code).toBe("INVALID_DECK");
          }
        }
        if (s.deckInvalid && s.expected === "INVALID_DECK" && currentApproval(s.deck) === "approved" && unresolvedCount(s.deck) > 0) {
          const e = (results[0] as { ok: false; error: ReportedError }).error;
          expect(e.report.violations.map((v) => v.code)).toContain("UNRESOLVED_CELL");
        }
      }),
      { seed: SEED_P16, numRuns: 200 },
    );
  });

  // Precondition: a uniform-profile Deck of 10 to 50 rows and 10 to 40 columns, threads-per-hook 32 to 64, and a
  // pass count of the largest count the cap allows or one more, so the case sits on the boundary; the Deck is
  // approved, unapproved or approved but invalid. At most about 125,000 Deck cells are allocated, never the fabric.
  // Seed SEED_P16, 25 runs.
  it("rejects a fabric over 4,000,000 cells with warp count, pass count and cap, and accepts one at the cap", () => {
    fc.assert(
      fc.property(
        arbFabricShape,
        fc.constantFrom("approved", "unapproved", "approved-but-invalid"),
        fc.constantFrom("contiguous-visualization", "repeat"),
        fc.constantFrom("none", "mirrored"),
        (shape, variant, mapping, mirror) => {
          const approvedDeck = uniformApprovedDeck(shape.rows, shape.columns, shape.passCount);
          const deck: Deck =
            variant === "approved"
              ? approvedDeck
              : variant === "unapproved"
                ? { ...approvedDeck, approvals: [...approvedDeck.approvals, { actionId: "revoke", sequence: approvedDeck.approvals.length + 1, state: "unapproved", cause: "revoke" }] }
                : { ...approvedDeck, lastEntrySequence: approvedDeck.lastEntrySequence + 1 };
          const cfgResult = makeLoomConfig({ threadsPerHook: shape.threadsPerHook, hookMapping: mapping, mirror }, deck.profile);
          expect(cfgResult.ok).toBe(true);
          if (!cfgResult.ok) return;
          expect(fabricCells(shape.warpCount, shape.passCount) > LIMITS.maxFabricCells).toBe(shape.overCap);
          const r = create(deck, cfgResult.value);
          if (variant === "approved-but-invalid") return void expect(codeOf(r)).toBe("INVALID_DECK");
          if (variant === "unapproved") return void expect(codeOf(r)).toBe("DECK_NOT_APPROVED");
          if (!shape.overCap) return void expect(codeOf(r)).toBe("ok");
          expect(codeOf(r)).toBe("FABRIC_TOO_LARGE");
          const message = (r as { ok: false; error: ReportedError }).error.message;
          const withCommas = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
          expect(message).toContain(withCommas(shape.warpCount));
          expect(message).toContain(withCommas(shape.passCount));
          expect(message).toContain("4,000,000");
        },
      ),
      { seed: SEED_P16, numRuns: 25 },
    );
  }, 120_000);

  // Precondition: any readable count 1 to 2,048, threads-per-hook 1 to 64 and pass count 1 to 10,000, with half the
  // cases within 1 of the cap boundary. Pure arithmetic: no Deck and no fabric is allocated. Seed SEED_P16, 300 runs.
  it("the fabric-size generator agrees with warpCount and the cap, by arithmetic alone", () => {
    fc.assert(
      fc.property(arbFabricSize, (size) => {
        const profile = { ...GARIN_PROFILE, readableCount: size.readableCount };
        const cfg = { threadsPerHook: size.threadsPerHook, hookMapping: "repeat", mirror: "none" } as const;
        const warps = warpCount(profile, cfg);
        expect(warps.ok && warps.value).toBe(size.warpCount);
        expect(size.cells).toBe(size.warpCount * size.passCount);
        expect(size.overCap).toBe(size.cells > LIMITS.maxFabricCells);
        // The boundary pass count is the last one the cap allows.
        const limit = maxPassesFor(size.warpCount);
        expect(fabricCells(size.warpCount, limit) <= LIMITS.maxFabricCells).toBe(true);
        expect(fabricCells(size.warpCount, limit + 1) > LIMITS.maxFabricCells).toBe(true);
      }),
      { seed: SEED_P16, numRuns: 300 },
    );
  });
});
