/**
 * Deck JSON export and import (design.md, "JSON serialization").
 *
 * The file shape is `{ format, schemaVersion, deck, weftColourLayer? }`. `deck` and its cards do not repeat
 * `schemaVersion`; the importer supplies it (Req 7.16). The canonical writer and schema nodes are reused from
 * `canonicalJson.ts` and `schema.ts`, never duplicated here.
 */
import { reportedError, toReported } from "../deck/internal";
import { validateDeck } from "../deck/validate";
import { LIMITS } from "../limits";
import { err, makeError, ok } from "../result";
import type { ReportedError, Result } from "../result";
import type { Deck, WeftColourLayer } from "../types";
import { writeCanonicalJson } from "./canonicalJson";
import { migrateToCurrent } from "./migrate";
import { DECK_FILE_NODE, WEFT_COLOUR_LAYER_NODE, findUnknownFields, walkSchema } from "./schema";

export interface ImportedDeck {
  readonly deck: Deck;
  readonly weftColourLayer?: WeftColourLayer;
  readonly meta: {
    readonly sourceSchemaVersion: number;
    readonly migrations: readonly string[];
    /**
     * True when the imported Deck is currently approved. An imported approval is NOT evidence of review in this
     * session: the UI labels it and offers a fresh review, and execution re-validates regardless (Req 7.18, 8.19).
     */
    readonly approvalImported: boolean;
  };
}

const FORMAT_NAME = "loom-lazarus-deck";
const COLOUR_LAYER_LABEL = "user-supplied colour layer (not stored on punched cards)";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function withoutSchemaVersion(value: object): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...value };
  delete copy["schemaVersion"];
  return copy;
}

/** UTF-8 byte length without allocating the encoded bytes. A lone surrogate counts as 3 (U+FFFD). */
function utf8ByteLength(text: string): number {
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
 * Semantic checks of a colour layer that the shape walk cannot make: label, version, and index sanity.
 * Each check runs only on values of the expected type; anything of another shape is left to the shape walk
 * (`INVALID_FORMAT`).
 */
function colourLayerProblem(layer: unknown): string | undefined {
  if (!isRecord(layer)) return undefined;
  const label = layer["label"];
  if (typeof label === "string" && label !== COLOUR_LAYER_LABEL) return `label must be "${COLOUR_LAYER_LABEL}".`;
  const version = layer["schemaVersion"];
  if (typeof version === "number" && version !== 1) return `schemaVersion ${version} is not 1.`;
  for (const [field, indexKey] of [
    ["passColours", "passIndex"],
    ["warpColours", "warpIndex"],
  ] as const) {
    const entries = layer[field];
    if (!Array.isArray(entries)) continue;
    const seen = new Set<number>();
    for (const entry of entries) {
      const index = isRecord(entry) ? entry[indexKey] : undefined;
      if (typeof index !== "number") continue;
      if (!Number.isInteger(index) || index < 0) return `${field} has ${indexKey} ${index}, not a non-negative integer.`;
      if (seen.has(index)) return `${field} has a duplicate ${indexKey} ${index}.`;
      seen.add(index);
    }
  }
  return undefined;
}

/**
 * Write a Deck as canonical JSON (stable key order, two-space indent, `\n`, no timestamps). `restorationConfidence`
 * is always written and `null` is written as `null`, distinct from `0`. Equal Decks give byte-identical text.
 *
 * Errors, in check order: `INVALID_DECK` (the deck fails `validateDeck`; the report is in the error, Req 12.9),
 * `INVALID_COLOUR_LAYER`, `INVALID_FORMAT` (colour layer of another shape, or a non-finite number).
 */
export function exportDeckJson(
  deck: Deck,
  extras?: { weftColourLayer?: WeftColourLayer },
): Result<string, ReportedError> {
  const valid = validateDeck(deck);
  if (!valid.ok) return valid;
  const layer = extras?.weftColourLayer;
  if (layer !== undefined) {
    const problem = colourLayerProblem(layer);
    if (problem !== undefined) return err(toReported(makeError("INVALID_COLOUR_LAYER", problem, "weftColourLayer")));
    const shape = walkSchema(layer, WEFT_COLOUR_LAYER_NODE, "weftColourLayer");
    const first = shape[0];
    if (first !== undefined) return err(toReported(first));
  }
  const body = withoutSchemaVersion(deck);
  const file: Record<string, unknown> = {
    format: FORMAT_NAME,
    schemaVersion: deck.schemaVersion,
    deck: { ...body, cards: deck.cards.map(withoutSchemaVersion) },
  };
  if (layer !== undefined) file["weftColourLayer"] = layer;
  const written = writeCanonicalJson(file, DECK_FILE_NODE);
  return written.ok ? written : err(toReported(written.error));
}

/**
 * Read a deck file. Returns no partial Deck. Errors, in check order: `INPUT_TOO_LARGE` (over 8 MiB, before parsing),
 * `INVALID_JSON`, `INVALID_FORMAT`, `UNSUPPORTED_SCHEMA_VERSION`, `UNKNOWN_FIELD` (with path), `INVALID_DECK`
 * (with the violation report; a cell without `restorationConfidence` reports `MISSING_REQUIRED_FIELD`).
 *
 * An imported `approved` record is not evidence of review in this session: `meta.approvalImported` says so, and
 * the Deck always passes `validateDeck` first (Req 7.18).
 */
export function importDeckJson(text: string): Result<ImportedDeck, ReportedError> {
  if (utf8ByteLength(text) > LIMITS.maxJsonBytes) {
    return err(toReported(makeError("INPUT_TOO_LARGE", `Limit ${LIMITS.maxJsonBytes} bytes.`)));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : undefined;
    return err(toReported(makeError("INVALID_JSON", detail)));
  }
  if (!isRecord(parsed) || parsed["format"] !== FORMAT_NAME) {
    return err(toReported(makeError("INVALID_FORMAT", `Expected format "${FORMAT_NAME}".`, "format")));
  }
  const migrated = migrateToCurrent(parsed);
  if (!migrated.ok) return err(toReported(migrated.error));
  const file = migrated.value.json as Record<string, unknown>;
  const unknown = findUnknownFields(file, DECK_FILE_NODE)[0];
  if (unknown !== undefined) return err(toReported(unknown));

  // The file carries one top-level schemaVersion; the importer supplies it to the Deck and each Card (Req 7.16).
  // Anything that is not an object or array is passed on unchanged so validateDeck reports it.
  const deckPart = file["deck"];
  let candidate: unknown = deckPart;
  if (isRecord(deckPart)) {
    const cards = deckPart["cards"];
    candidate = {
      ...deckPart,
      schemaVersion: 1,
      cards: Array.isArray(cards) ? cards.map((card) => (isRecord(card) ? { ...card, schemaVersion: 1 } : card)) : cards,
    };
  }
  const valid = validateDeck(candidate);
  if (!valid.ok) {
    // validateDeck already returns the INVALID_DECK wrapper with the report; never a partial Deck.
    return err(valid.error.code === "INVALID_DECK" ? valid.error : reportedError("INVALID_DECK", [valid.error]));
  }
  const deck = valid.value;
  const last = deck.approvals[deck.approvals.length - 1];
  const meta = {
    sourceSchemaVersion: migrated.value.sourceSchemaVersion,
    migrations: migrated.value.applied,
    approvalImported: last?.state === "approved",
  };
  const layer = file["weftColourLayer"];
  return ok(layer === undefined ? { deck, meta } : { deck, weftColourLayer: layer as WeftColourLayer, meta });
}
