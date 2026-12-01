# Review: Group B task 9 (loom interpreter, simulation, loom tests)

Reviewer: independent Kiro Crew reviewer. Date: 2026-12-01. Repository HEAD e04341e, interface 1.2.0 (tag `domain-freeze-1.2.0`).

## Scope

Non-test: `src/domain/loom/config.ts`, `interpreter.ts`, `simulation.ts` (`types.ts`, `disclaimer.ts` read as frozen context). Context read: `profile/hookMapping.ts`, `profile/readOrder.ts`, `deck/validate.ts`, `deck/approval.ts`, `src/domain/index.ts`.
Tests: `src/domain/__tests__/generators/loom.ts`, `loomDeterminism.props.test.ts` (P12), `cardSwap.props.test.ts` (P13), `simulation.props.test.ts` (P15), `preconditions.props.test.ts` (P16), `colourLayer.props.test.ts` (P17), `loom.test.ts`.
Spec: Requirements 8 (incl. 8.18, 8.19), 9, 14; design sections "Weft colour layer and loom configuration", "Interpreter and fabric", "Simulation", the amendment records, the freeze record and the Group B integration notes.

## Method

1. Read the code and tests against the clauses above.
2. Observed only: `npx tsc --noEmit` (exit 0) and `npx vitest --run` (40 files, 298 tests, all pass) in the repository. No repository file was edited except this document.
3. Mutation check in a copy under the user temp directory (`node_modules` shared by junction). 24 single-bug mutants applied one at a time to `config.ts`, `interpreter.ts` and `simulation.ts`, each run against the six loom test files (62 tests). The copy and junction were deleted afterwards.
4. Grep of non-test `src/domain` for `Math.random`, `Date`, timers, `performance.now`, DOM: no use. `git diff 513df79 HEAD -- src/domain/__tests__/surface.snapshot.json` is empty.

## Status by requirement group

| Group | Status | Evidence |
|---|---|---|
| Req 8.19 fresh validation first | Met | `interpreter.ts:191` `validateDeck` is the first statement of `checkPreconditions`, used by `create`, `runToEnd`, `passResult`. Returns the `ReportedError` (INVALID_DECK with report). Tests: `loom.test.ts` "fresh validation comes first", P16 variants "approved-but-invalid" and "forged-approval". |
| Req 8.18 / 8.3 to 8.6, 8.17, 14.2 to 14.4 config checks | Met | `config.ts` and `hookMapping.ts` `checkConfig`: threads (defaulted only in `makeLoomConfig`), mapping absent, mapping unsupported, mirror absent, mirror unsupported. No default for mapping or mirror. `validateLoomConfig` never defaults. |
| Req 8.8, 8.9, 8.11, 14.11 approval, unresolved, cap | Met | `DECK_NOT_APPROVED` after config; `FABRIC_TOO_LARGE` uses `>` 4,000,000 and the message holds warp count, pass count and cap with commas. UNRESOLVED_CELL see SG-1. |
| Req 8.14 colour layer | Met | Order structure, range, duplicates and missing colours. Colours only from the layer; key absent without a layer (`emptyBuffer`). |
| Req 8.1, 8.2, 8.7, 8.10, 14.6 to 14.8 decoding and mapping | Met | `computeRow` goes through `hookWarpIndices` (mapping then mirror, `total-1-w`), rows ascending. `fabricCoordinate` consistent with it. Both mappings and read order agree with `profile/hookMapping.ts` and `readOrder.ts` (effective values read by readIndex). |
| Req 8.15, 8.16 determinism, disclaimer | Met | No clock, random or timer. `SIMULATION_DISCLAIMER` on state and fabric (kept through `reset`, `step`, `seek`). |
| Req 9 simulation | Met | create/step/pause/resume/seek/reset/runToEnd semantics and errors match 9.2 to 9.12. Deck and config structured-cloned at create. States are plain data. |
| Req 12.14 reports | Met | Every `create`/`runToEnd`/`passResult` error carries a report (`fail`, `withReport`). |
| Honesty (product.md, jacquard-card-format.md) | Met | No claim of physical loom compatibility beyond the disclaimer. A5, A8, A11 unverified notes with the steering path at `config.ts:3`, `interpreter.ts` header and `hookMapping.ts`. |
| Frozen surface | Met | Snapshot unchanged since 513df79; `withReport`, `checkPreconditions`, `computeRow`, `emptyBuffer`, `RunPlan` are exported from `interpreter.ts` only. `src/domain/index.ts:94-100` re-exports `fabricCellAt`, `fabricToCells`, `decodeCard`, `passResult`, `fabricCoordinate` only. No non-test caller outside `loom/` imports them. |

## Findings

No BLOCKING findings.

- **NB-1 NON-BLOCKING (test gap).** `simulation.ts:31` clones `config` at create, but no test detects its removal (mutant M11 survived). `loom.test.ts:402` mutates only top-level config fields, which `validateLoomConfig` already copies (`config.ts` `build` creates a new object). Without the clone, `state.config.colourLayer` would alias the caller's layer, so a later edit to the caller's layer would change the run's config. Suggest adding a mutation of `ownCfg.colourLayer` entries to the snapshot test. Spec: Req 9 (deck snapshot), design "Simulation" (`deck` snapshot at create).
- **NB-2 NON-BLOCKING (test depth).** P12 compares two runs of the same code, so it cannot catch a deterministic wrong answer. Row content against an independent oracle is covered only by `loom.test.ts` examples (TINY profile, both mappings, both mirrors, Garín caps) and by `fabricCoordinate` consistency tests. The mutants that touch mapping and mirror (M3, M18) were killed by those examples.
- **NB-3 NON-BLOCKING.** `step`, `seek` and `reset` trust the `SimulationState` they receive and do not re-run `validateDeck` (`simulation.ts:56`, `:74`). Only `create`/`runToEnd`/`passResult` are gated, as Req 8.19 states. A hand-built state holding an unapproved deck would step. States produced by `create` cannot do this. If a later layer persists and reloads states, it should rebuild them with `create` or `replaySession`.
- **SG-1 SPEC-GAP.** Req 8.9 and the 8.18 order list UNRESOLVED_CELL as check 3, but under Req 8.19 an approved Deck with an unresolved cell fails `validateDeck` first, and an unapproved one stops at DECK_NOT_APPROVED. Through `create`, `runToEnd` and `passResult` the code is only visible in the INVALID_DECK report. `decodeCard` returns it directly. The Group B notes record this; the requirement text could say so.
- **SG-2 SPEC-GAP.** `seek` from a `paused` state returns `ready`, `running` or `complete`, so it clears the pause (`simulation.ts:79` `withRows`, `reset`). This follows Req 9.7 literally (equal to `reset` then steps). Req 9 does not say whether seek should keep `paused`. Recorded in the integration notes; the choice is consistent with 9.7 and P15 asserts it.
- **NB-4 NON-BLOCKING (trivial).** `checkPreconditions` runs `warpCount` again after `validateLoomConfig` (`interpreter.ts:211`), a repeat check that cannot fail. No behaviour effect.

## Test quality

Each property file states preconditions, uses seeds `SEED_P12`, `SEED_P13`, `SEED_P15`, `SEED_P16`, `SEED_P17` from `seeds.ts`, and bounded `numRuns` (25 to 300). The fabric-cap property builds at most about 125,000 Deck cells and never the 4,000,000-cell fabric; the size generator is arithmetic only. Properties check what their lines claim: P13 asserts the changed rows are exactly `[i, j]` and trade places; P15 compares step sequences, `runToEnd`, `seek` and `structuredClone`; P16 uses its own order table, including forged and cast approvals, and checks the report; P17 checks key absence and layer-only colours.

## Mutation table

Test set: the six loom files, 62 tests, all green on the unmodified copy.

| # | Mutant | File | Result |
|---|---|---|---|
| M1 | skip fresh `validateDeck` | interpreter.ts | killed (6 failed) |
| M2 | DECK_NOT_APPROVED checked before config | interpreter.ts | killed (2) |
| M3 | mirror ignored in `fabricCoordinate` | interpreter.ts | killed (4) |
| M4 | mirror defaults to `none` | config.ts | killed (1) |
| M5 | hook mapping defaults to `repeat` | config.ts | killed (1) |
| M6 | cap off by one (`>=`) | interpreter.ts | killed (2) |
| M7 | `colours` key present without a layer | interpreter.ts | killed (2) |
| M8 | seek upper bound exclusive | simulation.ts | killed (2) |
| M9 | complete status off by one | simulation.ts | killed (6) |
| M10 | no deck snapshot | simulation.ts | killed (3) |
| M11 | no config snapshot | simulation.ts | **survived** (NB-1) |
| M12 | profileId check removed | config.ts | killed (3) |
| M13 | ALREADY_COMPLETE removed | simulation.ts | killed (2) |
| M14 | resume always `running` | simulation.ts | killed (2) |
| M15 | wrong disclaimer on fabric | simulation.ts | killed (2) |
| M16 | colour range off by one | interpreter.ts | killed (3) |
| M17 | invented default colour | interpreter.ts | killed (3) |
| M18 | row warp sort removed | interpreter.ts | killed (1) |
| M19 | DECK_NOT_APPROVED check removed | interpreter.ts | killed (7) |
| M20 | cap message omits the cap | interpreter.ts | killed (3) |
| M21 | PAUSED check removed | simulation.ts | killed (2) |
| M22 | reset keeps rows | simulation.ts | killed (4) |
| M23 | colour layer checked before cap | interpreter.ts | killed (5) |
| M24 | seek 0 keeps status | simulation.ts | killed (2) |

23 of 24 killed. M2's mutation puts approval before config, M23 colour before cap; both order violations are detected.

## Not checked

Cryptographic verification of imported approval (deferred by the spec). Performance at the 4,000,000-cell cap beyond what the tests run. Documentation files (`docs/domain-loom.md`) beyond the sync test passing.

VERDICT: PASS
