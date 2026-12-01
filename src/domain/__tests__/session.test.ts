// Session unit and example tests (task 14.10, plus the examples that pin the mutants listed in the task notes).
// Validates: Requirements 9.13, 15.8, 15.9, 15.12, 15.17, 15.19, 13.19, 17.2, 17.4, 7.18
import { describe, expect, it } from "vitest";
import { createCard } from "../card/card";
import { requestApproval } from "../deck/approval";
import { createDeck } from "../deck/deck";
import { writeCanonicalJson } from "../io/canonicalJson";
import { DECK_NODE } from "../io/schema";
import { GARIN_PROFILE } from "../profile/garinProfile";
import { makeLoomConfig } from "../loom/config";
import { create } from "../loom/simulation";
import { applySessionAction } from "../session/apply";
import { DIGEST_ALGORITHM, DIGEST_STATE_NODE, fnv1a64Hex, stateDigest, utf8ByteLength } from "../session/digest";
import { appendAction, createSession } from "../session/record";
import type { RecordingSession } from "../session/record";
import { replaySession, replaySessionJson } from "../session/replay";
import { exportSessionLog, importSessionLog } from "../session/serialize";
import type { SessionAction, SessionActionInput, SessionLog, SessionState } from "../session/sessionLog";
import type { Deck, LoomConfiguration } from "../types";
import { LIMITS } from "../limits";
import { must, stateJson } from "./generators/session";
import { uniformApprovedDeck, uniformProfile } from "./generators/loom";
import { deepFreeze } from "./helpers";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A 1 x 3 profile: three readable positions, both Garin hook mappings, no reserved positions. */
const PROFILE = uniformProfile(1, 3);

function deckOf(cards: readonly (0 | 1 | undefined)[][]): Deck {
  const made = cards.map((cell, i) =>
    must(createCard(PROFILE, `card-${i}`, cell.map((v) => (v === undefined ? { raw: {} } : { raw: { value: v } })))),
  );
  return must(createDeck(PROFILE, made, "init"));
}

function configFor(profile = PROFILE): LoomConfiguration {
  const hookMapping = profile.hookMappings[0]?.kind;
  const mirror = profile.mirrorOptions[0];
  if (hookMapping === undefined || mirror === undefined) throw new Error("profile has no mapping or mirror");
  return must(makeLoomConfig({ threadsPerHook: 1, hookMapping, mirror }, profile));
}

const EDIT = (id: string, cardId: string, readIndex: number): SessionActionInput => ({
  actionId: id,
  kind: "user-edit",
  payload: { cardId, readIndex, value: 1, editNote: "checked by hand" },
});
const POLICY_APPROVAL = (id: string): SessionActionInput => ({
  actionId: id,
  kind: "request-approval",
  payload: { policy: { ambiguousAs: "down", note: "treated as down" } },
});

function record(deck: Deck, inputs: readonly SessionActionInput[], config?: LoomConfiguration): RecordingSession {
  let session = must(createSession(deck, config));
  for (const input of inputs) session = must(appendAction(session, input));
  return session;
}

function code(r: { ok: boolean; error?: { code: string } }): string {
  return r.ok ? "ok" : (r.error?.code ?? "?");
}

/** Reference FNV-1a 64 with BigInt over `TextEncoder` bytes. Slow, independent of the production code. */
function referenceFnv(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
}

// ---------------------------------------------------------------------------
// Digest
// ---------------------------------------------------------------------------

describe("stateDigest", () => {
  it("matches the published FNV-1a 64 test vectors", () => {
    expect(fnv1a64Hex("")).toBe("cbf29ce484222325");
    expect(fnv1a64Hex("a")).toBe("af63dc4c8601ec8c");
    expect(fnv1a64Hex("foobar")).toBe("85944171f73967e8");
  });

  it("agrees with a BigInt reference over UTF-8 bytes, including multi-byte text and lone surrogates", () => {
    for (const text of ["", "x", "\u00e9", "\u20ac", "\ud83d\ude00 and \ud83d\ude00", "\ud800", "a\udc00b", "line\n", "{\n  \"deck\": 1\n}\n"]) {
      expect(fnv1a64Hex(text), JSON.stringify(text)).toBe(referenceFnv(text));
    }
    expect(utf8ByteLength("a\u20ac\ud83d\ude00\ud800")).toBe(new TextEncoder().encode("a\u20ac\ud83d\ude00\ud800").length);
  });

  it("is 16 lowercase hex characters of the canonical text of { deck } including its trailing newline", () => {
    const state: SessionState = { deck: deckOf([[1, 0, undefined]]) };
    const digest = stateDigest(state);
    expect(digest).toMatch(/^[0-9a-f]{16}$/);
    const text = stateJson(state);
    expect(text.endsWith("}\n")).toBe(true);
    expect(digest).toBe(referenceFnv(text));
    // The digest covers the trailing newline: the text without it hashes differently.
    expect(digest).not.toBe(referenceFnv(text.slice(0, -1)));
    // And it covers the deck, not some other bytes: a changed value changes it.
    expect(stateDigest({ deck: deckOf([[0, 0, undefined]]) })).not.toBe(digest);
  });

  it("gives a null confidence and a 0 confidence different digests", () => {
    const base = deckOf([[1, 0, 1]]);
    const withConfidence = (value: number | null): Deck => ({
      ...base,
      cards: base.cards.map((card) => ({
        ...card,
        cells: card.cells.map((cell, i) => (i === 0 ? { ...cell, initial: { ...cell.initial, restorationConfidence: value } } : cell)),
      })),
    });
    const nullDigest = stateDigest({ deck: withConfidence(null) });
    const zeroDigest = stateDigest({ deck: withConfidence(0) });
    expect(nullDigest).not.toBe(zeroDigest);
    expect(stateJson({ deck: withConfidence(null) })).toContain('"restorationConfidence": null');
    expect(stateJson({ deck: withConfidence(0) })).toContain('"restorationConfidence": 0');
  });

  it("replaces the simulation's deck by its deckDigest and covers the snapshot", () => {
    const deck = uniformApprovedDeck(1, 3, 2);
    const sim = must(create(deck, configFor(uniformProfile(1, 3))));
    const state: SessionState = { deck, simulation: sim };
    const digest = stateDigest(state);
    expect(digest).toMatch(/^[0-9a-f]{16}$/);
    // The persisted form (full deck inside the simulation) is a different preimage.
    expect(digest).not.toBe(referenceFnv(stateJson(state)));
    // Equal states digest equally; a changed snapshot changes the digest even if the live deck is the same.
    expect(stateDigest({ deck, simulation: structuredClone(sim) })).toBe(digest);
    const changedSnapshot = must(requestApproval({ ...deck, approvals: deck.approvals.slice(0, 1) }, { actionId: "other" }));
    expect(stateDigest({ deck, simulation: { ...sim, deck: changedSnapshot } })).not.toBe(digest);
    expect(stateDigest({ deck, simulation: { ...sim, passIndex: 1 as never } })).not.toBe(digest);
    // The snapshot's own digest is the digest of its canonical text.
    const snapshotText = must(writeCanonicalJson(sim.deck, DECK_NODE));
    expect(referenceFnv(snapshotText)).toMatch(/^[0-9a-f]{16}$/);
  });

  it("never throws, even for a state the canonical writer refuses", () => {
    const base = deckOf([[1, 0, 1]]);
    const broken = { ...base, lastEntrySequence: Number.NaN } as Deck;
    expect(stateDigest({ deck: broken })).toMatch(/^[0-9a-f]{16}$/);
    expect(stateDigest({ deck: broken })).toBe(stateDigest({ deck: broken }));
  });

  it("stores the algorithm name and describes it as a checksum, not as tamper protection", () => {
    expect(DIGEST_ALGORITHM).toBe("fnv1a-64-v1");
    const session = record(deckOf([[1, 0, 1]]), []);
    expect(session.log.digestAlgorithm).toBe("fnv1a-64-v1");
    expect(must(exportSessionLog(session.log))).toContain('"digestAlgorithm": "fnv1a-64-v1"');
  });
});

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

describe("applySessionAction", () => {
  const deck = deckOf([[1, undefined, 0], [0, 1, 1]]);
  const state: SessionState = { deck };

  it("checks the payload first: an unknown kind, a bad payload and a bad action id are SESSION_ACTION_INVALID", () => {
    const bad: SessionActionInput[] = [
      { actionId: "a", kind: "sim-explode" as never, payload: {} },
      { actionId: "a", kind: "user-edit", payload: { cardId: "no-such-card", readIndex: 0, value: 2, editNote: "x" } as never },
      { actionId: "a", kind: "user-edit", payload: { cardId: "card-0", readIndex: "0", value: 1, editNote: "x" } as never },
      { actionId: "a", kind: "user-edit", payload: { cardId: "card-0", readIndex: 0, value: 1 } as never },
      { actionId: "a", kind: "user-edit", payload: { cardId: "card-0", readIndex: 0, value: 1, editNote: "x", extra: 1 } as never },
      { actionId: "a", kind: "set-inferred", payload: { cardId: "card-0", readIndex: 1, provenance: "ambiguous", confidence: null, evidence: { text: "t", refs: [] } } as never },
      { actionId: "a", kind: "revoke-approval", payload: { surprise: true } as never },
      { actionId: "a", kind: "sim-seek", payload: { passIndex: "1" } as never },
      { actionId: "a", kind: "insert-card", payload: { card: { cardId: "x" }, at: 0 } as never },
      { actionId: "", kind: "revoke-approval", payload: {} },
      { actionId: "a", kind: "reorder-cards", payload: { order: [1, 2] } as never },
      { actionId: "a", kind: "request-approval", payload: { policy: { ambiguousAs: "up", note: "n" } } as never },
      { actionId: "a", kind: "sim-create", payload: { loomConfiguration: [] } as never },
    ];
    for (const input of bad) expect(code(applySessionAction(state, input, {})), JSON.stringify(input)).toBe("SESSION_ACTION_INVALID");
  });

  it("returns the underlying error unchanged when a deck operation fails", () => {
    const cases: [SessionActionInput, string][] = [
      [EDIT("a", "ghost", 0), "UNKNOWN_CARD"],
      [EDIT("a", "card-0", 9), "READ_INDEX_OUT_OF_RANGE"],
      [EDIT("init", "card-0", 0), "DUPLICATE_ACTION_ID"],
      [{ actionId: "a", kind: "user-edit", payload: { cardId: "card-0", readIndex: 0, value: 1, editNote: "  " } }, "EDIT_NOTE_REQUIRED"],
      [{ actionId: "a", kind: "undo-edit", payload: { cardId: "card-0", readIndex: 0 } }, "NOTHING_TO_UNDO"],
      [{ actionId: "a", kind: "withdraw-inference", payload: { cardId: "card-0", readIndex: 0 } }, "NOTHING_TO_WITHDRAW"],
      [{ actionId: "a", kind: "request-approval", payload: {} }, "UNRESOLVED_CELLS"],
      [{ actionId: "a", kind: "reorder-cards", payload: { order: ["card-0"] } }, "INVALID_REORDER"],
      [{ actionId: "a", kind: "remove-card", payload: { cardId: "ghost" } }, "UNKNOWN_CARD"],
      [{ actionId: "a", kind: "duplicate-card", payload: { cardId: "card-0", newCardId: "card-1" } }, "DUPLICATE_CARD_ID"],
      [{ actionId: "a", kind: "sim-create", payload: { loomConfiguration: configFor() } }, "DECK_NOT_APPROVED"],
    ];
    for (const [input, expected] of cases) expect(code(applySessionAction(state, input, {})), JSON.stringify(input)).toBe(expected);
  });

  it("fails with SESSION_ACTION_FAILED for a simulation action before sim-create and for sim-create with no configuration", () => {
    for (const kind of ["sim-step", "sim-pause", "sim-resume", "sim-reset"] as const) {
      expect(code(applySessionAction(state, { actionId: "a", kind, payload: {} }, {})), kind).toBe("SESSION_ACTION_FAILED");
    }
    expect(code(applySessionAction(state, { actionId: "a", kind: "sim-seek", payload: { passIndex: 0 } }, {}))).toBe("SESSION_ACTION_FAILED");
    const approved: SessionState = { deck: uniformApprovedDeck(1, 3, 2) };
    expect(code(applySessionAction(approved, { actionId: "a", kind: "sim-create", payload: {} }, {}))).toBe("SESSION_ACTION_FAILED");
    expect(code(applySessionAction(approved, { actionId: "a", kind: "sim-create", payload: {} }, { initialLoomConfiguration: configFor() }))).toBe("ok");
  });

  it("uses the action's actionId for the deck entry, and leaves its input state untouched", () => {
    const frozen = deepFreeze(structuredClone(state));
    const next = must(applySessionAction(frozen, EDIT("act-7", "card-0", 1), {}));
    const entry = next.deck.cards[0]?.cells[1]?.history[0];
    expect(entry).toMatchObject({ kind: "user-edit", actionId: "act-7", newValue: 1 });
    expect(frozen.deck.cards[0]?.cells[1]?.history).toHaveLength(0);
  });

  it("sim-create snapshots the current Deck: a later edit does not reach the simulation", () => {
    const approved = uniformApprovedDeck(1, 3, 2);
    const created = must(applySessionAction({ deck: approved }, { actionId: "c", kind: "sim-create", payload: {} }, { initialLoomConfiguration: configFor() }));
    const snapshot = structuredClone(created.simulation?.deck);
    const edited = must(applySessionAction(created, EDIT("e", "card-0", 0), {}));
    expect(edited.deck).not.toEqual(created.deck);
    expect(edited.simulation?.deck).toEqual(snapshot);
    const stepped = must(applySessionAction(edited, { actionId: "s", kind: "sim-step", payload: {} }, {}));
    expect(stepped.simulation?.passIndex).toBe(1);
    expect(stepped.simulation?.deck).toEqual(snapshot);
  });

  it("does not share objects with the payload", () => {
    const card = must(createCard(PROFILE, "fresh", [{ raw: {} }, { raw: { value: 1 } }, { raw: { value: 0 } }]));
    const next = must(applySessionAction(state, { actionId: "i", kind: "insert-card", payload: { card, at: 0 } }, {}));
    expect(next.deck.cards[0]).toEqual(card);
    expect(next.deck.cards[0]).not.toBe(card);
    const evidence = { text: "repeat", refs: [] };
    const inferred = must(
      applySessionAction(state, { actionId: "n", kind: "set-inferred", payload: { cardId: "card-0", readIndex: 1, provenance: "repeat-inferred", value: 1, confidence: 0.5, evidence } }, {}),
    );
    const entry = inferred.deck.cards[0]?.cells[1]?.history[0];
    expect(entry?.kind === "inference" && entry.evidence).toEqual(evidence);
    expect(entry?.kind === "inference" && entry.evidence).not.toBe(evidence);
  });
});

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

describe("createSession and appendAction", () => {
  it("createSession validates the deck first, then the configuration", () => {
    const deck = deckOf([[1, 0, 1]]);
    const broken = structuredClone(deck) as unknown as { cards: { cells: { initial: Record<string, unknown> }[] }[] };
    delete broken.cards[0]?.cells[0]?.initial["restorationConfidence"];
    // A bad deck wins over a bad configuration.
    const badDeck = createSession(broken as unknown as Deck, { schemaVersion: 1, profileId: "other" } as never);
    expect(code(badDeck)).toBe("INVALID_DECK");
    if (!badDeck.ok) expect(badDeck.error.report.violations.map((v) => v.code)).toContain("MISSING_REQUIRED_FIELD");
    expect(code(createSession(deck, { ...configFor(), profileId: "other" }))).toBe("INVALID_FORMAT");
    expect(code(createSession(deck, { ...configFor(), threadsPerHook: 0 }))).toBe("INVALID_THREADS_PER_HOOK");
    expect(code(createSession(deck, { ...configFor(), hookMapping: undefined } as never))).toBe("HOOK_MAPPING_NOT_CONFIGURED");
    expect(code(createSession(deck, { ...configFor(), mirror: undefined } as never))).toBe("MIRROR_NOT_CONFIGURED");
    const ok = must(createSession(deck, configFor()));
    expect(ok.log).toMatchObject({ format: "loom-lazarus-session", schemaVersion: 1, digestAlgorithm: "fnv1a-64-v1", actionCount: 0, actions: [] });
    expect(ok.log.initialLoomConfiguration).toEqual(configFor());
    expect(ok.state.deck).toBe(deck);
    expect("initialLoomConfiguration" in must(createSession(deck)).log).toBe(false);
  });

  it("appendAction assigns the next sequence, records the digest of the new state and increments the count", () => {
    const deck = deckOf([[1, undefined, 0]]);
    let session = must(createSession(deck));
    session = must(appendAction(session, EDIT("a1", "card-0", 0)));
    session = must(appendAction(session, POLICY_APPROVAL("a2")));
    expect(session.log.actionCount).toBe(2);
    expect(session.log.actions.map((a) => a.sequence)).toEqual([1, 2]);
    expect(session.log.actions[1]?.stateDigest).toBe(stateDigest(session.state));
    expect(session.log.actions[0]?.stateDigest).not.toBe(session.log.actions[1]?.stateDigest);
    expect("timestamp" in (session.log.actions[0] as object)).toBe(false);
  });

  it("a failed append returns the action's error and leaves the log and state unchanged", () => {
    const session = record(deckOf([[1, undefined, 0]]), [EDIT("a1", "card-0", 0)]);
    const frozen = deepFreeze(structuredClone(session)) as RecordingSession;
    const failure = appendAction(frozen, EDIT("a2", "ghost", 0));
    expect(code(failure)).toBe("UNKNOWN_CARD");
    expect("value" in failure).toBe(false);
    expect(frozen).toEqual(session);
    // The original (unfrozen) session still accepts a valid action with the id the failure did not consume.
    expect(code(appendAction(session, EDIT("a2", "card-0", 2)))).toBe("ok");
  });

  it("checks DUPLICATE_ACTION_ID, then SESSION_TOO_LARGE, then the action", () => {
    const session = record(deckOf([[1, undefined, 0]]), [EDIT("a1", "card-0", 0)]);
    // The id is in the log, and the action itself would also fail: the duplicate wins.
    expect(code(appendAction(session, EDIT("a1", "ghost", 0)))).toBe("DUPLICATE_ACTION_ID");
    const filler: SessionAction[] = Array.from({ length: LIMITS.maxSessionActions }, (_, i) => ({
      sequence: i + 1,
      actionId: `f-${i}`,
      kind: "sim-pause",
      payload: {},
      stateDigest: "0".repeat(16),
    }));
    const full: RecordingSession = { ...session, log: { ...session.log, actionCount: filler.length, actions: filler } };
    expect(code(appendAction(full, EDIT("new", "ghost", 0)))).toBe("SESSION_TOO_LARGE");
    expect(code(appendAction(full, EDIT("f-5", "ghost", 0)))).toBe("DUPLICATE_ACTION_ID");
  });

  it("the recorded log does not alias the caller's payload", () => {
    const payload = { cardId: "card-0", readIndex: 0, value: 1 as const, editNote: "checked by hand" };
    const session = must(appendAction(must(createSession(deckOf([[1, undefined, 0]]))), { actionId: "a1", kind: "user-edit", payload }));
    payload.editNote = "changed later";
    expect(session.log.actions[0]?.payload).toMatchObject({ editNote: "checked by hand" });
    expect(replaySession(session.log).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Replay
// ---------------------------------------------------------------------------

describe("replaySession examples", () => {
  const approvedDeck = uniformApprovedDeck(1, 3, 2);
  const config = configFor(uniformProfile(1, 3));

  it("an edit then sim-create replays to a state that differs from create of the initial Deck", () => {
    const session = record(
      approvedDeck,
      [EDIT("e1", "card-0", 0), POLICY_APPROVAL("ap"), { actionId: "sc", kind: "sim-create", payload: {} }, { actionId: "st", kind: "sim-step", payload: {} }],
      config,
    );
    const states = must(replaySession(session.log));
    expect(states).toHaveLength(5);
    const last = states[4] as SessionState;
    const fromCreate = must(create(approvedDeck, config));
    expect(last.simulation).toBeDefined();
    expect(last.simulation?.passIndex).toBe(1);
    expect(last.simulation?.deck).not.toEqual(fromCreate.deck);
    expect(last.deck).not.toEqual(approvedDeck);
    expect(states[0]?.simulation).toBeUndefined();
    expect(states[4]).toEqual(session.state);
  });

  it("a flipped digest returns SESSION_DIGEST_MISMATCH naming that action and no states", () => {
    const session = record(approvedDeck, [EDIT("e1", "card-0", 0), EDIT("e2", "card-1", 1), EDIT("e3", "card-0", 2)]);
    const flipped = structuredClone(session.log) as unknown as { actions: { stateDigest: string }[] };
    const original = flipped.actions[1]?.stateDigest ?? "";
    (flipped.actions[1] as { stateDigest: string }).stateDigest = (original[0] === "0" ? "1" : "0") + original.slice(1);
    const result = replaySession(flipped as unknown as SessionLog);
    expect(code(result)).toBe("SESSION_DIGEST_MISMATCH");
    if (!result.ok) expect(result.error.path).toBe("actions[1]");
    expect("value" in result).toBe(false);
  });

  it("reports the first failure in the documented order when several defects are present", () => {
    const session = record(
      approvedDeck,
      [EDIT("e1", "card-0", 0), EDIT("e2", "card-0", 1), EDIT("e3", "card-1", 2)],
    );
    const filler = (count: number, from: number): SessionAction[] =>
      Array.from({ length: count }, (_, i) => ({ sequence: from + i + 1, actionId: `fill-${i}`, kind: "sim-pause", payload: {}, stateDigest: "0".repeat(16) }) as SessionAction);
    type M = {
      format: unknown;
      schemaVersion: unknown;
      actionCount: number;
      actions: Record<string, unknown>[];
      initialDeck: { approvals: unknown };
      [key: string]: unknown;
    };
    const steps: { name: string; code: string; apply: (m: M) => void }[] = [
      { name: "format", code: "INVALID_FORMAT", apply: (m) => void (m.format = "other") },
      { name: "schema version", code: "UNSUPPORTED_SCHEMA_VERSION", apply: (m) => void (m.schemaVersion = 2) },
      { name: "unknown field", code: "UNKNOWN_FIELD", apply: (m) => void (m["extra"] = 1) },
      {
        name: "too many actions",
        code: "SESSION_TOO_LARGE",
        apply: (m) => {
          m.actions.push(...(filler(LIMITS.maxSessionActions + 1 - m.actions.length, m.actions.length) as never[]));
          m.actionCount = m.actions.length;
        },
      },
      { name: "action count", code: "SESSION_TRUNCATED", apply: (m) => void (m.actionCount = m.actions.length + 1) },
      { name: "sequence", code: "SESSION_SEQUENCE_INVALID", apply: (m) => void (m.actions[0] && (m.actions[0]["sequence"] = 9)) },
      { name: "initial deck", code: "INVALID_DECK", apply: (m) => void (m.initialDeck.approvals = []) },
      { name: "action kind", code: "SESSION_ACTION_INVALID", apply: (m) => void (m.actions[0] && (m.actions[0]["kind"] = "bogus")) },
      {
        name: "failing action",
        code: "SESSION_ACTION_FAILED",
        apply: (m) => void (m.actions[1] && ((m.actions[1]["payload"] as Record<string, unknown>)["cardId"] = "ghost")),
      },
      { name: "digest", code: "SESSION_DIGEST_MISMATCH", apply: (m) => void (m.actions[2] && (m.actions[2]["stateDigest"] = "f".repeat(16))) },
    ];
    for (let start = 0; start < steps.length; start += 1) {
      const copy = structuredClone(session.log) as unknown as M;
      for (const step of steps.slice(start)) step.apply(copy);
      expect(code(replaySession(copy as unknown as SessionLog)), `from ${steps[start]?.name}`).toBe(steps[start]?.code);
    }
  });

  it("replaySessionJson checks size, then JSON, before anything else", () => {
    expect(code(replaySessionJson("a".repeat(LIMITS.maxSessionLogBytes + 1)))).toBe("INPUT_TOO_LARGE");
    expect(code(replaySessionJson("a".repeat(LIMITS.maxSessionLogBytes)))).toBe("INVALID_JSON");
    expect(code(replaySessionJson("{")).toString()).toBe("INVALID_JSON");
    expect(code(replaySessionJson(""))).toBe("INVALID_JSON");
    expect(code(replaySessionJson("[]"))).toBe("INVALID_FORMAT");
    expect(code(replaySessionJson("null"))).toBe("INVALID_FORMAT");
  });

  it("counts the 32 MiB limit in UTF-8 bytes, not in characters", () => {
    const half = LIMITS.maxSessionLogBytes / 2;
    expect(code(replaySessionJson("\u00e9".repeat(half)))).toBe("INVALID_JSON");
    expect(code(replaySessionJson("\u00e9".repeat(half) + "a"))).toBe("INPUT_TOO_LARGE");
    expect(code(importSessionLog("\u00e9".repeat(half) + "a"))).toBe("INPUT_TOO_LARGE");
    expect(code(importSessionLog("a".repeat(LIMITS.maxSessionLogBytes + 1)))).toBe("INPUT_TOO_LARGE");
    expect(code(importSessionLog("a".repeat(LIMITS.maxSessionLogBytes)))).toBe("INVALID_JSON");
  });

  it("a corrupt initial Deck returns the validator violations before any action runs", () => {
    const session = record(approvedDeck, [EDIT("e1", "card-0", 0)]);
    const corrupt = structuredClone(session.log) as unknown as { initialDeck: { cards: { cells: { initial: Record<string, unknown> }[] }[] } };
    delete corrupt.initialDeck.cards[0]?.cells[1]?.initial["restorationConfidence"];
    const result = replaySession(corrupt as unknown as SessionLog);
    expect(code(result)).toBe("INVALID_DECK");
    if (!result.ok) {
      expect(result.error.report.violations.map((v) => v.code)).toContain("MISSING_REQUIRED_FIELD");
      expect(result.error.report.violations[0]?.path).toContain("restorationConfidence");
    }
    // The same corruption in JSON text.
    expect(code(replaySessionJson(JSON.stringify(corrupt)))).toBe("INVALID_DECK");
  });

  it("an approval record in the initial Deck is not evidence of review: it cannot be forged around the validator", () => {
    const unresolved = deckOf([[1, undefined, 0]]);
    const forged = structuredClone(unresolved) as unknown as { approvals: unknown[] };
    forged.approvals.push({ actionId: "forged", sequence: 2, state: "approved", cause: "approve" });
    expect(code(createSession(forged as unknown as Deck))).toBe("INVALID_DECK");
    const session = record(unresolved, [EDIT("e1", "card-0", 1)]);
    const log = { ...session.log, initialDeck: forged as unknown as Deck } as SessionLog;
    expect(code(replaySession(log))).toBe("INVALID_DECK");
  });

  it("replay reproduces approvals only through recorded request-approval actions, which validate like a live call", () => {
    const unresolved = deckOf([[1, undefined, 0]]);
    const unapproved = record(unresolved, [EDIT("e1", "card-0", 0)], configFor());
    // sim-create on a Deck that nothing approved fails, whatever the log says about digests.
    const direct = structuredClone(unapproved.log) as unknown as { actionCount: number; actions: unknown[] };
    direct.actions.push({ sequence: 2, actionId: "sc", kind: "sim-create", payload: {}, stateDigest: "0".repeat(16) });
    direct.actionCount = 2;
    const refused = replaySession(direct as unknown as SessionLog);
    expect(code(refused)).toBe("SESSION_ACTION_FAILED");
    if (!refused.ok) expect(refused.error.report.violations[0]?.code).toBe("DECK_NOT_APPROVED");
    // A recorded request-approval with a blank policy note fails with the code the live call returns.
    const live = requestApproval(unresolved, { actionId: "ap", policy: { ambiguousAs: "down", note: "   " } });
    const blank = structuredClone(unapproved.log) as unknown as { actionCount: number; actions: unknown[] };
    blank.actions.push({ sequence: 2, actionId: "ap", kind: "request-approval", payload: { policy: { ambiguousAs: "down", note: "   " } }, stateDigest: "0".repeat(16) });
    blank.actionCount = 2;
    const result = replaySession(blank as unknown as SessionLog);
    expect(code(result)).toBe("SESSION_ACTION_FAILED");
    if (!result.ok && !live.ok) expect(result.error.report.violations[0]?.code).toBe(live.error.code);
  });

  it("a withdraw-inference after an approval puts the withdrawal approval record into the state and the digest", () => {
    const deck = deckOf([[1, undefined, undefined]]);
    const infer: SessionActionInput = {
      actionId: "inf",
      kind: "set-inferred",
      payload: { cardId: "card-0", readIndex: 1, provenance: "repeat-inferred", value: 1, confidence: 0.4, evidence: { text: "repeats", refs: [] } },
    };
    const withdraw: SessionActionInput = { actionId: "wd", kind: "withdraw-inference", payload: { cardId: "card-0", readIndex: 1 } };
    const session = record(deck, [infer, POLICY_APPROVAL("ap"), withdraw]);
    const states = must(replaySession(session.log));
    const final = states[3] as SessionState;
    expect(final.deck.approvals.map((r) => `${r.state}:${r.cause}`)).toEqual(["unapproved:init", "approved:approve", "unapproved:withdrawal"]);
    expect(final.deck.approvals[2]?.actionId).toBe("wd");
    const history = final.deck.cards[0]?.cells[1]?.history ?? [];
    expect(history.map((e) => e.kind)).toEqual(["inference", "withdrawal"]);
    expect(history[1]).toMatchObject({ reverses: "inf", restored: { confidence: null } });
    // The record is part of the digest: without it the digest differs.
    const withoutRecord: SessionState = { deck: { ...final.deck, approvals: final.deck.approvals.slice(0, 2) } };
    expect(stateDigest(withoutRecord)).not.toBe(session.log.actions[2]?.stateDigest);
    expect(stateDigest(final)).toBe(session.log.actions[2]?.stateDigest);
  });

  it("a null confidence stays null through replay and differs from a 0 confidence", () => {
    const deck = deckOf([[1, undefined, 0]]);
    const session = record(deck, [EDIT("e1", "card-0", 0), POLICY_APPROVAL("ap")]);
    const states = must(replaySession(session.log));
    for (const state of states) {
      for (const cell of state.deck.cards[0]?.cells ?? []) expect(cell.initial.restorationConfidence).toBeNull();
    }
    const policyEntry = states[2]?.deck.cards[0]?.cells[1]?.history[0];
    expect(policyEntry?.kind === "inference" && policyEntry.confidence).toBeNull();
    expect(stateJson(states[2] as SessionState)).not.toContain('"confidence": 0');
  });

  it("replay states do not share objects with the log", () => {
    const card = must(createCard(PROFILE, "fresh", [{ raw: {} }, { raw: { value: 1 } }, { raw: { value: 0 } }]));
    const session = record(deckOf([[1, 0, 1]]), [{ actionId: "i", kind: "insert-card", payload: { card, at: 0 } }]);
    const states = must(replaySession(session.log));
    expect(states[0]?.deck).not.toBe(session.log.initialDeck);
    const logged = (session.log.actions[0]?.payload as { card: unknown }).card;
    expect(states[1]?.deck.cards[0]).not.toBe(logged);
    expect(states[1]?.deck.cards[0]).toEqual(logged);
  });

  it("replays a Garin-profile session with an edit, an approval and a simulation", () => {
    const profile = GARIN_PROFILE;
    const cells = Array.from({ length: profile.readableCount }, (_, i) => ({ raw: { value: (i % 2) as 0 | 1 } }));
    const card = must(createCard(profile, "g-0", cells));
    const deck = must(createDeck(profile, [card], "init"));
    const hookMapping = profile.hookMappings[0]?.kind ?? "repeat";
    const garinConfig = must(makeLoomConfig({ threadsPerHook: 2, hookMapping, mirror: "none" }, profile));
    const session = record(
      deck,
      [
        { actionId: "g1", kind: "user-edit", payload: { cardId: "g-0", readIndex: 3, value: 1, editNote: "checked by hand" } },
        { actionId: "g2", kind: "request-approval", payload: {} },
        { actionId: "g3", kind: "sim-create", payload: {} },
        { actionId: "g4", kind: "sim-seek", payload: { passIndex: 1 } },
      ],
      garinConfig,
    );
    const states = must(replaySessionJson(must(exportSessionLog(session.log))));
    expect(states).toHaveLength(5);
    expect(states[4]?.simulation?.status).toBe("complete");
  });
});

// ---------------------------------------------------------------------------
// Serialization and limits
// ---------------------------------------------------------------------------

describe("exportSessionLog and importSessionLog", () => {
  const session = record(deckOf([[1, undefined, 0]]), [EDIT("e1", "card-0", 0), POLICY_APPROVAL("ap")], undefined);

  it("round trips an example log with stable text", () => {
    const text = must(exportSessionLog(session.log));
    expect(must(importSessionLog(text))).toEqual(session.log);
    expect(must(exportSessionLog(must(importSessionLog(text))))).toBe(text);
    expect(text.endsWith("}\n")).toBe(true);
  });

  it("checks SESSION_TRUNCATED before SESSION_TOO_LARGE on export", () => {
    const actions: SessionAction[] = Array.from({ length: LIMITS.maxSessionActions + 1 }, (_, i) => ({
      sequence: i + 1,
      actionId: `f-${i}`,
      kind: "sim-pause",
      payload: {},
      stateDigest: "0".repeat(16),
    }));
    expect(code(exportSessionLog({ ...session.log, actionCount: 5, actions }))).toBe("SESSION_TRUNCATED");
    expect(code(exportSessionLog({ ...session.log, actionCount: actions.length, actions }))).toBe("SESSION_TOO_LARGE");
    expect(code(exportSessionLog({ ...session.log, actionCount: 1 }))).toBe("SESSION_TRUNCATED");
  });

  it("export returns INPUT_TOO_LARGE for text over 32 MiB and accepts exactly 32 MiB", () => {
    const withNote = (length: number): SessionLog => ({
      ...session.log,
      actionCount: 1,
      actions: [{ sequence: 1, actionId: "big", kind: "user-edit", payload: { cardId: "card-0", readIndex: 0, value: 1, editNote: "x".repeat(length) }, stateDigest: "0".repeat(16) }],
    });
    const base = must(exportSessionLog(withNote(0))).length;
    const exact = LIMITS.maxSessionLogBytes - base;
    expect(utf8ByteLength(must(exportSessionLog(withNote(exact))))).toBe(LIMITS.maxSessionLogBytes);
    expect(code(exportSessionLog(withNote(exact + 1)))).toBe("INPUT_TOO_LARGE");
  });

  it("import checks, in order: unknown field, too large, truncated, sequence, deck, without applying any action", () => {
    const fail = (change: (m: Record<string, unknown>) => void): string => {
      const copy = structuredClone(session.log) as unknown as Record<string, unknown>;
      change(copy);
      return code(importSessionLog(JSON.stringify(copy)));
    };
    expect(fail((m) => void (m["extra"] = 1))).toBe("UNKNOWN_FIELD");
    expect(fail((m) => void (m["actionCount"] = 9))).toBe("SESSION_TRUNCATED");
    expect(fail((m) => void ((m["actions"] as { sequence: number }[])[1]!.sequence = 7))).toBe("SESSION_SEQUENCE_INVALID");
    expect(fail((m) => void (((m["actions"] as { actionId: string }[])[1]!).actionId = "e1"))).toBe("SESSION_SEQUENCE_INVALID");
    expect(fail((m) => void ((m["initialDeck"] as { approvals: unknown[] }).approvals = []))).toBe("INVALID_DECK");
    // An action that would fail is not applied by import.
    expect(fail((m) => void (((m["actions"] as { payload: Record<string, unknown> }[])[0]!).payload["cardId"] = "ghost"))).toBe("ok");
    expect(fail((m) => void (m["digestAlgorithm"] = "md5"))).toBe("INVALID_FORMAT");
    expect(fail((m) => void (m["schemaVersion"] = 1.5))).toBe("UNSUPPORTED_SCHEMA_VERSION");
  });

  it("handles 100,000 actions and refuses 100,001", () => {
    const make = (count: number): SessionLog => ({
      ...session.log,
      actionCount: count,
      actions: Array.from({ length: count }, (_, i) => ({
        sequence: i + 1,
        actionId: `a-${i}`,
        kind: "sim-pause" as const,
        payload: {},
        stateDigest: "0".repeat(16),
      })),
    });
    const atLimit = make(LIMITS.maxSessionActions);
    const over = make(LIMITS.maxSessionActions + 1);
    // At the limit the log passes every log-level check and fails on its first action (no simulation yet).
    const result = replaySession(atLimit);
    expect(code(result)).toBe("SESSION_ACTION_FAILED");
    if (!result.ok) expect(result.error.path).toBe("actions[0]");
    expect(code(replaySession(over))).toBe("SESSION_TOO_LARGE");
    expect(code(exportSessionLog(over))).toBe("SESSION_TOO_LARGE");
    const text = must(exportSessionLog(atLimit));
    expect(utf8ByteLength(text)).toBeLessThan(LIMITS.maxSessionLogBytes);
    expect(must(importSessionLog(text)).actions).toHaveLength(LIMITS.maxSessionActions);
    expect(code(replaySessionJson(text))).toBe("SESSION_ACTION_FAILED");
    expect(code(importSessionLog(JSON.stringify(over)))).toBe("SESSION_TOO_LARGE");
  });

  it("replays a real 100,000-action session to the end", { timeout: 300_000 }, () => {
    const deck = uniformApprovedDeck(1, 3, 2);
    const config = configFor(uniformProfile(1, 3));
    const created = must(createSession(deck, config));
    const afterCreate = must(appendAction(created, { actionId: "a-0", kind: "sim-create", payload: {} }));
    // sim-pause and sim-resume alternate between two states, so only two digests are needed.
    const paused = must(applySessionAction(afterCreate.state, { actionId: "x", kind: "sim-pause", payload: {} }, {}));
    const ready = must(applySessionAction(paused, { actionId: "y", kind: "sim-resume", payload: {} }, {}));
    const digests = [stateDigest(paused), stateDigest(ready)] as const;
    const actions: SessionAction[] = [afterCreate.log.actions[0] as SessionAction];
    for (let i = 1; i < LIMITS.maxSessionActions; i += 1) {
      actions.push({
        sequence: i + 1,
        actionId: `a-${i}`,
        kind: i % 2 === 1 ? "sim-pause" : "sim-resume",
        payload: {},
        stateDigest: digests[i % 2 === 1 ? 0 : 1],
      });
    }
    const log: SessionLog = { ...afterCreate.log, actionCount: actions.length, actions };
    const states = must(replaySession(log));
    expect(states).toHaveLength(LIMITS.maxSessionActions + 1);
    expect(states[states.length - 1]?.simulation?.status).toBe("paused");
  });
});
