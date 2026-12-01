/**
 * Session recording (design.md, "Session log and deterministic replay").
 * Implemented in task 14.3.
 */
import { toReported } from "../deck/internal";
import { validateDeck } from "../deck/validate";
import { LIMITS } from "../limits";
import { validateLoomConfig } from "../loom/config";
import { err, makeError, ok } from "../result";
import type { ReportedError, Result } from "../result";
import type { Deck, LoomConfiguration } from "../types";
import { applySessionAction } from "./apply";
import { stateDigest } from "./digest";
import { DIGEST_ALGORITHM } from "./sessionLog";
import type { SessionAction, SessionActionInput, SessionLog, SessionState } from "./sessionLog";

export interface RecordingSession {
  readonly log: SessionLog;
  /** State after the last action. */
  readonly state: SessionState;
}

/**
 * Start a recording with `actionCount` 0. The deck is validated first (Req 15.17).
 *
 * Errors, in check order: `INVALID_DECK` (the violation report is in the error, Req 12.9), then, when `config` is
 * supplied, the `validateLoomConfig` codes (`INVALID_FORMAT` for a wrong shape or `profileId` mismatch first, then
 * `INVALID_THREADS_PER_HOOK`, `HOOK_MAPPING_NOT_CONFIGURED`, `UNSUPPORTED_HOOK_MAPPING`, `MIRROR_NOT_CONFIGURED`,
 * `UNSUPPORTED_MIRROR`).
 */
export function createSession(
  deck: Deck,
  config?: LoomConfiguration,
): Result<RecordingSession, ReportedError> {
  const valid = validateDeck(deck);
  if (!valid.ok) return valid;
  const base = { format: "loom-lazarus-session", schemaVersion: 1, digestAlgorithm: DIGEST_ALGORITHM, initialDeck: deck } as const;
  let log: SessionLog;
  if (config === undefined) {
    log = { ...base, actionCount: 0, actions: [] };
  } else {
    const checked = validateLoomConfig(config, deck.profile);
    if (!checked.ok) return err(toReported(checked.error));
    log = { ...base, initialLoomConfiguration: checked.value, actionCount: 0, actions: [] };
  }
  return ok({ log, state: { deck } });
}

/**
 * Apply one action through `applySessionAction`, assign sequence = actionCount + 1, record the state digest and
 * increment `actionCount`. On failure the failed action's error is returned and the log is unchanged.
 *
 * Errors: `DUPLICATE_ACTION_ID` (actionId already in the log), `SESSION_TOO_LARGE` (over 100,000 actions), then every
 * error `applySessionAction` can return.
 */
export function appendAction(s: RecordingSession, input: SessionActionInput): Result<RecordingSession> {
  const { log } = s;
  // shortcut: a linear scan and a copy of the action list per call, O(n) per append. Fine at the 100,000 action
  // limit for an interactive recorder; upgrade to a persistent id set if a bulk loader needs it.
  if (log.actions.some((action) => action.actionId === input.actionId)) {
    return err(makeError("DUPLICATE_ACTION_ID", `Action id "${String(input.actionId)}" is already in the log.`));
  }
  if (log.actions.length >= LIMITS.maxSessionActions) {
    return err(makeError("SESSION_TOO_LARGE", `The log already holds ${log.actions.length} actions; limit ${LIMITS.maxSessionActions}.`));
  }
  const context = log.initialLoomConfiguration === undefined ? {} : { initialLoomConfiguration: log.initialLoomConfiguration };
  const applied = applySessionAction(s.state, input, context);
  if (!applied.ok) return applied;
  const action: SessionAction = {
    sequence: log.actionCount + 1,
    actionId: input.actionId,
    kind: input.kind,
    // A copy, so a later change to the caller's payload cannot change the recorded log.
    payload: structuredClone(input.payload),
    stateDigest: stateDigest(applied.value),
  };
  return ok({
    log: { ...log, actionCount: log.actionCount + 1, actions: [...log.actions, action] },
    state: applied.value,
  });
}
