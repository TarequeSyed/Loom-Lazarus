/**
 * Deterministic replay (design.md, "Replay algorithm and failure order").
 * Implemented in task 14.5.
 * Replay never returns a partial sequence and never modifies the input log.
 */
import { toReported } from "../deck/internal";
import { LIMITS } from "../limits";
import { err, makeError, ok } from "../result";
import type { DomainError, ReportedError, Result } from "../result";
import { applySessionAction } from "./apply";
import { stateDigest } from "./digest";
import { checkSessionLog, parseSessionText } from "./serialize";
import type { SessionLog, SessionLogContext, SessionState } from "./sessionLog";

/** The action path used by every per-action error: `actions[i]`. */
function actionPath(index: number): string {
  return `actions[${index}]`;
}

/**
 * An action that returned an error becomes `SESSION_ACTION_FAILED`. The message names the underlying code, and
 * `report.violations[0]` is that underlying error (code and message) at the action path, followed by the
 * underlying report when it had one (for example the `INVALID_DECK` violations of an approval).
 */
function failedAction(underlying: DomainError, index: number): ReportedError {
  const path = actionPath(index);
  const { report, ...own } = underlying as DomainError & { report?: ReportedError["report"] };
  const head: DomainError = { ...own, path };
  const violations = [head, ...(report?.violations ?? [])];
  return {
    ...makeError("SESSION_ACTION_FAILED", `Underlying code ${underlying.code}. ${underlying.message}`, path),
    report: {
      violations: violations.slice(0, LIMITS.maxViolations),
      totalViolations: 1 + (report?.totalViolations ?? 0),
    },
  };
}

/**
 * Replay a log. Returns the initial state followed by one state per action.
 *
 * Errors, in check order: `INVALID_FORMAT` (format or digest algorithm unknown), `UNSUPPORTED_SCHEMA_VERSION`,
 * `UNKNOWN_FIELD` (path), `SESSION_TOO_LARGE` (over 100,000 actions), `SESSION_TRUNCATED` (actionCount differs from
 * actions.length), `SESSION_SEQUENCE_INVALID` (sequence not 1..n or duplicate actionId), `INVALID_DECK` (the initial
 * deck fails validation), then per action: `SESSION_ACTION_INVALID`, `SESSION_ACTION_FAILED` (with the underlying
 * code), `SESSION_DIGEST_MISMATCH` (path of the first mismatching action).
 */
export function replaySession(log: SessionLog): Result<readonly SessionState[], ReportedError> {
  const checked = checkSessionLog(log);
  if (!checked.ok) return checked;
  // The first state is a copy, so the returned states never share an object with the caller's log.
  const first: SessionState = { deck: structuredClone(log.initialDeck) };
  const states: SessionState[] = [first];
  const context: SessionLogContext =
    log.initialLoomConfiguration === undefined ? {} : { initialLoomConfiguration: log.initialLoomConfiguration };
  let previous = first;
  for (let index = 0; index < log.actions.length; index += 1) {
    const action = log.actions[index];
    if (action === undefined) continue;
    const applied = applySessionAction(
      previous,
      { actionId: action.actionId, kind: action.kind, payload: action.payload },
      context,
    );
    if (!applied.ok) {
      const code = applied.error.code;
      if (code === "SESSION_ACTION_INVALID") {
        return err(toReported(makeError("SESSION_ACTION_INVALID", applied.error.message, actionPath(index))));
      }
      return err(failedAction(applied.error, index));
    }
    const digest = stateDigest(applied.value);
    if (digest !== action.stateDigest) {
      return err(
        toReported(
          makeError(
            "SESSION_DIGEST_MISMATCH",
            `Recorded ${JSON.stringify(action.stateDigest) ?? "(absent)"}, computed "${digest}".`,
            actionPath(index),
          ),
        ),
      );
    }
    states.push(applied.value);
    previous = applied.value;
  }
  return ok(states);
}

/**
 * Parse then replay.
 *
 * Errors, in check order: `INPUT_TOO_LARGE` (over 32 MiB, before parsing), `INVALID_JSON` (including truncated
 * text), then every error `replaySession` can return.
 */
export function replaySessionJson(text: string): Result<readonly SessionState[], ReportedError> {
  const parsed = parseSessionText(text);
  if (!parsed.ok) return parsed;
  return replaySession(parsed.value as SessionLog);
}
