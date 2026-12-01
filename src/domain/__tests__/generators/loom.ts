// Loom generators (task 9.4, design "Generators").
// Randomness comes only from fast-check. Fabric sizes are computed by arithmetic: a generator never allocates
// 4,000,000 cells. A deck over the cap is built from the smallest number of cells that can exceed it
// (readableCount x passCount > 62,500 when threads-per-hook is 64), never from a 4,000,000-cell fabric.
import fc from "fast-check";
import type { PassIndex, WarpIndex } from "../../brand";
import { createCard } from "../../card/card";
import type { CellSeed } from "../../card/card";
import { requestApproval } from "../../deck/approval";
import { createDeck } from "../../deck/deck";
import { LIMITS } from "../../limits";
import { makeLoomConfig } from "../../loom/config";
import { GARIN_PROFILE } from "../../profile/garinProfile";
import type { MachineProfile } from "../../profile/machineProfile";
import type { ErrorCode } from "../../result";
import type { Card, Deck, LoomConfiguration } from "../../types";
import { applyOps, arbCellSeed, arbOp, arbSmallProfile } from "./deck";
import type { Op } from "./deck";

// ---------------------------------------------------------------------------
// Configurations
// ---------------------------------------------------------------------------

/**
 * A valid LoomConfiguration for the profile: threads-per-hook in [1, 8] by default (the fabric stays under the cap
 * for decks of up to 10,000 passes only when threads-per-hook is small), mapping and mirror drawn from the
 * profile's permitted lists. No colour layer.
 */
export function arbConfig(profile: MachineProfile, maxThreadsPerHook = 8): fc.Arbitrary<LoomConfiguration> {
  return fc
    .record({
      threadsPerHook: fc.integer({ min: 1, max: maxThreadsPerHook }),
      hookMapping: fc.constantFrom(...profile.hookMappings.map((m) => m.kind)),
      mirror: fc.constantFrom(...profile.mirrorOptions),
    })
    .map((input) => {
      const cfg = makeLoomConfig(input, profile);
      if (!cfg.ok) throw new Error(`generator: makeLoomConfig failed: ${cfg.error.code}`);
      return cfg.value;
    });
}

/** One defect of a configuration, tagged with the code the checks must return. `level` is the check order. */
export interface ConfigDefect {
  readonly name: string;
  readonly level: number;
  readonly code: ErrorCode;
  readonly apply: (cfg: Record<string, unknown>) => Record<string, unknown>;
}

const without = (cfg: Record<string, unknown>, key: string): Record<string, unknown> => {
  const copy = { ...cfg };
  delete copy[key];
  return copy;
};

/** Defects for a profile, grouped by check level: 0 shape, 1 threads, 2 mapping, 3 mirror. */
export function configDefectsFor(profile: MachineProfile): ConfigDefect[] {
  const set = (key: string, value: unknown) => (cfg: Record<string, unknown>) => ({ ...cfg, [key]: value });
  const defects: ConfigDefect[] = [
    { name: "profileId mismatch", level: 0, code: "INVALID_FORMAT", apply: set("profileId", "another-profile") },
    { name: "schemaVersion 2", level: 0, code: "INVALID_FORMAT", apply: set("schemaVersion", 2) },
    ...[0, 65, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "8"].map(
      (value): ConfigDefect => ({
        name: `threadsPerHook ${String(value)}`,
        level: 1,
        code: "INVALID_THREADS_PER_HOOK",
        apply: set("threadsPerHook", value),
      }),
    ),
    { name: "threadsPerHook absent", level: 1, code: "INVALID_THREADS_PER_HOOK", apply: (c) => without(c, "threadsPerHook") },
    { name: "hookMapping absent", level: 2, code: "HOOK_MAPPING_NOT_CONFIGURED", apply: (c) => without(c, "hookMapping") },
    { name: "hookMapping unknown", level: 2, code: "UNSUPPORTED_HOOK_MAPPING", apply: set("hookMapping", "spiral") },
    { name: "mirror absent", level: 3, code: "MIRROR_NOT_CONFIGURED", apply: (c) => without(c, "mirror") },
    { name: "mirror unknown", level: 3, code: "UNSUPPORTED_MIRROR", apply: set("mirror", "sideways") },
  ];
  // A real kind or option the profile does not permit.
  const kinds = ["contiguous-visualization", "repeat"] as const;
  for (const kind of kinds) {
    if (!profile.hookMappings.some((m) => m.kind === kind)) {
      defects.push({ name: `hookMapping ${kind} not permitted`, level: 2, code: "UNSUPPORTED_HOOK_MAPPING", apply: set("hookMapping", kind) });
    }
  }
  if (!profile.mirrorOptions.includes("mirrored")) {
    defects.push({ name: "mirror mirrored not permitted", level: 3, code: "UNSUPPORTED_MIRROR", apply: set("mirror", "mirrored") });
  }
  return defects;
}

export interface BadConfig {
  readonly defects: readonly string[];
  /** The error of the first failing check. */
  readonly code: ErrorCode;
  /** Not a typed LoomConfiguration: it arrives as if from JSON. */
  readonly cfg: unknown;
}

/** A valid configuration with exactly one removed or invalid field. */
export function arbBadConfig(profile: MachineProfile): fc.Arbitrary<BadConfig> {
  const defects = configDefectsFor(profile);
  return fc.tuple(arbConfig(profile), fc.constantFrom(...defects)).map(([cfg, defect]) => ({
    defects: [defect.name],
    code: defect.code,
    cfg: defect.apply({ ...cfg }),
  }));
}

/**
 * A valid configuration with one or more defects at distinct check levels. The expected code is the one of the
 * lowest level, because the checks run in a fixed order.
 */
export function arbBadConfigCombo(profile: MachineProfile): fc.Arbitrary<BadConfig> {
  const byLevel = [0, 1, 2, 3].map((level) => configDefectsFor(profile).filter((d) => d.level === level));
  return fc
    .tuple(
      arbConfig(profile),
      fc.tuple(...byLevel.map((group) => fc.option(fc.constantFrom(...group), { nil: undefined }))),
    )
    .filter(([, picks]) => picks.some((p) => p !== undefined))
    .map(([cfg, picks]) => {
      const chosen = picks.filter((p): p is ConfigDefect => p !== undefined);
      let out: Record<string, unknown> = { ...cfg };
      for (const defect of chosen) out = defect.apply(out);
      const first = chosen[0] as ConfigDefect;
      return { defects: chosen.map((d) => d.name), code: first.code, cfg: out };
    });
}

// ---------------------------------------------------------------------------
// Decks
// ---------------------------------------------------------------------------

/** Approval policy used to resolve every cell without a value (treated as down). */
const POLICY = { ambiguousAs: "down", note: "treated as down" } as const;

/** Approve with the ambiguous-as-down policy, so every unresolved cell becomes 0. */
export function approve(deck: Deck): Deck {
  const approved = requestApproval(deck, { actionId: "loom-approve", policy: POLICY });
  if (!approved.ok) throw new Error(`generator: approval failed: ${approved.error.code}`);
  return approved.value;
}

/** Unapproved Deck of `n` cards on a small profile; cell (card-0, 0) has no raw value, so the Deck is unresolved. */
export function arbUnapprovedDeckOf(minCards: number, maxCards: number): fc.Arbitrary<Deck> {
  return arbSmallProfile.chain((profile) =>
    fc
      .integer({ min: minCards, max: maxCards })
      .chain((n) =>
        fc.tuple(
          fc.array(fc.array(arbCellSeed, { minLength: profile.readableCount, maxLength: profile.readableCount }), { minLength: n, maxLength: n }),
          fc.array(arbOp(), { maxLength: 6 }),
        ),
      )
      .map(([rows, ops]: [CellSeed[][], Op[]]) => {
        const cards: Card[] = rows.map((seeds, index) => {
          const adjusted = index === 0 ? [{ raw: {} }, ...seeds.slice(1)] : seeds;
          const card = createCard(profile, `card-${index}`, adjusted);
          if (!card.ok) throw new Error(`generator: createCard failed: ${card.error.code}`);
          return card.value;
        });
        const deck = createDeck(profile, cards, "init");
        if (!deck.ok) throw new Error(`generator: createDeck failed: ${deck.error.code}`);
        return applyOps(deck.value, ops, "loom-gen");
      }),
  );
}

/** Approved Deck of minCards to maxCards cards (the shared `arbApprovedDeck` has only 1 to 3). */
export function arbApprovedDeckOf(minCards: number, maxCards: number): fc.Arbitrary<Deck> {
  return arbUnapprovedDeckOf(minCards, maxCards).map(approve);
}

/** An approved Deck and a valid configuration for its profile. */
export function arbApprovedRun(minCards: number, maxCards: number): fc.Arbitrary<{ deck: Deck; cfg: LoomConfiguration }> {
  return arbApprovedDeckOf(minCards, maxCards).chain((deck) => arbConfig(deck.profile).map((cfg) => ({ deck, cfg })));
}

/** A profile with `rows` x `columns` readable positions and no reserved ones (GarÃ­n fields otherwise). */
export function uniformProfile(rows: number, columns: number): MachineProfile {
  return {
    ...GARIN_PROFILE,
    profileId: `uniform-${rows}x${columns}`,
    displayName: `Uniform ${rows} x ${columns}`,
    gridRows: rows,
    gridColumns: columns,
    readableCount: rows * columns,
    reservedPositions: [],
  };
}

const uniformDecks = new Map<string, Deck>();

/**
 * Approved Deck of `passes` observed cards on a uniform profile. Pass `p` lifts the hooks whose index has the parity
 * of `p`, so rows differ. Memoized, because the same shapes recur across runs.
 */
export function uniformApprovedDeck(rows: number, columns: number, passes: number): Deck {
  const key = `${rows}x${columns}x${passes}`;
  const cached = uniformDecks.get(key);
  if (cached !== undefined) return cached;
  const profile = uniformProfile(rows, columns);
  const cards: Card[] = [];
  for (let p = 0; p < passes; p += 1) {
    const seeds: CellSeed[] = Array.from({ length: profile.readableCount }, (_, hook) => ({ raw: { value: ((hook + p) % 2) as 0 | 1 } }));
    const card = createCard(profile, `card-${p}`, seeds);
    if (!card.ok) throw new Error(`generator: createCard failed: ${card.error.code}`);
    cards.push(card.value);
  }
  const deck = createDeck(profile, cards, "init");
  if (!deck.ok) throw new Error(`generator: createDeck failed: ${deck.error.code}`);
  const approved = requestApproval(deck.value, { actionId: "loom-approve" });
  if (!approved.ok) throw new Error(`generator: approval failed: ${approved.error.code}`);
  uniformDecks.set(key, approved.value);
  return approved.value;
}

// ---------------------------------------------------------------------------
// Fabric size
// ---------------------------------------------------------------------------

/** Cells of a fabric: warp threads times passes. Plain arithmetic. */
export function fabricCells(warpCount: number, passCount: number): number {
  return warpCount * passCount;
}

/** The largest pass count the cap allows for a warp count. */
export function maxPassesFor(warpCount: number): number {
  return Math.floor(LIMITS.maxFabricCells / warpCount);
}

export interface FabricSize {
  readonly readableCount: number;
  readonly threadsPerHook: number;
  readonly warpCount: number;
  readonly passCount: number;
  readonly cells: number;
  readonly overCap: boolean;
}

/**
 * Fabric sizes by arithmetic only: readable count 1 to 2,048, threads-per-hook 1 to 64, and a pass count at or next
 * to the cap boundary (the largest allowed count minus 1, exactly it, plus 1, plus 2) or anywhere in 1 to 10,000.
 * Nothing is allocated.
 */
export const arbFabricSize: fc.Arbitrary<FabricSize> = fc
  .tuple(
    fc.integer({ min: 1, max: 2048 }),
    fc.integer({ min: 1, max: 64 }),
    fc.oneof(fc.integer({ min: -1, max: 2 }), fc.constant(undefined)),
    fc.integer({ min: 1, max: LIMITS.maxCardsPerDeck }),
  )
  .map(([readableCount, threadsPerHook, delta, anyPasses]) => {
    const warpCount = readableCount * threadsPerHook;
    const passCount =
      delta === undefined ? anyPasses : Math.min(LIMITS.maxCardsPerDeck, Math.max(1, maxPassesFor(warpCount) + delta));
    const cells = fabricCells(warpCount, passCount);
    return { readableCount, threadsPerHook, warpCount, passCount, cells, overCap: cells > LIMITS.maxFabricCells };
  });

export interface FabricShape {
  readonly rows: number;
  readonly columns: number;
  readonly threadsPerHook: number;
  readonly passCount: number;
  readonly warpCount: number;
  readonly overCap: boolean;
}

/**
 * Real-deck shapes on both sides of the cap: grid 10 to 50 rows and 10 to 40 columns, threads-per-hook 32 to 64, and
 * a pass count of the largest allowed count or one more. At most about 125,000 cells are allocated in the Deck, never
 * the fabric. The over-cap flag comes from arithmetic.
 */
export const arbFabricShape: fc.Arbitrary<FabricShape> = fc
  .tuple(fc.integer({ min: 10, max: 50 }), fc.integer({ min: 10, max: 40 }), fc.integer({ min: 32, max: 64 }), fc.boolean())
  .map(([rows, columns, threadsPerHook, over]) => {
    const warpCount = rows * columns * threadsPerHook;
    const passCount = maxPassesFor(warpCount) + (over ? 1 : 0);
    return { rows, columns, threadsPerHook, passCount, warpCount, overCap: fabricCells(warpCount, passCount) > LIMITS.maxFabricCells };
  });

// ---------------------------------------------------------------------------
// Colour layers
// ---------------------------------------------------------------------------

const LABEL = "user-supplied colour layer (not stored on punched cards)" as const;

export interface BadColourLayer {
  readonly name: string;
  readonly code: "COLOUR_LAYER_OUT_OF_RANGE" | "INVALID_COLOUR_LAYER";
  readonly layer: unknown;
}

/** Colour layers a fabric must reject, each tagged with its code. Sizes are the fabric's, so nothing is allocated. */
export function arbBadColourLayer(passCount: number, warpCount: number): fc.Arbitrary<BadColourLayer> {
  const base = {
    schemaVersion: 1 as const,
    label: LABEL,
    passColours: [] as { passIndex: PassIndex; colour: string }[],
    warpColours: [] as { warpIndex: WarpIndex; colour: string }[],
    defaultWeftColour: "#101010",
    defaultWarpColour: "#f0f0f0",
  };
  const list: BadColourLayer[] = [
    { name: "pass index at passCount", code: "COLOUR_LAYER_OUT_OF_RANGE", layer: { ...base, passColours: [{ passIndex: passCount, colour: "#123456" }] } },
    { name: "pass index negative", code: "COLOUR_LAYER_OUT_OF_RANGE", layer: { ...base, passColours: [{ passIndex: -1, colour: "#123456" }] } },
    { name: "warp index at warpCount", code: "COLOUR_LAYER_OUT_OF_RANGE", layer: { ...base, warpColours: [{ warpIndex: warpCount, colour: "#123456" }] } },
    { name: "wrong label", code: "INVALID_COLOUR_LAYER", layer: { ...base, label: "stored on the card" } },
    { name: "schemaVersion 2", code: "INVALID_COLOUR_LAYER", layer: { ...base, schemaVersion: 2 } },
    { name: "passColours not an array", code: "INVALID_COLOUR_LAYER", layer: { ...base, passColours: "none" } },
    { name: "empty colour", code: "INVALID_COLOUR_LAYER", layer: { ...base, warpColours: [{ warpIndex: 0, colour: "" }] } },
    { name: "non-integer index", code: "INVALID_COLOUR_LAYER", layer: { ...base, passColours: [{ passIndex: 0.5, colour: "#123456" }] } },
    { name: "duplicate pass entry", code: "INVALID_COLOUR_LAYER", layer: { ...base, passColours: [{ passIndex: 0, colour: "#111111" }, { passIndex: 0, colour: "#222222" }] } },
    { name: "no weft default and no entries", code: "INVALID_COLOUR_LAYER", layer: { ...base, defaultWeftColour: undefined } },
    { name: "no warp default and no entries", code: "INVALID_COLOUR_LAYER", layer: { ...base, defaultWarpColour: undefined } },
    { name: "layer is a string", code: "INVALID_COLOUR_LAYER", layer: "red" },
  ];
  return fc.constantFrom(...list);
}
