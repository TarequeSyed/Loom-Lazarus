/**
 * Session log JSON export and import (design.md, "Session log schema").
 * Implemented in task 14.4. The log-level checks shared with replay (`checkSessionLog`) live here.
 */
import { validateDeck } from "../deck/validate";
import { toReported } from "../deck/internal";
import { writeCanonicalJson } from "../io/canonicalJson";
import { SESSION_LOG_NODE, findUnknownFields } from "../io/schema";
import { LIMITS, SUPPORTED_SCHEMA_VERSIONS } from "../limits";
import { err, makeError, ok } from "../result";
import type { ReportedError, Result } from "../result";
import { DIGEST_ALGORITHM, utf8ByteLength } from "./digest";
import type { SessionLog } from "./sessionLog";

const FORMAT_NAME = "loom-lazarus-session";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Write a log as canonical JSON. export, import, export gives identical text.
 *
 * Errors, in check order: `SESSION_TRUNCATED` (actionCount differs from actions.length), `SESSION_TOO_LARGE`,
 * `INPUT_TOO_LARGE` (written text over 32 MiB).
 */
export function exportSessionLog(log: SessionLog): Result<string> {
  const present = log.actions.length;
  if (log.actionCount !== present) {
    return err(makeError("SESSION_TRUNCATED", `Declared ${log.actionCount} actions, present ${present}.`, "actionCount"));
  }
  if (present > LIMITS.maxSessionActions) {
    return err(makeError("SESSION_TOO_LARGE", `${present} actions; limit ${LIMITS.maxSessionActions}.`, "actions"));
  }
  // A log that does not match the schema (a type violation the compiler would have caught) returns the writer's
  // error unchanged. No code of this function's table covers it, and a crash would be worse.
  const written = writeCanonicalJson(log, SESSION_LOG_NODE);
  if (!written.ok) return written;
  if (utf8ByteLength(written.value) > LIMITS.maxSessionLogBytes) {
    return err(makeError("INPUT_TOO_LARGE", `Limit ${LIMITS.maxSessionLogBytes} bytes.`));
  }
  return written;
}

/**
 * Size check and `JSON.parse`, the first two steps of both `importSessionLog` and `replaySessionJson`.
 * Errors: `INPUT_TOO_LARGE` (over 32 MiB, before parsing), `INVALID_JSON` (including truncated text).
 */
export function parseSessionText(text: string): Result<unknown, ReportedError> {
  if (utf8ByteLength(text) > LIMITS.maxSessionLogBytes) {
    return err(toReported(makeError("INPUT_TOO_LARGE", `Limit ${LIMITS.maxSessionLogBytes} bytes.`)));
  }
  try {
    return ok(JSON.parse(text) as unknown);
  } catch (cause) {
    return err(toReported(makeError("INVALID_JSON", cause instanceof Error ? cause.message : undefined)));
  }
}

/**
 * The log-level checks of Req 15, in the order of the replay algorithm, without applying any action:
 * `INVALID_FORMAT` (format or digest algorithm unknown, or a value that is not a log), `UNSUPPORTED_SCHEMA_VERSION`,
 * `UNKNOWN_FIELD` (path), `SESSION_TOO_LARGE`, `SESSION_TRUNCATED`, `SESSION_SEQUENCE_INVALID`, `INVALID_DECK`
 * (the initial deck fails `validateDeck`; the violation report is in the error).
 *
 * The input is untrusted, so it is typed `unknown`. On success the same value is returned as a `SessionLog`. Per
 * action fields other than `sequence` and `actionId` are checked later, one action at a time, by replay.
 * Paths of per-action errors are `actions[i]`.
 */
export function checkSessionLog(value: unknown): Result<SessionLog, ReportedError> {
  const fail = (code: Parameters<typeof makeError>[0], detail: string, path?: string): Result<never, ReportedError> =>
    err(toReported(makeError(code, detail, path)));
  if (!isRecord(value)) return fail("INVALID_FORMAT", "Expected a session log object.");
  if (value["format"] !== FORMAT_NAME) return fail("INVALID_FORMAT", `Expected format "${FORMAT_NAME}".`, "format");
  if (value["digestAlgorithm"] !== DIGEST_ALGORITHM) {
    return fail("INVALID_FORMAT", `Expected digestAlgorithm "${DIGEST_ALGORITHM}".`, "digestAlgorithm");
  }
  const version = value["schemaVersion"];
  if (typeof version !== "number" || !Number.isInteger(version) || !SUPPORTED_SCHEMA_VERSIONS.includes(version)) {
    return fail(
      "UNSUPPORTED_SCHEMA_VERSION",
      `Supplied schemaVersion ${JSON.stringify(version) ?? "(absent)"}; supported: ${SUPPORTED_SCHEMA_VERSIONS.join(", ")}.`,
      "schemaVersion",
    );
  }
  const unknown = findUnknownFields(value, SESSION_LOG_NODE)[0];
  if (unknown !== undefined) return err(toReported(unknown));
  const actions = value["actions"];
  if (!Array.isArray(actions)) return fail("INVALID_FORMAT", "Expected an array of actions.", "actions");
  if (actions.length > LIMITS.maxSessionActions) {
    return fail("SESSION_TOO_LARGE", `${actions.length} actions; limit ${LIMITS.maxSessionActions}.`, "actions");
  }
  if (value["actionCount"] !== actions.length) {
    return fail(
      "SESSION_TRUNCATED",
      `Declared ${JSON.stringify(value["actionCount"]) ?? "(absent)"} actions, present ${actions.length}.`,
      "actionCount",
    );
  }
  const seen = new Set<string>();
  for (let index = 0; index < actions.length; index += 1) {
    const action: unknown = actions[index];
    const path = `actions[${index}]`;
    if (!isRecord(action)) return fail("SESSION_SEQUENCE_INVALID", "The action is not an object.", path);
    if (action["sequence"] !== index + 1) {
      return fail("SESSION_SEQUENCE_INVALID", `Expected sequence ${index + 1}, found ${JSON.stringify(action["sequence"]) ?? "(absent)"}.`, path);
    }
    const id = action["actionId"];
    if (typeof id !== "string" || id.length === 0) return fail("SESSION_SEQUENCE_INVALID", "The action id is not a non-empty string.", path);
    if (seen.has(id)) return fail("SESSION_SEQUENCE_INVALID", `Duplicate action id "${id}".`, path);
    seen.add(id);
  }
  const deck = validateDeck(value["initialDeck"]);
  if (!deck.ok) return deck;
  return ok(value as unknown as SessionLog);
}

/**
 * Parse and structurally validate a log. It runs the `replaySessionJson` check order up to and including
 * `UNKNOWN_FIELD`, then the log-level checks, without applying any action. Errors, in check order:
 * `INPUT_TOO_LARGE` (over 32 MiB), `INVALID_JSON`, `INVALID_FORMAT`, `UNSUPPORTED_SCHEMA_VERSION`,
 * `UNKNOWN_FIELD` (path), `SESSION_TOO_LARGE`, `SESSION_TRUNCATED`, `SESSION_SEQUENCE_INVALID`, `INVALID_DECK`.
 */
export function importSessionLog(text: string): Result<SessionLog, ReportedError> {
  const parsed = parseSessionText(text);
  if (!parsed.ok) return parsed;
  return checkSessionLog(parsed.value);
}
