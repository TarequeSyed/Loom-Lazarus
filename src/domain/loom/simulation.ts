/**
 * Simulation: pure transitions, no timers (design.md, "Simulation").
 * Replay is `replaySession` in `session/replay.ts`, not here.
 * States are plain data: no functions, classes, Maps or Dates, so `structuredClone` copies them.
 */
import type { PassIndex } from "../brand";
import type { ReportedError, Result } from "../result";
import { err, makeError, ok } from "../result";
import type { Deck, LoomConfiguration } from "../types";
import { SIMULATION_DISCLAIMER } from "./disclaimer";
import { checkPreconditions, computeRow, emptyBuffer, withReport } from "./interpreter";
import type { FabricBuffer, FabricRow, SimulationState } from "./types";

/**
 * Snapshot the deck and return `passIndex` 0, status `ready`, no rows.
 *
 * Errors, in precondition order (every error carries a report, Req 12.14): `INVALID_DECK` (fresh `validateDeck`;
 * an imported or hand-built approval record never authorizes execution without it, Req 8.19),
 * `INVALID_FORMAT` (configuration shape or `profileId` mismatch),
 * `INVALID_THREADS_PER_HOOK`, `HOOK_MAPPING_NOT_CONFIGURED`, `UNSUPPORTED_HOOK_MAPPING`,
 * `MIRROR_NOT_CONFIGURED`, `UNSUPPORTED_MIRROR`, then the interpreter order: `DECK_NOT_APPROVED`,
 * `UNRESOLVED_CELL`, `FABRIC_TOO_LARGE`, `COLOUR_LAYER_OUT_OF_RANGE`, `INVALID_COLOUR_LAYER`.
 */
export function create(deck: Deck, cfg: LoomConfiguration): Result<SimulationState, ReportedError> {
  const plan = checkPreconditions(deck, cfg);
  if (!plan.ok) return plan;
  return ok({
    schemaVersion: 1,
    // Snapshots: a later change to the caller's objects cannot reach the state.
    deck: structuredClone(plan.value.deck),
    config: structuredClone(plan.value.config),
    passIndex: 0 as PassIndex,
    status: "ready",
    fabric: emptyBuffer(plan.value, SIMULATION_DISCLAIMER),
    disclaimer: SIMULATION_DISCLAIMER,
  });
}

function withRows(s: SimulationState, rows: readonly FabricRow[]): SimulationState {
  const passIndex = rows.length as PassIndex;
  const fabric: FabricBuffer = { ...s.fabric, rows };
  return { ...s, passIndex, status: passIndex >= s.fabric.passCount ? "complete" : "running", fabric };
}

/** Rows for passes `[from, to)` appended to `rows`. The deck and config were validated at create. */
function extend(s: SimulationState, rows: FabricRow[], to: number): Result<FabricRow[]> {
  for (let p = rows.length; p < to; p += 1) {
    const row = computeRow(s.deck, s.config, p);
    if (!row.ok) return row;
    rows.push(row.value);
  }
  return ok(rows);
}

/** Append one row. Errors, in check order: `PAUSED` (status paused), `ALREADY_COMPLETE` (status complete). */
export function step(s: SimulationState): Result<SimulationState> {
  if (s.status === "paused") return err(makeError("PAUSED"));
  if (s.status === "complete") return err(makeError("ALREADY_COMPLETE"));
  const rows = extend(s, [...s.fabric.rows], s.fabric.rows.length + 1);
  return rows.ok ? ok(withRows(s, rows.value)) : rows;
}

/** `ready` or `running` becomes `paused`; other statuses are returned unchanged. Never fails. */
export function pause(s: SimulationState): SimulationState {
  return s.status === "ready" || s.status === "running" ? { ...s, status: "paused" } : s;
}

/** `paused` becomes `ready` at passIndex 0, else `running`; other statuses unchanged. Never fails. */
export function resume(s: SimulationState): SimulationState {
  return s.status === "paused" ? { ...s, status: s.passIndex === 0 ? "ready" : "running" } : s;
}

/** Equals `reset` followed by `passIndex` calls to `step`. Error: `SEEK_OUT_OF_RANGE` (not an integer in [0, passCount]). */
export function seek(s: SimulationState, passIndex: number): Result<SimulationState> {
  const count = s.fabric.passCount;
  if (typeof passIndex !== "number" || !Number.isInteger(passIndex) || passIndex < 0 || passIndex > count) {
    return err(makeError("SEEK_OUT_OF_RANGE", `Seek target ${String(passIndex)} is outside 0 to ${count}.`));
  }
  if (passIndex === 0) return ok(reset(s));
  // Rows depend only on the snapshotted deck and config, so rows already rendered are reused.
  const rows = extend(s, s.fabric.rows.slice(0, passIndex), passIndex);
  return rows.ok ? ok(withRows(s, rows.value)) : rows;
}

/** `passIndex` 0, no rows, status `ready`. Never fails. */
export function reset(s: SimulationState): SimulationState {
  return { ...s, passIndex: 0 as PassIndex, status: "ready", fabric: { ...s.fabric, rows: [] } };
}

/**
 * `create` followed by steps to completion.
 *
 * Errors: exactly the codes of `create`, in the same order (`INVALID_DECK` (fresh `validateDeck`, Req 8.19),
 * `INVALID_FORMAT`, `INVALID_THREADS_PER_HOOK`,
 * `HOOK_MAPPING_NOT_CONFIGURED`, `UNSUPPORTED_HOOK_MAPPING`, `MIRROR_NOT_CONFIGURED`, `UNSUPPORTED_MIRROR`,
 * `DECK_NOT_APPROVED`, `UNRESOLVED_CELL`, `FABRIC_TOO_LARGE`, `COLOUR_LAYER_OUT_OF_RANGE`,
 * `INVALID_COLOUR_LAYER`). The stepping loop adds none.
 */
export function runToEnd(deck: Deck, cfg: LoomConfiguration): Result<SimulationState, ReportedError> {
  const created = create(deck, cfg);
  if (!created.ok) return created;
  const s = created.value;
  const rows = extend(s, [], s.fabric.passCount);
  // The preconditions already hold, so a failure here would be a defect, not an expected error.
  return rows.ok ? ok(withRows(s, rows.value)) : err(withReport(rows.error));
}
