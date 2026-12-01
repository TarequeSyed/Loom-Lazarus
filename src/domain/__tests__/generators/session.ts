// Session generators (task 14.6, design "Generators").
// A session is generated as a plan: an initial Deck, a configuration and a list of action inputs. The plan is built
// from raw seeded choices (kind, indices, values) that are resolved one at a time against the current state, and only
// an input that the dispatcher accepts is kept. So every plan records without a failure, and every plan holds only
// actions that the library itself can produce. Randomness comes only from fast-check.
import fc from "fast-check";
import { createCard, effectiveView } from "../../card/card";
import type { CellSeed } from "../../card/card";
import { latestLiveEntry } from "../../card/edit";
import { currentApproval } from "../../deck/approval";
import { writeCanonicalJson } from "../../io/canonicalJson";
import { SESSION_STATE_NODE } from "../../io/schema";
import { applySessionAction } from "../../session/apply";
import { appendAction, createSession } from "../../session/record";
import type { RecordingSession } from "../../session/record";
import type {
  SessionActionInput,
  SessionActionKind,
  SessionLog,
  SessionLogContext,
  SessionPayload,
  SessionState,
} from "../../session/sessionLog";
import type { ErrorCode } from "../../result";
import type { Bit, Deck, Evidence, LoomConfiguration } from "../../types";
import { arbBit, arbConfidence, arbEvidence, corruptionsFor } from "./deck";
import { arbConfig, arbUnapprovedDeckOf } from "./loom";

export const ALL_KINDS: readonly SessionActionKind[] = [
  "user-edit",
  "undo-edit",
  "set-inferred",
  "withdraw-inference",
  "request-approval",
  "revoke-approval",
  "reorder-cards",
  "insert-card",
  "remove-card",
  "duplicate-card",
  "sim-create",
  "sim-step",
  "sim-pause",
  "sim-resume",
  "sim-seek",
  "sim-reset",
];

/** How often each kind is drawn. Inference and withdrawal are common because they need a prepared cell. */
const WEIGHTS: Readonly<Record<SessionActionKind, number>> = {
  "user-edit": 3,
  "undo-edit": 2,
  "set-inferred": 4,
  "withdraw-inference": 3,
  "request-approval": 2,
  "revoke-approval": 1,
  "reorder-cards": 1,
  "insert-card": 1,
  "remove-card": 1,
  "duplicate-card": 1,
  "sim-create": 2,
  "sim-step": 3,
  "sim-pause": 1,
  "sim-resume": 1,
  "sim-seek": 1,
  "sim-reset": 1,
};

/** Kinds tried when the drawn kind is rejected by the current state, so a prepared state is reached sooner. */
const FALLBACKS: Readonly<Partial<Record<SessionActionKind, readonly SessionActionKind[]>>> = {
  "undo-edit": ["user-edit"],
  "set-inferred": ["revoke-approval"],
  "withdraw-inference": ["set-inferred", "revoke-approval"],
  "sim-create": ["request-approval"],
  "sim-step": ["sim-resume", "sim-reset", "sim-create", "request-approval"],
  "sim-pause": ["sim-create", "request-approval"],
  "sim-resume": ["sim-create", "request-approval"],
  "sim-seek": ["sim-create", "request-approval"],
  "sim-reset": ["sim-create", "request-approval"],
};

const POLICY = { ambiguousAs: "down", note: "treated as down" } as const;

interface Choice {
  readonly kind: SessionActionKind;
  readonly a: number;
  readonly b: number;
  readonly n: number;
  readonly flag: boolean;
  readonly value: Bit;
  readonly confidence: number;
  readonly evidence: Evidence;
}

function arbChoice(kinds: readonly SessionActionKind[]): fc.Arbitrary<Choice> {
  const weighted = kinds.flatMap((kind) => Array.from({ length: WEIGHTS[kind] }, () => kind));
  return fc.record({
    kind: fc.constantFrom(...weighted),
    a: fc.nat({ max: 1_000 }),
    b: fc.nat({ max: 1_000 }),
    n: fc.nat({ max: 1_000 }),
    flag: fc.boolean(),
    value: arbBit,
    confidence: arbConfidence,
    evidence: arbEvidence,
  });
}

/** A planned session: the initial Deck, one valid configuration, and the accepted action inputs in order. */
export interface SessionPlan {
  readonly deck: Deck;
  readonly config: LoomConfiguration;
  /** Whether the log carries `config` as its `initialLoomConfiguration` (the default for `sim-create`). */
  readonly useInitialConfig: boolean;
  readonly inputs: readonly SessionActionInput[];
}

export interface SessionPlanOptions {
  /** Initial Decks. Default: unapproved Decks of 1 to 4 cards on small profiles. */
  readonly deck?: fc.Arbitrary<Deck>;
  /** Kinds that may be drawn. Default: all 16. */
  readonly kinds?: readonly SessionActionKind[];
  /** Draws per plan, an upper bound on the action count. Default 30. */
  readonly maxActions?: number;
  /**
   * Append, when no `withdraw-inference` was accepted, an inserted card, an inference on it and its withdrawal (at
   * most 3 more actions), so the plan always holds a withdrawal. Default false.
   */
  readonly guaranteeWithdrawal?: boolean;
}

interface CellRef {
  readonly cardId: string;
  readonly readIndex: number;
  readonly cell: Deck["cards"][number]["cells"][number];
}

function cellsOf(deck: Deck): CellRef[] {
  return deck.cards.flatMap((card) => card.cells.map((cell, readIndex) => ({ cardId: card.cardId, readIndex, cell })));
}

function pickFrom<T>(list: readonly T[], n: number): T | undefined {
  return list.length === 0 ? undefined : list[n % list.length];
}

function anyCell(deck: Deck, c: Choice): { cardId: string; readIndex: number } {
  const card = deck.cards[c.a % deck.cards.length];
  return { cardId: card?.cardId ?? "missing", readIndex: c.b % deck.profile.readableCount };
}

/** The input for `kind` drawn from the choice and the current state, or undefined when it cannot be built. */
function build(
  kind: SessionActionKind,
  state: SessionState,
  config: LoomConfiguration,
  useInitialConfig: boolean,
  c: Choice,
  index: number,
): SessionPayload | undefined {
  const deck = state.deck;
  switch (kind) {
    case "user-edit":
      return { ...anyCell(deck, c), value: c.value, editNote: "checked by hand" };
    case "undo-edit": {
      const target = pickFrom(cellsOf(deck).filter((x) => x.cell.history[x.cell.history.length - 1]?.kind === "user-edit"), c.a);
      return target === undefined ? anyCell(deck, c) : { cardId: target.cardId, readIndex: target.readIndex };
    }
    case "set-inferred": {
      const eligible = cellsOf(deck).filter((x) => {
        const provenance = effectiveView(x.cell).provenance;
        return provenance !== "observed" && provenance !== "user-edited";
      });
      const target = pickFrom(eligible, c.a) ?? { ...anyCell(deck, c) };
      const base = { cardId: target.cardId, readIndex: target.readIndex, confidence: c.confidence, evidence: c.evidence };
      if (c.n % 3 === 2) return { ...base, provenance: "ambiguous" };
      return { ...base, provenance: c.n % 3 === 0 ? "repeat-inferred" : "symmetry-inferred", value: c.value };
    }
    case "withdraw-inference": {
      const target = pickFrom(cellsOf(deck).filter((x) => latestLiveEntry(x.cell)?.kind === "inference"), c.a);
      return target === undefined ? anyCell(deck, c) : { cardId: target.cardId, readIndex: target.readIndex };
    }
    case "request-approval":
      return c.flag ? { policy: { ambiguousAs: "down", note: POLICY.note } } : {};
    case "revoke-approval":
    case "sim-step":
    case "sim-pause":
    case "sim-resume":
    case "sim-reset":
      return {};
    case "reorder-cards": {
      const ids = deck.cards.map((card) => card.cardId);
      const shift = c.a % ids.length;
      const rotated = [...ids.slice(shift), ...ids.slice(0, shift)];
      return { order: c.flag ? rotated.reverse() : rotated };
    }
    case "insert-card": {
      const seeds: CellSeed[] = Array.from({ length: deck.profile.readableCount }, (_, i) => {
        const pick = (c.a + i * (c.b + 1)) % 3;
        return pick === 2 ? { raw: {} } : { raw: { value: pick as Bit } };
      });
      const card = createCard(deck.profile, `ins-${index}`, seeds);
      return card.ok ? { card: card.value, at: c.b % (deck.cards.length + 1) } : undefined;
    }
    case "remove-card":
      return { cardId: deck.cards[c.a % deck.cards.length]?.cardId ?? "missing" };
    case "duplicate-card":
      return { cardId: deck.cards[c.a % deck.cards.length]?.cardId ?? "missing", newCardId: `dup-${index}` };
    case "sim-create":
      return useInitialConfig && !c.flag ? {} : { loomConfiguration: config };
    case "sim-seek": {
      const passCount = state.simulation?.fabric.passCount ?? 1;
      return { passIndex: c.a % (passCount + 2) };
    }
  }
}

/** Resolve choices against the evolving state. Only inputs the dispatcher accepts are kept. */
function resolve(
  deck: Deck,
  config: LoomConfiguration,
  useInitialConfig: boolean,
  choices: readonly Choice[],
  allowed: readonly SessionActionKind[],
  guaranteeWithdrawal: boolean,
): SessionActionInput[] {
  const context: SessionLogContext = useInitialConfig ? { initialLoomConfiguration: config } : {};
  let state: SessionState = { deck };
  const inputs: SessionActionInput[] = [];
  const accept = (input: SessionActionInput): boolean => {
    const applied = applySessionAction(state, input, context);
    if (!applied.ok) return false;
    state = applied.value;
    inputs.push(input);
    return true;
  };
  choices.forEach((choice, index) => {
    const candidates = [choice.kind, ...(FALLBACKS[choice.kind] ?? [])].filter((kind) => allowed.includes(kind));
    for (const kind of candidates) {
      const payload = build(kind, state, config, useInitialConfig, choice, index);
      if (payload !== undefined && accept({ actionId: `s-${index}`, kind, payload })) return;
    }
  });
  if (guaranteeWithdrawal && !inputs.some((input) => input.kind === "withdraw-inference")) {
    const seeds: CellSeed[] = Array.from({ length: deck.profile.readableCount }, () => ({ raw: {} }));
    const card = createCard(deck.profile, "forced-card", seeds);
    if (card.ok) {
      const steps: SessionActionInput[] = [
        { actionId: "f-insert", kind: "insert-card", payload: { card: card.value, at: state.deck.cards.length } },
        ...(currentApproval(state.deck) === "approved" ? [{ actionId: "f-revoke", kind: "revoke-approval" as const, payload: {} }] : []),
        {
          actionId: "f-infer",
          kind: "set-inferred",
          payload: { cardId: "forced-card", readIndex: 0, provenance: "repeat-inferred", value: 1, confidence: 0.5, evidence: { text: "forced repeat", refs: [] } },
        },
        { actionId: "f-withdraw", kind: "withdraw-inference", payload: { cardId: "forced-card", readIndex: 0 } },
      ];
      for (const step of steps) if (!accept(step)) break;
    }
  }
  return inputs;
}

/**
 * Seeded sequences of up to `maxActions` (default 30) actions from the 16 kinds, each chosen so the current state
 * accepts it. Precondition of every plan: the Deck is valid, the configuration fits its profile, action ids are
 * `s-<n>` (and `f-*` for the forced withdrawal), unique and distinct from the ids inside the Deck.
 */
export function arbSessionActions(options: SessionPlanOptions = {}): fc.Arbitrary<SessionPlan> {
  const kinds = options.kinds ?? ALL_KINDS;
  const maxActions = options.maxActions ?? 30;
  const arbDeck = options.deck ?? arbUnapprovedDeckOf(1, 4);
  return arbDeck.chain((deck) =>
    fc
      .tuple(arbConfig(deck.profile), fc.boolean(), fc.array(arbChoice(kinds), { minLength: Math.min(10, maxActions), maxLength: maxActions, size: "max" }))
      .map(([config, useInitialConfig, choices]) => ({
        deck,
        config,
        useInitialConfig,
        inputs: resolve(deck, config, useInitialConfig, choices, kinds, options.guaranteeWithdrawal === true),
      })),
  );
}

export interface RecordedSession {
  readonly plan: SessionPlan;
  readonly recording: RecordingSession;
  /** The initial state followed by the state after each recorded action, as the recorder produced them. */
  readonly states: readonly SessionState[];
}

/** Record a plan through `createSession` and `appendAction`. A failure is a generator defect and throws. */
export function recordPlan(plan: SessionPlan): RecordedSession {
  const created = createSession(plan.deck, plan.useInitialConfig ? plan.config : undefined);
  if (!created.ok) throw new Error(`generator: createSession failed: ${created.error.code}`);
  let recording = created.value;
  const states: SessionState[] = [recording.state];
  for (const input of plan.inputs) {
    const appended = appendAction(recording, input);
    if (!appended.ok) throw new Error(`generator: appendAction failed at ${input.actionId}: ${appended.error.code}`);
    recording = appended.value;
    states.push(recording.state);
  }
  return { plan, recording, states };
}

/** Recorded sessions: `arbSessionActions` then `recordPlan`. */
export function arbRecordedSession(options: SessionPlanOptions = {}): fc.Arbitrary<RecordedSession> {
  return arbSessionActions(options).map(recordPlan);
}

// ---------------------------------------------------------------------------
// Corruptions
// ---------------------------------------------------------------------------

/** One corruption of a valid log, tagged with what `replaySession` must return for it. */
export interface SessionCorruption {
  readonly name: string;
  /** Top-level error code. */
  readonly code: ErrorCode;
  /** Path of the first offender, when the corruption has one. */
  readonly path?: string;
  /** For `SESSION_ACTION_FAILED`: the underlying code. For `INVALID_DECK`: a code the report must contain. */
  readonly underlying?: ErrorCode;
  /** Applied to a structured clone of the log, so the original stays intact. */
  readonly apply: (log: SessionLog) => unknown;
}

type MutableLog = {
  format: unknown;
  schemaVersion: unknown;
  digestAlgorithm: unknown;
  initialDeck: unknown;
  actionCount: number;
  actions: Record<string, unknown>[];
  [key: string]: unknown;
};

function mutateLog(log: SessionLog, change: (copy: MutableLog) => void): unknown {
  const copy = structuredClone(log) as unknown as MutableLog;
  change(copy);
  return copy;
}

function actionAt(copy: MutableLog, index: number): Record<string, unknown> {
  const action = copy.actions[index];
  if (action === undefined) throw new Error("corruption: no such action");
  return action;
}

const DECK_ID_KINDS: ReadonlySet<SessionActionKind> = new Set<SessionActionKind>([
  "user-edit",
  "undo-edit",
  "set-inferred",
  "withdraw-inference",
  "request-approval",
  "revoke-approval",
  "reorder-cards",
  "insert-card",
  "remove-card",
  "duplicate-card",
]);
const CARD_ID_KINDS: ReadonlySet<SessionActionKind> = new Set<SessionActionKind>([
  "user-edit",
  "undo-edit",
  "set-inferred",
  "withdraw-inference",
  "remove-card",
  "duplicate-card",
]);

/** The enumerated session corruptions (design Property 20), filtered to those that apply to this log. */
export function sessionCorruptionsFor(log: SessionLog): SessionCorruption[] {
  const list: SessionCorruption[] = [];
  const n = log.actions.length;
  for (const version of [2, 0, 1.5, "1"]) {
    list.push({
      name: `schemaVersion ${JSON.stringify(version)}`,
      code: "UNSUPPORTED_SCHEMA_VERSION",
      path: "schemaVersion",
      apply: (l) => mutateLog(l, (m) => void (m.schemaVersion = version)),
    });
  }
  list.push(
    { name: "schemaVersion absent", code: "UNSUPPORTED_SCHEMA_VERSION", path: "schemaVersion", apply: (l) => mutateLog(l, (m) => void delete m["schemaVersion"]) },
    { name: "format unknown", code: "INVALID_FORMAT", path: "format", apply: (l) => mutateLog(l, (m) => void (m.format = "loom-lazarus-deck")) },
    { name: "digestAlgorithm unknown", code: "INVALID_FORMAT", path: "digestAlgorithm", apply: (l) => mutateLog(l, (m) => void (m.digestAlgorithm = "sha-256")) },
    { name: "unknown top-level field", code: "UNKNOWN_FIELD", path: "extra", apply: (l) => mutateLog(l, (m) => void (m["extra"] = 1)) },
    { name: "actionCount one too many", code: "SESSION_TRUNCATED", path: "actionCount", apply: (l) => mutateLog(l, (m) => void (m.actionCount += 1)) },
    { name: "actionCount one too few", code: "SESSION_TRUNCATED", path: "actionCount", apply: (l) => mutateLog(l, (m) => void (m.actionCount -= 1)) },
  );
  for (const deckCorruption of corruptionsFor(log.initialDeck)) {
    list.push({
      name: `initial deck: ${deckCorruption.name}`,
      code: "INVALID_DECK",
      underlying: deckCorruption.code,
      apply: (l) => mutateLog(l, (m) => void (m.initialDeck = deckCorruption.apply(l.initialDeck))),
    });
  }
  log.actions.forEach((action, i) => {
    const path = `actions[${i}]`;
    list.push(
      {
        name: `digest altered at ${i}`,
        code: "SESSION_DIGEST_MISMATCH",
        path,
        apply: (l) => mutateLog(l, (m) => void (actionAt(m, i)["stateDigest"] = action.stateDigest === "0".repeat(16) ? "f".repeat(16) : "0".repeat(16))),
      },
      { name: `unknown kind at ${i}`, code: "SESSION_ACTION_INVALID", path, apply: (l) => mutateLog(l, (m) => void (actionAt(m, i)["kind"] = "sim-explode")) },
      { name: `unknown action field at ${i}`, code: "UNKNOWN_FIELD", path: `${path}.extra`, apply: (l) => mutateLog(l, (m) => void (actionAt(m, i)["extra"] = 1)) },
      {
        name: `unknown payload field at ${i}`,
        code: "UNKNOWN_FIELD",
        path: `${path}.payload.extra`,
        apply: (l) => mutateLog(l, (m) => void ((actionAt(m, i)["payload"] as Record<string, unknown>)["extra"] = 1)),
      },
      { name: `sequence off at ${i}`, code: "SESSION_SEQUENCE_INVALID", path, apply: (l) => mutateLog(l, (m) => void (actionAt(m, i)["sequence"] = i + 2)) },
      {
        name: `action ${i} removed, count kept`,
        code: "SESSION_TRUNCATED",
        path: "actionCount",
        apply: (l) => mutateLog(l, (m) => void m.actions.splice(i, 1)),
      },
    );
    if (i >= 1) {
      list.push({
        name: `action id of action ${i} duplicated`,
        code: "SESSION_SEQUENCE_INVALID",
        path,
        apply: (l) => mutateLog(l, (m) => void (actionAt(m, i)["actionId"] = l.actions[0]?.actionId)),
      });
    }
    if (i < n - 1) {
      list.push(
        {
          name: `action ${i} removed, count fixed`,
          code: "SESSION_SEQUENCE_INVALID",
          path,
          apply: (l) =>
            mutateLog(l, (m) => {
              m.actions.splice(i, 1);
              m.actionCount -= 1;
            }),
        },
        {
          name: `actions ${i} and ${i + 1} swapped`,
          code: "SESSION_SEQUENCE_INVALID",
          path,
          apply: (l) =>
            mutateLog(l, (m) => {
              const first = actionAt(m, i);
              m.actions[i] = actionAt(m, i + 1);
              m.actions[i + 1] = first;
            }),
        },
      );
    }
    const payload = action.payload as unknown as Record<string, unknown>;
    const scalarKey = Object.keys(payload).find((key) => typeof payload[key] === "string" || typeof payload[key] === "number");
    if (scalarKey !== undefined) {
      list.push({
        name: `payload field ${scalarKey} of the wrong type at ${i}`,
        code: "SESSION_ACTION_INVALID",
        path,
        apply: (l) =>
          mutateLog(l, (m) => {
            const target = actionAt(m, i)["payload"] as Record<string, unknown>;
            target[scalarKey] = typeof target[scalarKey] === "string" ? 42 : "wrong";
          }),
      });
    }
    if (CARD_ID_KINDS.has(action.kind)) {
      list.push({
        name: `unknown card at ${i}`,
        code: "SESSION_ACTION_FAILED",
        path,
        underlying: "UNKNOWN_CARD",
        apply: (l) => mutateLog(l, (m) => void ((actionAt(m, i)["payload"] as Record<string, unknown>)["cardId"] = "no-such-card")),
      });
    }
    if (DECK_ID_KINDS.has(action.kind)) {
      list.push({
        name: `action id of ${i} already used in the deck`,
        code: "SESSION_ACTION_FAILED",
        path,
        underlying: "DUPLICATE_ACTION_ID",
        apply: (l) => mutateLog(l, (m) => void (actionAt(m, i)["actionId"] = l.initialDeck.approvals[0]?.actionId)),
      });
    }
  });
  return list;
}

/** One corruption applicable to the log. Precondition: the log is valid (it replays to the end). */
export function arbSessionCorruption(log: SessionLog): fc.Arbitrary<SessionCorruption> {
  return fc.constantFrom(...sessionCorruptionsFor(log));
}

// ---------------------------------------------------------------------------
// Shared helpers for the session tests
// ---------------------------------------------------------------------------

/** Canonical JSON of a session state (the persisted form, with the full simulation deck). Throws on a writer error. */
export function stateJson(state: SessionState): string {
  const written = writeCanonicalJson(state, SESSION_STATE_NODE);
  if (!written.ok) throw new Error(`stateJson: ${written.error.code} ${written.error.path ?? ""}`);
  return written.value;
}

/** Unwrap an ok Result or throw with the error code. */
export function must<T>(r: { readonly ok: boolean; readonly value?: T; readonly error?: { readonly code: string } }): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error?.code}`);
  return r.value as T;
}
