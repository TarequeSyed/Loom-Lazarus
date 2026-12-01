/**
 * The single session action dispatcher, used by both `appendAction` and replay (Req 15.5).
 * Implemented in task 14.2.
 */
import { undoEdit, userEdit, setInferred, withdrawInference } from "../card/edit";
import { requestApproval, revokeApproval } from "../deck/approval";
import { duplicateCard, insertCard, removeCard, reorderCards } from "../deck/deck";
import { CARD_NODE, EVIDENCE_NODE, LOOM_CONFIGURATION_NODE, findUnknownFields, walkSchema } from "../io/schema";
import { create, pause, reset, resume, seek, step } from "../loom/simulation";
import { err, makeError, ok } from "../result";
import type { Result } from "../result";
import type { Bit, Card, Deck, Evidence, LoomConfiguration } from "../types";
import type { SessionActionInput, SessionLogContext, SessionState } from "./sessionLog";

type PayloadRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is PayloadRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBit(value: unknown): value is Bit {
  return value === 0 || value === 1;
}

/** Keys that are present with a value other than `undefined` (JSON cannot hold `undefined`, so it means absent). */
function presentKeys(payload: PayloadRecord): string[] {
  return Object.keys(payload).filter((key) => payload[key] !== undefined);
}

/**
 * One check per kind: exact key set (required keys, listed optional keys, nothing else) and the JSON type of each
 * value. Returns the first problem, or undefined. Range and meaning checks (a missing card, an index out of range,
 * a confidence outside [0, 1]) belong to the deck function that the action calls, so they keep their own codes.
 */
function payloadProblem(kind: string, payload: unknown): string | undefined {
  if (!isRecord(payload)) return "The payload must be an object.";
  const keys = presentKeys(payload);
  const shape = (required: readonly string[], optional: readonly string[] = []): string | undefined => {
    for (const key of required) if (!keys.includes(key)) return `Missing payload field "${key}".`;
    for (const key of keys) if (!required.includes(key) && !optional.includes(key)) return `Unknown payload field "${key}".`;
    return undefined;
  };
  const isString = (key: string): boolean => typeof payload[key] === "string";
  const isNumber = (key: string): boolean => typeof payload[key] === "number";
  const wrong = (key: string, expected: string): string => `Payload field "${key}" must be ${expected}.`;
  switch (kind) {
    case "user-edit":
      return (
        shape(["cardId", "readIndex", "value", "editNote"]) ??
        (!isString("cardId") ? wrong("cardId", "a string") : undefined) ??
        (!isNumber("readIndex") ? wrong("readIndex", "a number") : undefined) ??
        (!isBit(payload["value"]) ? wrong("value", "0 or 1") : undefined) ??
        (!isString("editNote") ? wrong("editNote", "a string") : undefined)
      );
    case "undo-edit":
    case "withdraw-inference":
      return (
        shape(["cardId", "readIndex"]) ??
        (!isString("cardId") ? wrong("cardId", "a string") : undefined) ??
        (!isNumber("readIndex") ? wrong("readIndex", "a number") : undefined)
      );
    case "set-inferred": {
      const evidence = payload["evidence"];
      return (
        shape(["cardId", "readIndex", "provenance", "confidence", "evidence"], ["value"]) ??
        (!isString("cardId") ? wrong("cardId", "a string") : undefined) ??
        (!isNumber("readIndex") ? wrong("readIndex", "a number") : undefined) ??
        (!isString("provenance") ? wrong("provenance", "a string") : undefined) ??
        (payload["value"] !== undefined && !isBit(payload["value"]) ? wrong("value", "0 or 1") : undefined) ??
        (!isNumber("confidence") ? wrong("confidence", "a number") : undefined) ??
        (!isRecord(evidence) || typeof evidence["text"] !== "string" || walkSchema(evidence, EVIDENCE_NODE).length > 0
          ? wrong("evidence", "an Evidence object")
          : undefined)
      );
    }
    case "request-approval": {
      const problem = shape([], ["policy"]);
      if (problem !== undefined || payload["policy"] === undefined) return problem;
      const policy = payload["policy"];
      if (!isRecord(policy)) return wrong("policy", "an object");
      const policyKeys = presentKeys(policy);
      if (policyKeys.length !== 2 || policy["ambiguousAs"] !== "down" || typeof policy["note"] !== "string") {
        return wrong("policy", 'an object with ambiguousAs "down" and a string note');
      }
      return undefined;
    }
    case "revoke-approval":
    case "sim-step":
    case "sim-pause":
    case "sim-resume":
    case "sim-reset":
      return shape([]);
    case "reorder-cards":
      return (
        shape(["order"]) ??
        (!Array.isArray(payload["order"]) || payload["order"].some((id) => typeof id !== "string")
          ? wrong("order", "an array of strings")
          : undefined)
      );
    case "insert-card":
      return (
        shape(["card", "at"]) ??
        (walkSchema(payload["card"], CARD_NODE).length > 0 ? wrong("card", "a Card") : undefined) ??
        (!isNumber("at") ? wrong("at", "a number") : undefined)
      );
    case "remove-card":
      return shape(["cardId"]) ?? (!isString("cardId") ? wrong("cardId", "a string") : undefined);
    case "duplicate-card":
      return (
        shape(["cardId", "newCardId"]) ??
        (!isString("cardId") ? wrong("cardId", "a string") : undefined) ??
        (!isString("newCardId") ? wrong("newCardId", "a string") : undefined)
      );
    case "sim-create": {
      const problem = shape([], ["loomConfiguration"]);
      if (problem !== undefined || payload["loomConfiguration"] === undefined) return problem;
      const config = payload["loomConfiguration"];
      // Only the object shape and unknown fields are checked here. A missing hook mapping or an unsupported mirror
      // keeps its own code from `create`.
      if (!isRecord(config) || findUnknownFields(config, LOOM_CONFIGURATION_NODE).length > 0) {
        return wrong("loomConfiguration", "a loom configuration object");
      }
      return undefined;
    }
    case "sim-seek":
      return shape(["passIndex"]) ?? (!isNumber("passIndex") ? wrong("passIndex", "a number") : undefined);
    default:
      return `Unknown action kind "${kind}".`;
  }
}

function invalid(detail: string): Result<never> {
  return err(makeError("SESSION_ACTION_INVALID", detail));
}

function failed(detail: string): Result<never> {
  return err(makeError("SESSION_ACTION_FAILED", detail));
}

/** A deck operation's result as a state result. An error is returned unchanged. */
function withDeck(state: SessionState, result: Result<Deck>): Result<SessionState> {
  return result.ok ? ok({ ...state, deck: result.value }) : result;
}

/**
 * Validate the payload shape of one action and apply it through the same pure functions that produced it
 * (`userEdit`, `undoEdit`, `setInferred`, `withdrawInference`, approval, structure operations, simulation
 * transitions). The Session_Action's `actionId` is the Action_Id passed to the deck function.
 *
 * Errors: `SESSION_ACTION_INVALID` (unknown kind or bad payload, checked first), then for a failing deck or
 * simulation operation the underlying error is returned unchanged (`UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE`,
 * `DUPLICATE_ACTION_ID`, `INVALID_EDIT`, `NOTHING_TO_UNDO`, `NOTHING_TO_WITHDRAW`, ...). A simulation action before
 * `sim-create`, or `sim-create` with no configuration, returns `SESSION_ACTION_FAILED`. Replay wraps underlying
 * failures as `SESSION_ACTION_FAILED` with the path and underlying code.
 */
export function applySessionAction(
  state: SessionState,
  input: SessionActionInput,
  log: SessionLogContext,
): Result<SessionState> {
  const actionId = input.actionId;
  if (typeof actionId !== "string" || actionId.length === 0) return invalid("The action id must be a non-empty string.");
  const problem = payloadProblem(input.kind, input.payload);
  if (problem !== undefined) return invalid(problem);
  // `payloadProblem` has checked the shape of the payload for this kind. The casts below rely on that.
  const p = input.payload as unknown as PayloadRecord;
  const deck = state.deck;
  switch (input.kind) {
    case "user-edit":
      return withDeck(
        state,
        userEdit(deck, {
          cardId: p["cardId"] as string,
          readIndex: p["readIndex"] as number,
          value: p["value"] as Bit,
          editNote: p["editNote"] as string,
          actionId,
        }),
      );
    case "undo-edit":
      return withDeck(state, undoEdit(deck, { cardId: p["cardId"] as string, readIndex: p["readIndex"] as number, actionId }));
    case "set-inferred": {
      const base = {
        cardId: p["cardId"] as string,
        readIndex: p["readIndex"] as number,
        actionId,
        provenance: p["provenance"] as string,
        confidence: p["confidence"] as number,
        // A copy, so the Deck never shares an object with the caller's payload.
        evidence: structuredClone(p["evidence"]) as Evidence,
      };
      return withDeck(state, setInferred(deck, p["value"] === undefined ? base : { ...base, value: p["value"] as Bit }));
    }
    case "withdraw-inference":
      return withDeck(
        state,
        withdrawInference(deck, { cardId: p["cardId"] as string, readIndex: p["readIndex"] as number, actionId }),
      );
    case "request-approval": {
      const policy = p["policy"] as { ambiguousAs: "down"; note: string } | undefined;
      return withDeck(
        state,
        requestApproval(deck, policy === undefined ? { actionId } : { actionId, policy: { ambiguousAs: "down", note: policy.note } }),
      );
    }
    case "revoke-approval":
      return withDeck(state, revokeApproval(deck, { actionId }));
    case "reorder-cards":
      return withDeck(state, reorderCards(deck, p["order"] as readonly string[], actionId));
    case "insert-card":
      return withDeck(state, insertCard(deck, structuredClone(p["card"]) as Card, p["at"] as number, actionId));
    case "remove-card":
      return withDeck(state, removeCard(deck, p["cardId"] as string, actionId));
    case "duplicate-card":
      return withDeck(state, duplicateCard(deck, p["cardId"] as string, p["newCardId"] as string, actionId));
    case "sim-create": {
      const config = (p["loomConfiguration"] as LoomConfiguration | undefined) ?? log.initialLoomConfiguration;
      if (config === undefined) return failed("sim-create has no loom configuration in the payload or the log.");
      const created = create(deck, config);
      return created.ok ? ok({ deck, simulation: created.value }) : created;
    }
    case "sim-step":
    case "sim-pause":
    case "sim-resume":
    case "sim-seek":
    case "sim-reset": {
      const simulation = state.simulation;
      if (simulation === undefined) return failed(`${input.kind} before sim-create: the session has no simulation.`);
      if (input.kind === "sim-pause") return ok({ deck, simulation: pause(simulation) });
      if (input.kind === "sim-resume") return ok({ deck, simulation: resume(simulation) });
      if (input.kind === "sim-reset") return ok({ deck, simulation: reset(simulation) });
      const next = input.kind === "sim-step" ? step(simulation) : seek(simulation, p["passIndex"] as number);
      return next.ok ? ok({ deck, simulation: next.value }) : next;
    }
    default:
      return invalid(`Unknown action kind "${String(input.kind)}".`);
  }
}
