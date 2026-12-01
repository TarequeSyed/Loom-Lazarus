/**
 * Domain benchmark (task 16.4, Req 8.11, 14.10, 15.12). Run with `npm run bench:domain`.
 *
 * Times three operations and prints the measurements with their inputs. It asserts no threshold
 * and makes no performance claim; quote a number only from a recorded run, with the printed context.
 *
 * Options: --repeat <n> (default 3), --export-cards <n> (default 10000).
 */
import { performance } from "node:perf_hooks";
import os from "node:os";
import {
  GARIN_PROFILE,
  appendAction,
  applySessionAction,
  bitmapToDeck,
  createSession,
  exportDeckJson,
  makeLoomConfig,
  replaySession,
  requestApproval,
  runToEnd,
  stateDigest,
} from "../src/domain/index";
import type { ActionId, Bitmap, Deck, LoomConfiguration, SessionAction, SessionLog } from "../src/domain/index";

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  const raw = i >= 0 ? process.argv[i + 1] : undefined;
  const n = raw === undefined ? fallback : Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a positive integer`);
  return n;
}

function must<T>(r: { readonly ok: boolean; readonly value?: T; readonly error?: { readonly code: string; readonly message: string } }, what: string): T {
  if (!r.ok) throw new Error(`${what} failed: ${r.error?.code} ${r.error?.message}`);
  return r.value as T;
}

/** Deterministic bitmap: no randomness, so every run measures the same input. */
function bitmap(rows: number, width: number): Bitmap {
  return Array.from({ length: rows }, (_, r) => Array.from({ length: width }, (_, c) => ((r * 31 + c * 7) % 5 === 0 ? 1 : 0)));
}

function approvedGarinDeck(cards: number): Deck {
  const deck = must(bitmapToDeck(bitmap(cards, GARIN_PROFILE.readableCount), GARIN_PROFILE, { cardIdPrefix: "bench", actionId: "init" as ActionId }), "bitmapToDeck");
  return must(requestApproval(deck, { actionId: "approve" as ActionId }), "requestApproval");
}

function time<T>(label: string, repeat: number, run: () => T, describe: (value: T) => string): void {
  const ms: number[] = [];
  let detail = "";
  for (let i = 0; i < repeat; i += 1) {
    const t0 = performance.now();
    const value = run();
    ms.push(performance.now() - t0);
    if (i === 0) detail = describe(value);
  }
  const sorted = [...ms].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  console.log(`${label}`);
  console.log(`  input: ${detail}`);
  console.log(`  runs (ms): ${ms.map((m) => m.toFixed(0)).join(", ")}; median ${median.toFixed(0)} ms`);
}

const repeat = arg("repeat", 3);
const exportCards = arg("export-cards", 10_000);

console.log("Loom Lazarus domain benchmark (measurements only, no thresholds)");
console.log(`node ${process.version}, ${os.platform()} ${os.arch()}, ${os.cpus()[0]?.model ?? "unknown CPU"}, ${os.cpus().length} logical CPUs`);
console.log(`repeat ${repeat}; setup time is excluded from each measurement`);
console.log("");

// 1. runToEnd at the fabric cap for the Garín profile: 625 passes x 6,400 warps (threads-per-hook 16).
{
  const deck = approvedGarinDeck(625);
  const cfg: LoomConfiguration = must(makeLoomConfig({ threadsPerHook: 16, hookMapping: "repeat", mirror: "none" }, GARIN_PROFILE), "makeLoomConfig");
  time("runToEnd, Garín profile, 625 cards, threads-per-hook 16, repeat mapping", repeat, () => must(runToEnd(deck, cfg), "runToEnd"), (s) => `${s.fabric.passCount} passes x ${s.fabric.warpCount} warps = ${(s.fabric.passCount * s.fabric.warpCount).toLocaleString("en-US")} cells`);
}

// 2. Deck JSON export of a large deck (includes the fresh validateDeck that export runs first).
{
  const deck = approvedGarinDeck(exportCards);
  time(`exportDeckJson, Garín profile, ${exportCards.toLocaleString("en-US")} cards`, repeat, () => must(exportDeckJson(deck), "exportDeckJson"), (text) => `${deck.cards.length.toLocaleString("en-US")} cards x ${GARIN_PROFILE.readableCount} cells; output ${Buffer.byteLength(text, "utf8").toLocaleString("en-US")} bytes`);
}

// 3. Replay of a 100,000-action session. sim-pause and sim-resume alternate between two states, so the log is
// built from two digests computed once (the same construction as session.test.ts).
{
  const actionCount = 100_000;
  const deck = approvedGarinDeck(4);
  const cfg = must(makeLoomConfig({ threadsPerHook: 16, hookMapping: "repeat", mirror: "none" }, GARIN_PROFILE), "makeLoomConfig");
  const created = must(createSession(deck, cfg), "createSession");
  const afterCreate = must(appendAction(created, { actionId: "a-0" as ActionId, kind: "sim-create", payload: {} }), "appendAction");
  const paused = must(applySessionAction(afterCreate.state, { actionId: "x" as ActionId, kind: "sim-pause", payload: {} }, {}), "sim-pause");
  const resumed = must(applySessionAction(paused, { actionId: "y" as ActionId, kind: "sim-resume", payload: {} }, {}), "sim-resume");
  const digests = [stateDigest(paused), stateDigest(resumed)] as const;
  const actions: SessionAction[] = [afterCreate.log.actions[0] as SessionAction];
  for (let i = 1; i < actionCount; i += 1) {
    actions.push({
      sequence: (i + 1) as SessionAction["sequence"],
      actionId: `a-${i}` as ActionId,
      kind: i % 2 === 1 ? "sim-pause" : "sim-resume",
      payload: {},
      stateDigest: digests[i % 2 === 1 ? 0 : 1],
    });
  }
  const log: SessionLog = { ...afterCreate.log, actionCount: actions.length, actions };
  time("replaySession, 100,000 actions (sim-create, then alternating sim-pause and sim-resume), Garín deck of 4 cards", repeat, () => must(replaySession(log), "replaySession"), (states) => `${log.actions.length.toLocaleString("en-US")} actions; ${states.length.toLocaleString("en-US")} states returned`);
}
