/**
 * State digest (design.md, "State_Digest").
 * Implemented in task 14.1.
 * `DIGEST_ALGORITHM` is defined once in `sessionLog.ts` and re-exported here.
 */
import { writeCanonicalJson } from "../io/canonicalJson";
import { DECK_NODE, FABRIC_BUFFER_NODE, LOOM_CONFIGURATION_NODE, objectNode } from "../io/schema";
import type { Deck } from "../types";
import type { SimulationState } from "../loom/types";
import type { SessionState } from "./sessionLog";

export { DIGEST_ALGORITHM } from "./sessionLog";

/**
 * Digest form of a simulation: the persisted `SimulationState` keys with `deck` replaced by `deckDigest` (Req 15.23).
 * `SIMULATION_STATE_NODE` in `io/schema.ts` is left as it is: the persisted state keeps the full deck snapshot.
 */
const SIMULATION_DIGEST_NODE = objectNode(
  ["schemaVersion", "deckDigest", "config", "passIndex", "status", "fabric", "disclaimer"] as const,
  { children: { config: LOOM_CONFIGURATION_NODE, fabric: FABRIC_BUFFER_NODE } },
);

/** Exported for the test that compares the assembled digest text with the whole-value write. */
export const DIGEST_STATE_NODE = objectNode(["deck", "simulation"] as const, {
  optional: ["simulation"],
  children: { deck: DECK_NODE, simulation: SIMULATION_DIGEST_NODE },
});

// FNV-1a 64-bit: offset basis 0xcbf29ce484222325, prime 0x100000001b3 (2^40 + 435).
const OFFSET_HIGH = 0xcbf29ce4;
const OFFSET_LOW = 0x84222325;
const TWO_32 = 4294967296;
const PRIME_LOW = 435;

/** UTF-8 byte length without allocating the encoded bytes. A lone surrogate counts as 3 (U+FFFD). */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * 64-bit FNV-1a over the UTF-8 bytes of `text`, as 16 lowercase hex characters. It works on two 32-bit halves
 * (no BigInt) and feeds each UTF-8 byte without building the encoded array. A lone surrogate is hashed as U+FFFD,
 * as `TextEncoder` encodes it. Non-cryptographic.
 */
export function fnv1a64Hex(text: string): string {
  return hex(fnvUpdate({ high: OFFSET_HIGH, low: OFFSET_LOW }, text));
}

/** The two 32-bit halves of a running FNV-1a 64 hash. */
interface FnvState {
  readonly high: number;
  readonly low: number;
}

/** Continue a running hash over the UTF-8 bytes of `text`. Pure: returns a new state. */
function fnvUpdate(start: FnvState, text: string): FnvState {
  let high = start.high;
  let low = start.low;
  const feed = (byte: number): void => {
    low = (low ^ byte) >>> 0;
    // (high, low) * (2^40 + 435) mod 2^64.
    const product = low * PRIME_LOW;
    const newLow = product % TWO_32;
    const carry = (product - newLow) / TWO_32;
    high = (high * PRIME_LOW + carry + ((low << 8) >>> 0)) % TWO_32;
    low = newLow;
  };
  for (let index = 0; index < text.length; index += 1) {
    let code = text.charCodeAt(index);
    if (code < 0x80) {
      // ASCII fast path: the same arithmetic as `feed`, without a call per byte.
      low = (low ^ code) >>> 0;
      const product = low * PRIME_LOW;
      const newLow = product % TWO_32;
      high = (high * PRIME_LOW + (product - newLow) / TWO_32 + ((low << 8) >>> 0)) % TWO_32;
      low = newLow;
      continue;
    }
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      } else code = 0xfffd;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      code = 0xfffd;
    }
    if (code < 0x80) {
      feed(code);
    } else if (code < 0x800) {
      feed(0xc0 | (code >> 6));
      feed(0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      feed(0xe0 | (code >> 12));
      feed(0x80 | ((code >> 6) & 0x3f));
      feed(0x80 | (code & 0x3f));
    } else {
      feed(0xf0 | (code >> 18));
      feed(0x80 | ((code >> 12) & 0x3f));
      feed(0x80 | ((code >> 6) & 0x3f));
      feed(0x80 | (code & 0x3f));
    }
  }
  return { high, low };
}

/**
 * 64-bit FNV-1a over the UTF-8 bytes of the canonical JSON of `{ deck, simulation? }`, as 16 lowercase hex
 * characters. Digest form: in the digested `simulation`, the deck is replaced by its `deckDigest`; the persisted
 * `SimulationState` keeps the full deck. The digest input is the canonical writer's output including its trailing
 * `\n`. A `null` confidence and a `0` confidence give different digests. This is a corruption check, not
 * tamper protection. Never fails: no `Result`, no error codes.
 */
export function stateDigest(state: SessionState): string {
  const composed = composeDigest(state);
  if (composed !== undefined) return composed;
  // The canonical writer refuses a part of the state: digest the first refusal (code and path) instead.
  const parts: [unknown, typeof DECK_NODE | typeof SIMULATION_DIGEST_NODE][] = [[state.deck, DECK_NODE]];
  if (state.simulation !== undefined) {
    parts.push([state.simulation.deck, DECK_NODE]);
    parts.push([{ ...withoutDeck(state.simulation), deckDigest: "" }, SIMULATION_DIGEST_NODE]);
  }
  for (const [value, node] of parts) {
    const written = writeCanonicalJson(value, node);
    if (!written.ok) return unwritable(written.error);
  }
  return unwritable({ code: "UNWRITABLE" });
}

function withoutDeck(simulation: SimulationState): Omit<SimulationState, "deck"> {
  const { deck: _snapshot, ...rest } = simulation;
  return rest;
}

/** Canonical text of a Deck at depth 0 and indented to depth 1, cached per Deck object (Decks are immutable). */
interface DeckText {
  readonly text: string;
  readonly indented: string;
  /** Digest of `text`, the `deckDigest` of a simulation snapshot. */
  readonly digest: string;
  /** Hash state after the digest text prefix `{\n  "deck": <indented>`, resumed for every state that shares the Deck. */
  readonly prefix: FnvState;
}
const deckTexts = new WeakMap<Deck, DeckText | null>();

function deckText(deck: Deck): DeckText | undefined {
  const cached = deckTexts.get(deck);
  if (cached !== undefined) return cached ?? undefined;
  const written = writeCanonicalJson(deck, DECK_NODE);
  // A canonical text holds no raw newline inside a string (JSON escapes it), so indenting every line is exact.
  const indented = written.ok ? written.value.slice(0, -1).replaceAll("\n", "\n  ") : "";
  const entry = written.ok
    ? {
        text: written.value,
        indented,
        digest: fnv1a64Hex(written.value),
        prefix: fnvUpdate({ high: OFFSET_HIGH, low: OFFSET_LOW }, `{\n  "deck": ${indented}`),
      }
    : null;
  deckTexts.set(deck, entry);
  return entry ?? undefined;
}

/**
 * The digest of `{ deck, simulation? }` in digest form. The hash runs over the same bytes as the whole-value write
 * `writeCanonicalJson(value, DIGEST_STATE_NODE)` (a test checks this), but the Deck part is assembled from its cached
 * text and its cached hash state, so a state that shares its Deck with the previous one only hashes the rest.
 * Undefined when a part is unwritable.
 */
function composeDigest(state: SessionState): string | undefined {
  const deck = deckText(state.deck);
  if (deck === undefined) return undefined;
  const { simulation } = state;
  if (simulation === undefined) return hex(fnvUpdate(deck.prefix, "\n}\n"));
  const snapshot = deckText(simulation.deck);
  if (snapshot === undefined) return undefined;
  const written = writeCanonicalJson({ ...withoutDeck(simulation), deckDigest: snapshot.digest }, SIMULATION_DIGEST_NODE);
  if (!written.ok) return undefined;
  return hex(fnvUpdate(deck.prefix, `,\n  "simulation": ${written.value.slice(0, -1).replaceAll("\n", "\n  ")}\n}\n`));
}

function hex(hash: FnvState): string {
  return hash.high.toString(16).padStart(8, "0") + hash.low.toString(16).padStart(8, "0");
}

/**
 * A state the canonical writer refuses (for example a non-finite number that no library operation produces) still
 * gets a deterministic digest, so `stateDigest` never throws. The preimage starts with `!`, which no canonical text
 * does, so it differs from the preimage of any writable state.
 */
function unwritable(error: { readonly code: string; readonly path?: string }): string {
  return fnv1a64Hex(`!${error.code}@${error.path ?? ""}`);
}
