// Deck generators (task 6.7, design "Generators").
// Histories and approvals are built ONLY through the public operations, so every generated Deck is one the
// library itself can produce. Corruptions are applied afterwards to a structured clone and tagged with the code
// the validator must report.
import fc from "fast-check";
import { createCard, effectiveView } from "../../card/card";
import type { CellSeed } from "../../card/card";
import { setInferred, undoEdit, userEdit, withdrawInference } from "../../card/edit";
import type { InferenceInput } from "../../card/edit";
import { requestApproval, revokeApproval } from "../../deck/approval";
import { createDeck } from "../../deck/deck";
import { validateProfile } from "../../profile/machineProfile";
import type { MachineProfile } from "../../profile/machineProfile";
import type { PassIndex, WarpIndex } from "../../brand";
import type { ErrorCode, Result } from "../../result";
import type { Bit, Card, Deck, EditEntry, Evidence, WeftColourLayer } from "../../types";
import { arbProfile } from "./profile";

export const arbBit: fc.Arbitrary<Bit> = fc.constantFrom<Bit>(0, 1);

/** Raw observation only: a seed carries no confidence (Req 12.10). About 40% of cells have no raw value. */
export const arbCellSeed: fc.Arbitrary<CellSeed> = fc.record(
  {
    value: fc.option(arbBit, { nil: undefined, freq: 3 }),
    holeLikelihood: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined }),
  },
  { requiredKeys: [] },
).map((raw) => {
  const clean: { value?: Bit; holeLikelihood?: number } = {};
  if (raw.value !== undefined) clean.value = raw.value;
  if (raw.holeLikelihood !== undefined) clean.holeLikelihood = raw.holeLikelihood;
  return { raw: clean };
});

/** Numeric confidence for inference, with 0 and 1 over-represented. */
export const arbConfidence: fc.Arbitrary<number> = fc.oneof(
  { weight: 1, arbitrary: fc.constantFrom(0, 1) },
  { weight: 3, arbitrary: fc.double({ min: 0, max: 1, noNaN: true }) },
);

export const arbEvidence: fc.Arbitrary<Evidence> = fc
  .string({ minLength: 1, maxLength: 40 })
  .filter((text) => text.trim().length > 0)
  .map((text) => ({ text, refs: [] }));

/** Small profiles keep decks fast; up to 6 x 6 positions. */
export const arbSmallProfile: fc.Arbitrary<MachineProfile> = arbProfile({ maxDimension: 6 });

/** One generated operation. Indices are reduced modulo the deck's sizes when applied. */
export type Op =
  | { kind: "edit"; card: number; readIndex: number; value: Bit; note: string }
  | { kind: "undo"; card: number; readIndex: number }
  | { kind: "infer"; card: number; readIndex: number; provenance: string; value?: Bit; confidence: number; evidence: Evidence }
  | { kind: "withdraw"; card: number; readIndex: number }
  | { kind: "approve"; policy: boolean }
  | { kind: "revoke" };

const arbIndex = fc.nat({ max: 1_000 });

/** Inference input parts with occasional invalid values (provenance, confidence, value rules). */
const arbInferParts = fc.oneof(
  { weight: 6, arbitrary: fc.record({ provenance: fc.constantFrom("repeat-inferred", "symmetry-inferred"), value: arbBit, confidence: arbConfidence }) },
  { weight: 2, arbitrary: fc.record({ provenance: fc.constant("ambiguous"), confidence: arbConfidence }) },
  {
    weight: 1,
    arbitrary: fc.record({
      provenance: fc.constantFrom("observed", "user-edited", "bogus"),
      value: arbBit,
      confidence: fc.constantFrom(Number.NaN, 2, -1, 0.5),
    }),
  },
);

/**
 * Edit, undo, inference, withdrawal, approval and revoke operations.
 * `withWithdraw: false` excludes withdrawal (Property 8 uses edit, undo and inference only).
 */
export function arbOp(options: { withWithdraw?: boolean; withApproval?: boolean } = {}): fc.Arbitrary<Op> {
  const parts: { weight: number; arbitrary: fc.Arbitrary<Op> }[] = [
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant("edit" as const),
        card: arbIndex,
        readIndex: arbIndex,
        value: arbBit,
        note: fc.oneof({ weight: 9, arbitrary: fc.constant("checked by hand") }, { weight: 1, arbitrary: fc.constant("") }),
      }),
    },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant("undo" as const), card: arbIndex, readIndex: arbIndex }) },
    {
      weight: 4,
      arbitrary: fc
        .record({ card: arbIndex, readIndex: arbIndex, parts: arbInferParts, evidence: arbEvidence })
        .map(({ card, readIndex, parts: p, evidence }): Op => {
          const base = { kind: "infer" as const, card, readIndex, provenance: p.provenance, confidence: p.confidence, evidence };
          return "value" in p && p.value !== undefined ? { ...base, value: p.value } : base;
        }),
    },
  ];
  if (options.withWithdraw !== false) {
    parts.push({ weight: 2, arbitrary: fc.record({ kind: fc.constant("withdraw" as const), card: arbIndex, readIndex: arbIndex }) });
  }
  if (options.withApproval === true) {
    parts.push({ weight: 1, arbitrary: fc.record({ kind: fc.constant("approve" as const), policy: fc.boolean() }) });
    parts.push({ weight: 1, arbitrary: fc.constant({ kind: "revoke" as const }) });
  }
  return fc.oneof(...parts);
}

/** Apply one operation through the public API with a caller-supplied unique action id. */
export function applyOp(deck: Deck, op: Op, actionId: string): Result<Deck> {
  if (op.kind === "approve") {
    return requestApproval(deck, op.policy ? { actionId, policy: { ambiguousAs: "down", note: "treated as down" } } : { actionId });
  }
  if (op.kind === "revoke") return revokeApproval(deck, { actionId });
  const card = deck.cards[op.card % deck.cards.length] as Card;
  const readIndex = op.readIndex % deck.profile.readableCount;
  switch (op.kind) {
    case "edit":
      return userEdit(deck, { cardId: card.cardId, readIndex, value: op.value, editNote: op.note, actionId });
    case "undo":
      return undoEdit(deck, { cardId: card.cardId, readIndex, actionId });
    case "withdraw":
      return withdrawInference(deck, { cardId: card.cardId, readIndex, actionId });
    case "infer": {
      const input: InferenceInput = {
        cardId: card.cardId,
        readIndex,
        actionId,
        provenance: op.provenance,
        confidence: op.confidence,
        evidence: op.evidence,
      };
      return setInferred(deck, op.value === undefined ? input : { ...input, value: op.value });
    }
  }
}

/** Apply operations in order, skipping rejected ones. Action ids are `${prefix}-${n}` and never repeat. */
export function applyOps(deck: Deck, ops: readonly Op[], prefix = "op"): Deck {
  let current = deck;
  ops.forEach((op, n) => {
    const next = applyOp(current, op, `${prefix}-${n}`);
    if (next.ok) current = next.value;
  });
  return current;
}

/** A fresh Deck (no history) of 1 to 3 cards on a small profile. Cell (0, 0) has no raw value. */
export const arbFreshDeck: fc.Arbitrary<Deck> = arbSmallProfile.chain((profile) =>
  fc
    .array(fc.array(arbCellSeed, { minLength: profile.readableCount, maxLength: profile.readableCount }), {
      minLength: 1,
      maxLength: 3,
    })
    .map((cardsSeeds) => {
      const cards: Card[] = cardsSeeds.map((seeds, index) => {
        const adjusted = index === 0 ? [{ raw: {} }, ...seeds.slice(1)] : seeds;
        const card = createCard(profile, `card-${index}`, adjusted);
        if (!card.ok) throw new Error(`generator: createCard failed: ${card.error.code}`);
        return card.value;
      });
      const deck = createDeck(profile, cards, "init");
      if (!deck.ok) throw new Error(`generator: createDeck failed: ${deck.error.code}`);
      return deck.value;
    }),
);

/** A Deck with history built from 0 to 12 random operations (including approvals). */
export const arbDeck: fc.Arbitrary<Deck> = fc
  .tuple(arbFreshDeck, fc.array(arbOp({ withApproval: true }), { maxLength: 12 }))
  .map(([deck, ops]) => applyOps(deck, ops, "gen"));

/** An approved Deck: `arbDeck` followed by approval with the ambiguous-as-down policy. */
export const arbApprovedDeck: fc.Arbitrary<Deck> = arbDeck.map((deck) => {
  const approved = requestApproval(deck, { actionId: "final-approve", policy: { ambiguousAs: "down", note: "treated as down" } });
  if (!approved.ok) throw new Error(`generator: approval failed: ${approved.error.code}`);
  return approved.value;
});

/**
 * A Deck whose cell (card-0, 0) has an accepted inference that was then withdrawn, followed by 0 to 10 random
 * operations. Guarantees at least one `withdrawal` entry.
 */
export const arbDeckWithWithdrawal: fc.Arbitrary<Deck> = fc
  .tuple(arbFreshDeck, arbEvidence, arbConfidence, arbBit, fc.boolean(), fc.array(arbOp(), { maxLength: 10 }))
  .map(([fresh, evidence, confidence, value, editFirst, ops]) => {
    let deck = fresh;
    if (editFirst) {
      const edited = userEdit(deck, { cardId: "card-0", readIndex: 0, value: 1, editNote: "checked by hand", actionId: "forced-edit" });
      if (!edited.ok) throw new Error(`generator: forced edit failed: ${edited.error.code}`);
      const undone = undoEdit(edited.value, { cardId: "card-0", readIndex: 0, actionId: "forced-undo" });
      if (!undone.ok) throw new Error(`generator: forced undo failed: ${undone.error.code}`);
      deck = undone.value;
    }
    const inferred = setInferred(deck, {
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
    return applyOps(withdrawn.value, ops, "after");
  });

/** A valid inference input for some cell of the deck, or one with an invalid field. */
export function arbInferenceInput(deck: Deck): fc.Arbitrary<InferenceInput> {
  return fc
    .record({ card: arbIndex, readIndex: arbIndex, parts: arbInferParts, evidence: arbEvidence, id: fc.nat({ max: 99 }) })
    .map(({ card, readIndex, parts, evidence, id }) => {
      const target = deck.cards[card % deck.cards.length] as Card;
      const input: InferenceInput = {
        cardId: target.cardId,
        readIndex: readIndex % deck.profile.readableCount,
        actionId: `input-${id}`,
        provenance: parts.provenance,
        confidence: parts.confidence,
        evidence,
      };
      return "value" in parts && parts.value !== undefined ? { ...input, value: parts.value } : input;
    });
}

/** A valid colour layer for a fabric of `passCount` passes and `warpCount` warp threads (shared with later tasks). */
export function arbColourLayer(passCount: number, warpCount: number): fc.Arbitrary<WeftColourLayer> {
  const arbColour = fc
    .tuple(fc.nat({ max: 255 }), fc.nat({ max: 255 }), fc.nat({ max: 255 }))
    .map(([r, g, b]) => `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`);
  return fc.record({
    passColours: fc.uniqueArray(fc.nat({ max: Math.max(0, passCount - 1) }), { maxLength: Math.min(passCount, 8) }).chain((passes) =>
      fc.tuple(...passes.map((p) => arbColour.map((colour) => ({ passIndex: p as PassIndex, colour })))),
    ),
    warpColours: fc.uniqueArray(fc.nat({ max: Math.max(0, warpCount - 1) }), { maxLength: Math.min(warpCount, 8) }).chain((warps) =>
      fc.tuple(...warps.map((w) => arbColour.map((colour) => ({ warpIndex: w as WarpIndex, colour })))),
    ),
    defaultWeftColour: arbColour,
    defaultWarpColour: arbColour,
  }).map((layer) => ({
    schemaVersion: 1 as const,
    label: "user-supplied colour layer (not stored on punched cards)" as const,
    passColours: layer.passColours,
    warpColours: layer.warpColours,
    defaultWeftColour: layer.defaultWeftColour,
    defaultWarpColour: layer.defaultWarpColour,
  }));
}

// ---------------------------------------------------------------------------
// Corruptions
// ---------------------------------------------------------------------------

/** A mutable structural copy used only by corruptions. */
type Mutable = Record<string, unknown> & {
  schemaVersion: unknown;
  profile: Record<string, unknown>;
  cards: { cardId: unknown; schemaVersion: unknown; cells: { raw: Record<string, unknown>; initial: Record<string, unknown>; history: Record<string, unknown>[] }[] }[];
  approvals: Record<string, unknown>[];
  lastEntrySequence: number;
};

export interface Corruption {
  readonly name: string;
  readonly code: ErrorCode;
  readonly apply: (deck: Deck) => unknown;
}

function mutate(deck: Deck, change: (d: Mutable) => void): unknown {
  const copy = structuredClone(deck) as unknown as Mutable;
  change(copy);
  return copy;
}

function firstCell(d: Mutable) {
  const cell = d.cards[0]?.cells[0];
  if (cell === undefined) throw new Error("corruption: deck has no cell");
  return cell;
}

/** Profile-level corruptions report the profile validator's own code (Req 6.15). */
function profileCode(profile: unknown): ErrorCode {
  const result = validateProfile(profile);
  if (result.ok) throw new Error("corruption: profile still valid");
  return result.error.code;
}

/** The enumerated corruption list (design Property 6), filtered to those that apply to this deck. */
export function corruptionsFor(deck: Deck): Corruption[] {
  const list: Corruption[] = [
    { name: "cell count", code: "CELL_COUNT_MISMATCH", apply: (d) => mutate(d, (m) => void m.cards[0]?.cells.pop()) },
    { name: "hole likelihood 1.5", code: "PROBABILITY_OUT_OF_RANGE", apply: (d) => mutate(d, (m) => void (firstCell(m).raw["holeLikelihood"] = 1.5)) },
    ...[-0.0001, 1.0001, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY].map(
      (value): Corruption => ({
        name: `confidence ${String(value)}`,
        code: "PROBABILITY_OUT_OF_RANGE",
        apply: (d) => mutate(d, (m) => void (firstCell(m).initial["restorationConfidence"] = value)),
      }),
    ),
    { name: "confidence absent", code: "MISSING_REQUIRED_FIELD", apply: (d) => mutate(d, (m) => void delete firstCell(m).initial["restorationConfidence"]) },
    { name: "confidence undefined", code: "MISSING_REQUIRED_FIELD", apply: (d) => mutate(d, (m) => void (firstCell(m).initial["restorationConfidence"] = undefined)) },
    {
      name: "observed without raw value",
      code: "OBSERVED_WITHOUT_OBSERVATION",
      apply: (d) =>
        mutate(d, (m) => {
          const cell = firstCell(m);
          delete cell.raw["value"];
          cell.initial["provenance"] = "observed";
          cell.initial["effectiveValue"] = 1;
        }),
    },
    {
      name: "evidence over 1000",
      code: "EVIDENCE_TOO_LONG",
      apply: (d) => mutate(d, (m) => void (firstCell(m).initial["evidence"] = { text: "x".repeat(1001), refs: [] })),
    },
    { name: "schema version 2", code: "UNSUPPORTED_SCHEMA_VERSION", apply: (d) => mutate(d, (m) => void (m.schemaVersion = 2)) },
    { name: "empty approvals", code: "INVALID_APPROVAL_HISTORY", apply: (d) => mutate(d, (m) => void (m.approvals = [])) },
    {
      name: "approval sequence gap",
      code: "INVALID_APPROVAL_HISTORY",
      apply: (d) => mutate(d, (m) => void (m.approvals[0] = { ...m.approvals[0], sequence: 7 })),
    },
    {
      name: "duplicate approval action id",
      code: "DUPLICATE_ACTION_ID",
      apply: (d) =>
        mutate(d, (m) => {
          const first = m.approvals[0] as Record<string, unknown>;
          m.approvals.push({ actionId: first["actionId"], sequence: m.approvals.length + 1, state: "unapproved", cause: "revoke" });
        }),
    },
    { name: "tampered lastEntrySequence", code: "INVALID_EDIT_HISTORY", apply: (d) => mutate(d, (m) => void (m.lastEntrySequence += 1)) },
    {
      name: "duplicate reserved position",
      code: profileCode({
        ...structuredClone(deck.profile),
        reservedPositions: [{ gridRow: 0, gridColumn: 0, role: "alignment" }, { gridRow: 0, gridColumn: 0, role: "alignment" }],
      }),
      apply: (d) =>
        mutate(d, (m) => void (m.profile["reservedPositions"] = [{ gridRow: 0, gridColumn: 0, role: "alignment" }, { gridRow: 0, gridColumn: 0, role: "alignment" }])),
    },
    {
      name: "unknown hook mapping kind",
      code: "HOOK_MAPPING_INVALID",
      apply: (d) =>
        mutate(d, (m) => void (m.profile["hookMappings"] = [{ kind: "spiral", verification: { status: "unverified", basis: "unknown" } }])),
    },
  ];
  if (deck.cards.length >= 2) {
    list.push({
      name: "duplicate card id",
      code: "DUPLICATE_CARD_ID",
      apply: (d) => mutate(d, (m) => void ((m.cards[1] as { cardId: unknown }).cardId = m.cards[0]?.cardId)),
    });
  }
  const unresolved = deck.cards.some((card) => card.cells.some((cell) => effectiveView(cell).effectiveValue === undefined));
  if (unresolved) {
    list.push({
      name: "approved with unresolved cell",
      code: "UNRESOLVED_CELL",
      apply: (d) =>
        mutate(d, (m) => void m.approvals.push({ actionId: "forged-approve", sequence: m.approvals.length + 1, state: "approved", cause: "approve" })),
    });
  }
  const undos = deck.cards.flatMap((card, c) =>
    card.cells.flatMap((cell, r) => cell.history.flatMap((entry, i) => (entry.kind === "undo" ? [{ c, r, i }] : []))),
  );
  const firstUndo = undos[0];
  if (firstUndo !== undefined) {
    const undoChange = (change: (u: Record<string, unknown>) => void) => (d: Deck) =>
      mutate(d, (m) => change(m.cards[firstUndo.c]?.cells[firstUndo.r]?.history[firstUndo.i] as Record<string, unknown>));
    list.push({ name: "undo reverses a missing id", code: "INVALID_EDIT_HISTORY", apply: undoChange((u) => void (u["reverses"] = "no-such-edit")) });
    list.push({
      name: "undo restores a different value",
      code: "INVALID_EDIT_HISTORY",
      apply: undoChange((u) => void (u["restoredProvenance"] = u["restoredProvenance"] === "ambiguous" ? "observed" : "ambiguous")),
    });
  }
  const withHistory = deck.cards.flatMap((card, c) => card.cells.flatMap((cell, r) => (cell.history.length > 0 ? [{ c, r }] : [])));
  const firstWithHistory = withHistory[0];
  if (firstWithHistory !== undefined) {
    list.push({
      name: "inconsistent entry sequence",
      code: "INVALID_EDIT_HISTORY",
      apply: (d) =>
        mutate(d, (m) => {
          const history = m.cards[firstWithHistory.c]?.cells[firstWithHistory.r]?.history as Record<string, unknown>[];
          (history[0] as Record<string, unknown>)["sequence"] = 999_999;
        }),
    });
  }
  return list;
}

/** One corruption applicable to the deck. */
export function arbCorruption(deck: Deck): fc.Arbitrary<Corruption> {
  return fc.constantFrom(...corruptionsFor(deck));
}

/** Withdrawal-entry corruptions (design Property 29), filtered to those that apply. */
export function withdrawalCorruptionsFor(deck: Deck): Corruption[] {
  const all: { c: number; r: number; i: number; entry: EditEntry }[] = [];
  deck.cards.forEach((card, c) => card.cells.forEach((cell, r) => cell.history.forEach((entry, i) => all.push({ c, r, i, entry }))));
  const target = all.find((x) => x.entry.kind === "withdrawal");
  if (target === undefined) return [];
  const edit = (change: (w: Record<string, unknown>, m: Mutable) => void) => (d: Deck) =>
    mutate(d, (m) => {
      const w = m.cards[target.c]?.cells[target.r]?.history[target.i] as Record<string, unknown>;
      change(w, m);
    });
  const list: Corruption[] = [
    { name: "reverses missing id", code: "INVALID_EDIT_HISTORY", apply: edit((w) => void (w["reverses"] = "no-such-action")) },
    {
      name: "restored differs",
      code: "INVALID_EDIT_HISTORY",
      apply: edit((w) => void (w["restored"] = { ...(w["restored"] as object), evidence: { text: "altered", refs: [] } })),
    },
    { name: "bad sequence", code: "INVALID_EDIT_HISTORY", apply: edit((w) => void (w["sequence"] = 999_999)) },
    {
      name: "restored lacks confidence",
      code: "MISSING_REQUIRED_FIELD",
      apply: edit((w) => {
        const restored = { ...(w["restored"] as Record<string, unknown>) };
        delete restored["confidence"];
        w["restored"] = restored;
      }),
    },
  ];
  const other = all.find((x) => x !== target);
  if (other !== undefined) {
    list.push({ name: "duplicate action id", code: "DUPLICATE_ACTION_ID", apply: edit((w) => void (w["actionId"] = other.entry.actionId)) });
  }
  const sameCellEdit = all.find((x) => x.c === target.c && x.r === target.r && x.i < target.i && x.entry.kind === "user-edit");
  if (sameCellEdit !== undefined) {
    list.push({ name: "reverses a user edit", code: "INVALID_EDIT_HISTORY", apply: edit((w) => void (w["reverses"] = sameCellEdit.entry.actionId)) });
  }
  const otherCellInference = all.find((x) => (x.c !== target.c || x.r !== target.r) && x.entry.kind === "inference");
  if (otherCellInference !== undefined) {
    list.push({
      name: "reverses another cell's inference",
      code: "INVALID_EDIT_HISTORY",
      apply: edit((w) => void (w["reverses"] = otherCellInference.entry.actionId)),
    });
  }
  const laterSameCell = all.find((x) => x.c === target.c && x.r === target.r && x.i > target.i);
  if (laterSameCell !== undefined) {
    list.push({ name: "reverses a later entry", code: "INVALID_EDIT_HISTORY", apply: edit((w) => void (w["reverses"] = laterSameCell.entry.actionId)) });
  }
  // A second withdrawal of the same inference: append a copy after the original.
  list.push({
    name: "reverses an already-withdrawn inference",
    code: "INVALID_EDIT_HISTORY",
    apply: (d) =>
      mutate(d, (m) => {
        const history = m.cards[target.c]?.cells[target.r]?.history as Record<string, unknown>[];
        const original = history[target.i] as Record<string, unknown>;
        m.lastEntrySequence += 1;
        history.push({ ...original, actionId: "second-withdrawal", sequence: m.lastEntrySequence });
      }),
  });
  return list;
}

export function arbWithdrawalCorruption(deck: Deck): fc.Arbitrary<Corruption> {
  return fc.constantFrom(...withdrawalCorruptionsFor(deck));
}
