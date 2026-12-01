// Loom unit and example tests (task 9.10). Requirements 4.7, 8.x, 9.x, 14.x as amended (8.19: fresh validation first).
import { describe, expect, it } from "vitest";
import type { FabricCoordinate, PassIndex, ReadIndex, WarpIndex } from "../brand";
import { createCard } from "../card/card";
import type { CellSeed } from "../card/card";
import { requestApproval, revokeApproval } from "../deck/approval";
import { createDeck } from "../deck/deck";
import { LIMITS } from "../limits";
import { makeLoomConfig, validateLoomConfig } from "../loom/config";
import { SIMULATION_DISCLAIMER } from "../loom/disclaimer";
import { decodeCard, fabricCellAt, fabricCoordinate, fabricToCells, passResult } from "../loom/interpreter";
import * as simulationModule from "../loom/simulation";
import { create, pause, reset, resume, runToEnd, seek, step } from "../loom/simulation";
import { GARIN_PROFILE } from "../profile/garinProfile";
import { hookWarpIndices, warpCount } from "../profile/hookMapping";
import { validateProfile } from "../profile/machineProfile";
import type { MachineProfile } from "../profile/machineProfile";
import type { ReportedError } from "../result";
import type { Card, Deck, LoomConfiguration, WeftColourLayer } from "../types";
import { must, TINY, tinyDeck } from "./exampleSupport";
import { maxPassesFor } from "./generators/loom";

const asPass = (n: number) => n as PassIndex;
const asHook = (n: number) => n as ReadIndex;
const POLICY = { ambiguousAs: "down", note: "treated as down" } as const;
const REQUIRED_DISCLAIMER = "Educational Jacquard-inspired simulation. Not compatible with, and does not drive, physical looms.";

function cfgFor(profile: MachineProfile, threadsPerHook: number, hookMapping: "contiguous-visualization" | "repeat", mirror: "none" | "mirrored", colourLayer?: WeftColourLayer): LoomConfiguration {
  return must(makeLoomConfig({ threadsPerHook, hookMapping, mirror, ...(colourLayer === undefined ? {} : { colourLayer }) }, profile));
}

/** Approved TINY deck (2 readable positions) with the given observed rows, one card per row. */
function tinyApproved(rows: readonly (readonly [0 | 1, 0 | 1])[]): Deck {
  const cards: Card[] = rows.map((row, i) => must(createCard(TINY, `c${i}`, row.map((value): CellSeed => ({ raw: { value } })))));
  return must(requestApproval(must(createDeck(TINY, cards, "init")), { actionId: "approve" }));
}

const ROWS: readonly (readonly [0 | 1, 0 | 1])[] = [[1, 0], [0, 1], [1, 1]];

/** Error with its report, or a failure of the test. */
function reported(r: { readonly ok: boolean; readonly error?: unknown }): ReportedError {
  if (r.ok) throw new Error("expected an error");
  return r.error as ReportedError;
}

describe("loom configuration (Req 8.3 to 8.6, 8.17, 14.2 to 14.4)", () => {
  it("defaults only threadsPerHook, from the profile", () => {
    const cfg = must(makeLoomConfig({ hookMapping: "repeat", mirror: "none" }, GARIN_PROFILE));
    expect(cfg).toStrictEqual({ schemaVersion: 1, profileId: GARIN_PROFILE.profileId, threadsPerHook: 16, hookMapping: "repeat", mirror: "none" });
  });

  it("has no default for hook mapping or mirror, and checks in the fixed order", () => {
    const code = (input: Parameters<typeof makeLoomConfig>[0]) => {
      const r = makeLoomConfig(input, GARIN_PROFILE);
      return r.ok ? "ok" : r.error.code;
    };
    expect(code({})).toBe("HOOK_MAPPING_NOT_CONFIGURED");
    expect(code({ hookMapping: "repeat" })).toBe("MIRROR_NOT_CONFIGURED");
    expect(code({ mirror: "none" })).toBe("HOOK_MAPPING_NOT_CONFIGURED");
    expect(code({ threadsPerHook: 0 })).toBe("INVALID_THREADS_PER_HOOK");
    expect(code({ threadsPerHook: 65, hookMapping: "repeat", mirror: "none" })).toBe("INVALID_THREADS_PER_HOOK");
    expect(code({ threadsPerHook: 1.5 })).toBe("INVALID_THREADS_PER_HOOK");
    expect(code({ hookMapping: "spiral" as never, mirror: "sideways" as never })).toBe("UNSUPPORTED_HOOK_MAPPING");
    expect(code({ hookMapping: "repeat", mirror: "sideways" as never })).toBe("UNSUPPORTED_MIRROR");
    expect(code({ threadsPerHook: 1, hookMapping: "contiguous-visualization", mirror: "mirrored" })).toBe("ok");
    expect(code({ threadsPerHook: 64, hookMapping: "contiguous-visualization", mirror: "mirrored" })).toBe("ok");
  });

  it("rejects a mapping or mirror the profile does not permit", () => {
    const narrow: MachineProfile = { ...TINY, hookMappings: [{ ...TINY.hookMappings[0]!, kind: "repeat" }], mirrorOptions: ["none"] };
    expect(reported(makeLoomConfig({ hookMapping: "contiguous-visualization", mirror: "none" }, narrow)).code).toBe("UNSUPPORTED_HOOK_MAPPING");
    expect(reported(makeLoomConfig({ hookMapping: "repeat", mirror: "mirrored" }, narrow)).code).toBe("UNSUPPORTED_MIRROR");
  });

  it("validateLoomConfig checks the shape and profileId first, never defaults, and keeps a colour layer", () => {
    const good = cfgFor(GARIN_PROFILE, 4, "repeat", "mirrored");
    expect(must(validateLoomConfig(good, GARIN_PROFILE))).toStrictEqual(good);
    const code = (cfg: unknown) => {
      const r = validateLoomConfig(cfg, GARIN_PROFILE);
      return r.ok ? "ok" : r.error.code;
    };
    expect(code(null)).toBe("INVALID_FORMAT");
    expect(code([])).toBe("INVALID_FORMAT");
    expect(code({ ...good, profileId: "other" })).toBe("INVALID_FORMAT");
    expect(code({ ...good, schemaVersion: 2 })).toBe("INVALID_FORMAT");
    // The shape error wins over every later check.
    expect(code({ ...good, profileId: "other", threadsPerHook: 0 })).toBe("INVALID_FORMAT");
    const { threadsPerHook: _t, ...noThreads } = good;
    expect(code(noThreads)).toBe("INVALID_THREADS_PER_HOOK");
    const { hookMapping: _h, ...noMapping } = good;
    expect(code(noMapping)).toBe("HOOK_MAPPING_NOT_CONFIGURED");
    const { mirror: _m, ...noMirror } = good;
    expect(code(noMirror)).toBe("MIRROR_NOT_CONFIGURED");
    expect(code({ ...good, hookMapping: "spiral" })).toBe("UNSUPPORTED_HOOK_MAPPING");
    expect(code({ ...good, mirror: "sideways" })).toBe("UNSUPPORTED_MIRROR");
  });
});

describe("decodeCard and the interpreter row (Req 8.1, 8.2, 8.9, 14.6, 14.7, 8.7)", () => {
  it("decodes bits in read order and names an unresolved cell", () => {
    expect(must(decodeCard(tinyApproved(ROWS), 0))).toStrictEqual([1, 0]);
    const unresolved = tinyDeck();
    const r = decodeCard(unresolved, 0);
    expect(r.ok ? "ok" : r.error.code).toBe("UNRESOLVED_CELL");
    if (!r.ok) {
      expect(r.error.message).toContain("c0");
      expect(r.error.message).toContain("readIndex 0");
    }
  });

  it("returns CARD_INDEX_OUT_OF_RANGE first for a bad card index", () => {
    const deck = tinyApproved(ROWS);
    for (const bad of [-1, 3, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const r = decodeCard(deck, bad);
      expect(r.ok ? "ok" : r.error.code).toBe("CARD_INDEX_OUT_OF_RANGE");
    }
    // The index check precedes the unresolved check.
    const r = decodeCard(tinyDeck(), 5);
    expect(r.ok ? "ok" : r.error.code).toBe("CARD_INDEX_OUT_OF_RANGE");
  });

  it("maps hook 1 of TINY under both mappings and both mirror options (threads-per-hook 2)", () => {
    const deck = tinyApproved([[0, 1]]);
    const rowOf = (mapping: "contiguous-visualization" | "repeat", mirror: "none" | "mirrored") =>
      must(passResult(deck, cfgFor(TINY, 2, mapping, mirror), asPass(0)));
    expect(rowOf("contiguous-visualization", "none").liftedWarpIndices).toStrictEqual([2, 3]);
    expect(rowOf("repeat", "none").liftedWarpIndices).toStrictEqual([1, 3]);
    expect(rowOf("contiguous-visualization", "mirrored").liftedWarpIndices).toStrictEqual([0, 1]);
    expect(rowOf("repeat", "mirrored").liftedWarpIndices).toStrictEqual([0, 2]);
    const row = rowOf("repeat", "none");
    expect(row.liftedHooks).toStrictEqual([1]);
    expect(row.passIndex).toBe(0);
  });

  it("leaves the Deck unchanged when mirror is applied (Req 8.7)", () => {
    const deck = tinyApproved(ROWS);
    const before = structuredClone(deck);
    must(runToEnd(deck, cfgFor(TINY, 3, "repeat", "mirrored")));
    expect(deck).toStrictEqual(before);
  });

  it("fabricCellAt and fabricToCells agree with the rows, and an unrendered row is weft", () => {
    const state = must(runToEnd(tinyApproved(ROWS), cfgFor(TINY, 2, "contiguous-visualization", "none")));
    const cells = fabricToCells(state.fabric);
    expect(cells).toHaveLength(3);
    expect(cells[0]).toStrictEqual(["warp", "warp", "weft", "weft"]);
    expect(cells[1]).toStrictEqual(["weft", "weft", "warp", "warp"]);
    expect(cells[2]).toStrictEqual(["warp", "warp", "warp", "warp"]);
    cells.forEach((row, p) =>
      row.forEach((cell, w) => expect(fabricCellAt(state.fabric, { warpIndex: w as WarpIndex, passIndex: asPass(p) })).toBe(cell)),
    );
    const early = must(create(tinyApproved(ROWS), cfgFor(TINY, 2, "repeat", "none")));
    expect(fabricCellAt(early.fabric, { warpIndex: 0 as WarpIndex, passIndex: asPass(0) })).toBe("weft");
    expect(fabricToCells(early.fabric)).toStrictEqual([]);
  });
});

describe("fabricCoordinate agrees with hookWarpIndices (completes Property 4; Req 4.7)", () => {
  const profiles: [string, MachineProfile][] = [["TINY", TINY], ["Garín", GARIN_PROFILE]];
  for (const [name, profile] of profiles) {
    for (const mapping of ["contiguous-visualization", "repeat"] as const) {
      for (const mirror of ["none", "mirrored"] as const) {
        it(`${name}, ${mapping}, ${mirror}: every thread of every hook is a member of the hook's indices, and all are distinct`, () => {
          const cfg = cfgFor(profile, 3, mapping, mirror);
          const total = must(warpCount(profile, cfg));
          const seen = new Set<number>();
          for (let hook = 0; hook < profile.readableCount; hook += 1) {
            const indices = must(hookWarpIndices(profile, cfg, asHook(hook)));
            for (let k = 0; k < 3; k += 1) {
              const c = must(fabricCoordinate(asHook(hook), k, asPass(7), cfg, profile));
              expect(c.passIndex).toBe(7);
              expect(indices).toContain(c.warpIndex);
              const pre = mapping === "contiguous-visualization" ? hook * 3 + k : hook + k * profile.readableCount;
              expect(c.warpIndex).toBe(mirror === "mirrored" ? total - 1 - pre : pre);
              seen.add(c.warpIndex);
            }
          }
          expect(seen.size).toBe(total);
        });
      }
    }
  }

  it("checks hook mapping first, then threadOffset, then passIndex", () => {
    const cfg = cfgFor(TINY, 2, "repeat", "none");
    const code = (r: { readonly ok: boolean; readonly error?: { readonly code: string } }) => (r.ok ? "ok" : (r.error as { code: string }).code);
    expect(code(fabricCoordinate(asHook(2), 0, asPass(0), cfg, TINY))).toBe("READ_INDEX_OUT_OF_RANGE");
    expect(code(fabricCoordinate(asHook(2), 5, asPass(-1), cfg, TINY))).toBe("READ_INDEX_OUT_OF_RANGE");
    expect(code(fabricCoordinate(asHook(0), 2, asPass(-1), cfg, TINY))).toBe("POSITION_OUT_OF_RANGE");
    expect(code(fabricCoordinate(asHook(0), -1, asPass(0), cfg, TINY))).toBe("POSITION_OUT_OF_RANGE");
    expect(code(fabricCoordinate(asHook(0), 0.5, asPass(0), cfg, TINY))).toBe("POSITION_OUT_OF_RANGE");
    expect(code(fabricCoordinate(asHook(0), 1, asPass(-1), cfg, TINY))).toBe("SEEK_OUT_OF_RANGE");
    expect(code(fabricCoordinate(asHook(0), 1, asPass(1.5), cfg, TINY))).toBe("SEEK_OUT_OF_RANGE");
    const { hookMapping: _h, ...noMapping } = cfg;
    expect(code(fabricCoordinate(asHook(0), 0, asPass(0), noMapping as unknown as LoomConfiguration, TINY))).toBe("HOOK_MAPPING_NOT_CONFIGURED");
  });
});

describe("fabric cap examples for the Garín profile (Req 8.11, 14.10, 14.11)", () => {
  /** Sparse approved Garín deck: card p lifts hook p mod 400 only. Cards are built once and shared. */
  const cardCache: Card[] = [];
  function garinDeck(passes: number): Deck {
    for (let p = cardCache.length; p < passes; p += 1) {
      const seeds: CellSeed[] = Array.from({ length: GARIN_PROFILE.readableCount }, (_, hook) => ({ raw: { value: hook === p % 400 ? 1 : 0 } }));
      cardCache.push(must(createCard(GARIN_PROFILE, `card-${p}`, seeds)));
    }
    return must(requestApproval(must(createDeck(GARIN_PROFILE, cardCache.slice(0, passes), "init")), { actionId: "approve" }));
  }

  const table: [number, number, number][] = [
    [16, 6400, 625],
    [10, 4000, 1000],
    [64, 25600, 156],
    [1, 400, 10000],
  ];
  for (const mapping of ["contiguous-visualization", "repeat"] as const) {
    it.each(table)(`${mapping}: threads-per-hook %i gives %i warp threads and at most %i passes`, (tph, warps, passes) => {
      const cfg = cfgFor(GARIN_PROFILE, tph, mapping, "none");
      expect(must(warpCount(GARIN_PROFILE, cfg))).toBe(warps);
      expect(maxPassesFor(warps)).toBe(passes);
      expect(passes * warps).toBeLessThanOrEqual(LIMITS.maxFabricCells);
      if (passes < LIMITS.maxCardsPerDeck) expect((passes + 1) * warps).toBeGreaterThan(LIMITS.maxFabricCells);
    });

    it(`${mapping}: threads-per-hook 16 accepts 625 passes and rejects 626 naming warp count, pass count and cap`, () => {
      const cfg = cfgFor(GARIN_PROFILE, 16, mapping, "none");
      const ok625 = must(runToEnd(garinDeck(625), cfg));
      expect(ok625.fabric.rows).toHaveLength(625);
      expect(ok625.fabric.warpCount).toBe(6400);
      const e = reported(runToEnd(garinDeck(626), cfg));
      expect(e.code).toBe("FABRIC_TOO_LARGE");
      expect(e.message).toContain("6,400");
      expect(e.message).toContain("626");
      expect(e.message).toContain("4,000,000");
      expect(e.report.violations[0]?.code).toBe("FABRIC_TOO_LARGE");
    }, 120_000);

    it(`${mapping}: threads-per-hook 64 accepts 156 passes and rejects 157`, () => {
      const cfg = cfgFor(GARIN_PROFILE, 64, mapping, "none");
      expect(must(runToEnd(garinDeck(156), cfg)).fabric.rows).toHaveLength(156);
      expect(reported(runToEnd(garinDeck(157), cfg)).message).toContain("25,600");
    }, 120_000);
  }
});

describe("fresh validation comes first (Req 8.19, 12.14)", () => {
  /** An approved Deck that is not valid: built by a cast, as an import or a hand edit would. */
  function approvedButInvalid(): Deck {
    const deck = tinyApproved(ROWS);
    return { ...deck, lastEntrySequence: deck.lastEntrySequence + 3 };
  }
  const cfg = cfgFor(TINY, 2, "repeat", "none");

  it("create, runToEnd and passResult return INVALID_DECK with the report and no fabric", () => {
    const deck = approvedButInvalid();
    const results = [create(deck, cfg), runToEnd(deck, cfg), passResult(deck, cfg, asPass(0))];
    for (const r of results) {
      const e = reported(r);
      expect(e.code).toBe("INVALID_DECK");
      expect(e.report.totalViolations).toBeGreaterThan(0);
      expect(e.report.violations[0]?.code).toBe("INVALID_EDIT_HISTORY");
    }
  });

  it("an approval record forged over an unresolved cell never produces fabric", () => {
    const unapproved = tinyDeck();
    const forged: Deck = {
      ...unapproved,
      approvals: [...unapproved.approvals, { actionId: "forged", sequence: unapproved.approvals.length + 1, state: "approved", cause: "approve" }],
    };
    for (const r of [create(forged, cfg), runToEnd(forged, cfg), passResult(forged, cfg, asPass(0))]) {
      const e = reported(r);
      expect(e.code).toBe("INVALID_DECK");
      expect(e.report.violations.map((v) => v.code)).toContain("UNRESOLVED_CELL");
    }
  });

  it("an out-of-type value cast into an approved Deck is refused", () => {
    const deck = structuredClone(tinyApproved(ROWS)) as unknown as { cards: { cells: { initial: { effectiveValue: number } }[] }[] };
    deck.cards[0]!.cells[0]!.initial.effectiveValue = 2;
    expect(reported(create(deck as unknown as Deck, cfg)).code).toBe("INVALID_DECK");
  });

  it("INVALID_DECK precedes configuration errors, DECK_NOT_APPROVED, fabric size and colour errors", () => {
    const invalid = approvedButInvalid();
    const badCfg = { ...cfg, threadsPerHook: 0 } as LoomConfiguration;
    expect(reported(create(invalid, badCfg)).code).toBe("INVALID_DECK");
    expect(reported(create(invalid, { ...cfg, profileId: "other" })).code).toBe("INVALID_DECK");
    const notApprovedInvalid: Deck = { ...tinyApproved(ROWS), lastEntrySequence: 99, approvals: [{ actionId: "init", sequence: 1, state: "unapproved", cause: "init" }] };
    expect(reported(create(notApprovedInvalid, cfg)).code).toBe("INVALID_DECK");
  });

  it("every error of create, runToEnd and passResult carries a report", () => {
    const deck = tinyApproved(ROWS);
    const unapproved = must(revokeApproval(deck, { actionId: "revoke" }));
    const errors = [
      create(deck, { ...cfg, threadsPerHook: 99 }),
      create(unapproved, cfg),
      runToEnd(unapproved, cfg),
      passResult(deck, cfg, asPass(3)),
      passResult(deck, cfg, asPass(0.5)),
    ];
    for (const r of errors) {
      const e = reported(r);
      expect(e.report.totalViolations).toBe(1);
      expect(e.report.violations[0]?.code).toBe(e.code);
    }
  });
});

describe("precondition order examples (Req 8.18)", () => {
  const cfg = cfgFor(TINY, 2, "repeat", "none");
  const approved = tinyApproved(ROWS);
  const unapproved = must(revokeApproval(approved, { actionId: "revoke" }));
  const code = (deck: Deck, config: unknown) => reported(create(deck, config as LoomConfiguration)).code;

  it("configuration, then approval", () => {
    expect(code(unapproved, { ...cfg, threadsPerHook: 65 })).toBe("INVALID_THREADS_PER_HOOK");
    expect(code(unapproved, cfg)).toBe("DECK_NOT_APPROVED");
    expect(code(unapproved, { ...cfg, hookMapping: undefined })).toBe("HOOK_MAPPING_NOT_CONFIGURED");
    expect(code(unapproved, { ...cfg, mirror: undefined })).toBe("MIRROR_NOT_CONFIGURED");
    expect(code(unapproved, { ...cfg, profileId: "x" })).toBe("INVALID_FORMAT");
  });

  it("an unapproved Deck with an unresolved cell reports DECK_NOT_APPROVED, and UNRESOLVED_CELL stays with decodeCard", () => {
    expect(code(tinyDeck(), cfg)).toBe("DECK_NOT_APPROVED");
    expect(reported(decodeCard(tinyDeck(), 0)).code).toBe("UNRESOLVED_CELL");
  });

  it("the colour layer is checked last", () => {
    const badLayer = { schemaVersion: 1, label: "wrong" };
    expect(code(approved, { ...cfg, colourLayer: badLayer })).toBe("INVALID_COLOUR_LAYER");
    expect(code(unapproved, { ...cfg, colourLayer: badLayer })).toBe("DECK_NOT_APPROVED");
    expect(code(approved, { ...cfg, threadsPerHook: 0, colourLayer: badLayer })).toBe("INVALID_THREADS_PER_HOOK");
  });
});

describe("colour layer (Req 8.12 to 8.14)", () => {
  const layer = (over: Partial<Record<keyof WeftColourLayer, unknown>>): WeftColourLayer =>
    ({
      schemaVersion: 1,
      label: "user-supplied colour layer (not stored on punched cards)",
      passColours: [],
      warpColours: [],
      defaultWeftColour: "#111111",
      defaultWarpColour: "#eeeeee",
      ...over,
    }) as WeftColourLayer;
  const deck = tinyApproved(ROWS);
  const run = (l: WeftColourLayer) => create(deck, cfgFor(TINY, 2, "repeat", "none", l));

  it("renders no colours without a layer", () => {
    const s = must(create(deck, cfgFor(TINY, 2, "repeat", "none")));
    expect("colours" in s.fabric).toBe(false);
  });

  it("resolves explicit entries, then defaults, and nothing else", () => {
    const s = must(run(layer({ passColours: [{ passIndex: 1, colour: "red" }], warpColours: [{ warpIndex: 3, colour: "blue" }] })));
    expect(s.fabric.colours).toStrictEqual({
      label: "user-supplied colour layer",
      warpColourByIndex: ["#eeeeee", "#eeeeee", "#eeeeee", "blue"],
      weftColourByPass: ["#111111", "red", "#111111"],
    });
  });

  it("accepts a layer without defaults when every thread and pass has an entry", () => {
    const l = layer({
      defaultWeftColour: undefined,
      defaultWarpColour: undefined,
      passColours: [0, 1, 2].map((passIndex) => ({ passIndex, colour: `p${passIndex}` })),
      warpColours: [0, 1, 2, 3].map((warpIndex) => ({ warpIndex, colour: `w${warpIndex}` })),
    });
    expect(must(run(l)).fabric.colours?.weftColourByPass).toStrictEqual(["p0", "p1", "p2"]);
  });

  it("returns COLOUR_LAYER_OUT_OF_RANGE for a position outside the fabric, and INVALID_COLOUR_LAYER for a missing colour", () => {
    expect(reported(run(layer({ passColours: [{ passIndex: 3, colour: "x" }] }))).code).toBe("COLOUR_LAYER_OUT_OF_RANGE");
    expect(reported(run(layer({ warpColours: [{ warpIndex: 4, colour: "x" }] }))).code).toBe("COLOUR_LAYER_OUT_OF_RANGE");
    expect(reported(run(layer({ defaultWeftColour: undefined }))).code).toBe("INVALID_COLOUR_LAYER");
    expect(reported(run(layer({ defaultWarpColour: undefined, warpColours: [{ warpIndex: 0, colour: "x" }] }))).code).toBe("INVALID_COLOUR_LAYER");
    expect(reported(run(layer({ label: "other" }))).code).toBe("INVALID_COLOUR_LAYER");
  });
});

describe("simulation transitions (Req 9)", () => {
  const deck = tinyApproved(ROWS);
  const cfg = cfgFor(TINY, 2, "contiguous-visualization", "none");

  it("create starts ready at pass 0 with no rows, and carries the disclaimer", () => {
    const s = must(create(deck, cfg));
    expect(s.status).toBe("ready");
    expect(s.passIndex).toBe(0);
    expect(s.fabric.rows).toStrictEqual([]);
    expect(s.fabric.warpCount).toBe(4);
    expect(s.fabric.passCount).toBe(3);
    expect(s.disclaimer).toBe(REQUIRED_DISCLAIMER);
    expect(s.fabric.disclaimer).toBe(REQUIRED_DISCLAIMER);
    expect(SIMULATION_DISCLAIMER).toBe(REQUIRED_DISCLAIMER);
    expect(s.schemaVersion).toBe(1);
  });

  it("snapshots the deck and configuration at create", () => {
    const own = structuredClone(deck);
    const ownCfg = structuredClone(cfg);
    const s = must(create(own, ownCfg));
    const before = structuredClone(s);
    (own.cards[0]!.cells[0]!.raw as { value?: number }).value = 0;
    (own.cards as Card[]).length = 0;
    (ownCfg as { threadsPerHook: number }).threadsPerHook = 9;
    expect(s).toStrictEqual(before);
    expect(must(step(s)).fabric.rows[0]?.liftedHooks).toStrictEqual([0]);
  });

  it("steps one pass at a time, becomes running, then complete, then ALREADY_COMPLETE without changing the state", () => {
    let s = must(create(deck, cfg));
    s = must(step(s));
    expect([s.passIndex, s.status, s.fabric.rows.length]).toStrictEqual([1, "running", 1]);
    s = must(step(s));
    expect([s.passIndex, s.status]).toStrictEqual([2, "running"]);
    s = must(step(s));
    expect([s.passIndex, s.status, s.fabric.rows.length]).toStrictEqual([3, "complete", 3]);
    const before = structuredClone(s);
    expect(reported(step(s)).code).toBe("ALREADY_COMPLETE");
    expect(s).toStrictEqual(before);
    expect(s).toStrictEqual(must(runToEnd(deck, cfg)));
  });

  it("pause then resume: ready at pass 0, running afterwards, other statuses unchanged", () => {
    const ready = must(create(deck, cfg));
    const paused = pause(ready);
    expect(paused.status).toBe("paused");
    const stepErr = step(paused);
    expect(stepErr.ok ? "ok" : stepErr.error.code).toBe("PAUSED");
    expect(resume(paused).status).toBe("ready");
    const running = must(step(ready));
    expect(resume(pause(running)).status).toBe("running");
    expect(resume(ready)).toBe(ready);
    expect(pause(paused)).toBe(paused);
    const done = must(runToEnd(deck, cfg));
    expect(pause(done)).toBe(done);
    expect(resume(done)).toBe(done);
    // PAUSED leaves the state unchanged.
    const before = structuredClone(paused);
    step(paused);
    expect(paused).toStrictEqual(before);
  });

  it("seek equals reset plus that many steps, and rejects out-of-range and non-integer targets", () => {
    const s = must(runToEnd(deck, cfg));
    for (let n = 0; n <= 3; n += 1) {
      let expected = reset(s);
      for (let i = 0; i < n; i += 1) expected = must(step(expected));
      expect(must(seek(s, n))).toStrictEqual(expected);
    }
    expect(must(seek(s, 3)).status).toBe("complete");
    expect(must(seek(s, 0)).status).toBe("ready");
    for (const bad of [-1, 4, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "2" as unknown as number]) {
      const r = seek(s, bad);
      expect(r.ok ? "ok" : r.error.code).toBe("SEEK_OUT_OF_RANGE");
    }
  });

  it("reset returns to pass 0 with no rows and keeps the colours", () => {
    const layered = cfgFor(TINY, 2, "repeat", "none", {
      schemaVersion: 1,
      label: "user-supplied colour layer (not stored on punched cards)",
      passColours: [],
      warpColours: [],
      defaultWeftColour: "#000000",
      defaultWarpColour: "#ffffff",
    });
    const s = reset(must(runToEnd(deck, layered)));
    expect([s.passIndex, s.status, s.fabric.rows.length]).toStrictEqual([0, "ready", 0]);
    expect(s.fabric.colours?.weftColourByPass).toHaveLength(3);
  });

  it("structuredClone of every state is deeply equal, and the module defines no replay", () => {
    let s = must(create(deck, cfg));
    expect(structuredClone(s)).toStrictEqual(s);
    while (s.status !== "complete") {
      s = must(step(s));
      expect(structuredClone(s)).toStrictEqual(s);
    }
    expect("replay" in simulationModule).toBe(false);
  });

  it("passResult reports SEEK_OUT_OF_RANGE for a pass outside [0, passCount - 1] after the preconditions", () => {
    for (const bad of [-1, 3, 0.5, Number.NaN]) {
      expect(reported(passResult(deck, cfg, asPass(bad))).code).toBe("SEEK_OUT_OF_RANGE");
    }
    // A precondition failure wins over a bad pass index.
    expect(reported(passResult(must(revokeApproval(deck, { actionId: "r" })), cfg, asPass(99))).code).toBe("DECK_NOT_APPROVED");
    expect(must(passResult(deck, cfg, asPass(1))).liftedHooks).toStrictEqual([1]);
  });
});

describe("a second profile weaves with no code change (5 x 3, 1 reserved)", () => {
  const profile: MachineProfile = {
    ...GARIN_PROFILE,
    profileId: "five-by-three",
    displayName: "Five by three",
    gridRows: 5,
    gridColumns: 3,
    readableCount: 14,
    reservedPositions: [{ gridRow: 0, gridColumn: 0, role: "alignment" }],
  };

  it("validates, creates a deck, and runs to the end", () => {
    expect(validateProfile(profile).ok).toBe(true);
    const cards = [0, 1].map((p) =>
      must(createCard(profile, `c${p}`, Array.from({ length: 14 }, (_, hook): CellSeed => ({ raw: { value: (hook % 2 === p ? 1 : 0) as 0 | 1 } })))),
    );
    const deck = must(requestApproval(must(createDeck(profile, cards, "init")), { actionId: "approve" }));
    const state = must(runToEnd(deck, cfgFor(profile, 2, "repeat", "mirrored")));
    expect(state.fabric.warpCount).toBe(28);
    expect(state.fabric.rows).toHaveLength(2);
    expect(state.fabric.rows[0]?.liftedHooks).toHaveLength(7);
    expect(state.fabric.rows[0]?.liftedWarpIndices).toHaveLength(14);
  });
});
// Review Group B (2026-12-01-group-b-loom.md) NB-1: the configuration snapshot covers nested fields.
describe("configuration snapshot at create (Req 9.1)", () => {
  // Precondition: an approved TINY deck of three cards and a valid configuration with a colour layer.
  it("a later change to the caller's colour layer does not reach the state", () => {
    const deck = tinyApproved(ROWS);
    const own = cfgFor(TINY, 2, "repeat", "none", {
      schemaVersion: 1,
      label: "user-supplied colour layer (not stored on punched cards)",
      passColours: [],
      warpColours: [],
      defaultWeftColour: "#000000",
      defaultWarpColour: "#ffffff",
    });
    const s = must(create(deck, own));
    const before = structuredClone(s);
    const layer = own.colourLayer as unknown as { defaultWeftColour: string; passColours: { passIndex: number; colour: string }[] };
    layer.defaultWeftColour = "#999999";
    layer.passColours.push({ passIndex: 0, colour: "#123456" });
    expect(s).toStrictEqual(before);
    expect(must(step(s)).fabric.colours).toStrictEqual(must(step(must(create(deck, before.config)))).fabric.colours);
  });
});
