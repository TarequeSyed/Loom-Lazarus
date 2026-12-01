# Independent review: task 14 (session log, digest, replay)

Reviewer: independent (did not write the code). Date: 2026-12-01. Repository HEAD `ce8188f` (task 14 in `c2c2295`, merged in `d534956`).

## Scope

Source: `src/domain/session/{digest,apply,record,replay,serialize}.ts`. Tests: `src/domain/__tests__/generators/session.ts`, `replay.props.test.ts`, `sessionRoundTrip.props.test.ts`, `corruption.props.test.ts`, `confidencePreserved.props.test.ts`, `replayWithdrawal.props.test.ts`, `session.test.ts`. Docs: `docs/domain-session-log.md`.
Spec: requirements 15 (all), 9.13, 13.18, 13.19, 13.24, 17.2, 17.4, 7.18; design amendments, freeze record, session sections, Properties 18, 19, 20, 23, 28; steering files.

## Method

1. Read every in-scope source file and the spec clauses above.
2. `npx tsc --noEmit`: clean. `npx vitest --run src/domain`: 48 files, 354 tests passed, 90.4 s wall.
3. Adversarial logs and a digest-cache check, written as throwaway vitest files in a copy of the repo under the temp directory (node_modules by junction). No repository file other than this document was edited. The copy was deleted afterwards.
4. 20 mutants applied one at a time in that copy. Each was run against `session.test.ts`. Survivors were run against the five property files. A control run of the unmutated copy passed (12 property tests), so every "killed" result is a real failure.
5. Frozen-surface check: `git diff 513df79 c2c2295 -- src/domain/session` for `export` lines, and a diff of `index.ts`, `types.ts`, `result.ts`, `limits.ts`, `session/sessionLog.ts`, `io/schema.ts` against 513df79. A grep of non-test `src/domain` for `Math.random`, `Date`, `performance`, `process`, `console`, timers, `crypto`, `Intl`, locale calls, `fetch`.

## Status table

| # | Item | Status |
|---|------|--------|
| 1a | One dispatcher (`applySessionAction`) used by `appendAction` (`record.ts:~63`) and `replaySession` (`replay.ts:~58`) | Conforms |
| 1b | All 16 kinds call the existing pure operations; no re-implementation (`apply.ts` switch) | Conforms |
| 1c | Payload validation, exact key set and types per kind, checked before application | Conforms (see N-2) |
| 1d | sim-create snapshots the current deck; sim actions before it return `SESSION_ACTION_FAILED` | Conforms |
| 1e | `createSession` validates the deck, then the config | Conforms |
| 1f | `appendAction` leaves the log unchanged on failure; order DUPLICATE_ACTION_ID, SESSION_TOO_LARGE, action error | Conforms |
| 1g | Export order (TRUNCATED, TOO_LARGE, INPUT_TOO_LARGE); 32 MiB counted in UTF-8 bytes (`utf8ByteLength`, lone surrogate = 3) | Conforms |
| 1h | Replay failure order (probed with adversarial logs and `session.test.ts:355`) | Conforms (see N-2 on payload unknown fields) |
| 1i | All states or none; input never mutated (frozen-input test); first state is a copy; not an alias of create | Conforms |
| 1j | Digest: FNV-1a 64 over UTF-8 bytes of the 15.23 digest form, 16 lowercase hex, null vs 0 distinct | Conforms (BigInt reference test, vectors, mutants M8, M15, M19 killed) |
| 2 | Approval integrity | See B-0 result below: no forgery through actions; initial-deck approval is deck-level trust (S-1) |
| 3 | Digest WeakMap cache is not a pure function of a mutated value | N-1 |
| 4 | Worker choices (paths, underlying code, payload checks, export order, undigested initial deck) | Consistent with spec; two notes (N-2, S-2) |
| 5 | Test quality and mutation spot check | Adequate; 20/20 mutants killed across the suite (5 only by property tests) |
| 6 | Runtime and timeouts | N-4 |
| 7 | Frozen surface, banned globals, docs honesty | Conforms |

## Approval integrity (item 2) in detail

Probes run through `replaySession` and `importSessionLog`:

- Log whose request-approval has no preceding resolving edit: `SESSION_ACTION_FAILED`, underlying `UNRESOLVED_CELLS`.
- sim-create on an unapproved deck, recorded digest arbitrary: `SESSION_ACTION_FAILED` / `DECK_NOT_APPROVED` (also in `session.test.ts:442`).
- request-approval payload variants: policy `ambiguousAs: "up"` and `policy: null` give `SESSION_ACTION_INVALID`; blank note gives `SESSION_ACTION_FAILED` / `EDIT_NOTE_REQUIRED`; 1,001-character note gives `EVIDENCE_TOO_LONG`. Extra fields give `UNKNOWN_FIELD` with the payload path. These match the live `requestApproval` codes because the same function runs.
- Non-string, upper-case or absent `stateDigest`: `SESSION_DIGEST_MISMATCH`.
- `__proto__` key in a payload: `UNKNOWN_FIELD`. Unknown kind `constructor`: `SESSION_ACTION_INVALID`. Sequence `"1"`: `SESSION_SEQUENCE_INVALID`.
- A replayed approved state is byte-identical (`JSON.stringify` of the deck) to the live state. An approved state is only reachable in the action loop through `requestApproval` (and `undoEdit` restoring an earlier approval over a valid deck, which is the live behaviour). Structure operations and edits append an `unapproved` record.

Result: no crafted log produced an `approved` state through an action that a live call would refuse, and no replayed approved state differed from the approved values. An attacker can recompute digests (documented), but the actions still run through the live validation.

Open point: an `approved` record already present in `initialDeck` (S-1).

## Findings

### Blocking

None.

### Non-blocking

**N-1. Digest cache returns a stale digest for a mutated Deck object.** `digest.ts:157-171` (`deckTexts` WeakMap keyed by Deck identity, also holds the hash prefix and snapshot digest). Throwaway check: digest `956044861c2bd598`; the same object mutated through a cast (`cards[0].cells[0].raw.value = 0`), digest again `956044861c2bd598`; a fresh `structuredClone` of the mutated deck `cbda504b7354276f`. So `stateDigest` is a pure function of the value only while Decks are never mutated, which the readonly types and Req 1.2/6 immutability assume. The same assumption already exists in `deck/internal.ts:21` (`actionIdCache`) and `profile/machineProfile.ts:418` (`compileCache`), and design.md line 283 states it for the profile cache. Impact: a caller who casts away `readonly` and mutates a Deck can record a wrong digest, and `replaySession` of a deep-cloned log computes the right one and reports `SESSION_DIGEST_MISMATCH`, so the failure is detected, not silent. Why not blocking: no requirement says the digest is mutation-safe, the cache matches existing precedent, and the digest TSDoc says Decks are immutable. Suggested: add one sentence to the `stateDigest` TSDoc and `docs/domain-session-log.md` that the digest assumes an unmutated Deck (and that replayed states are computed from a clone, so the cache never sees the caller's object). Replay states are fresh objects, so replay itself is unaffected.

**N-2. Unknown payload fields are `UNKNOWN_FIELD` on replay/import but `SESSION_ACTION_INVALID` on `appendAction`.** `serialize.ts:86` runs `findUnknownFields` over the whole log including payloads (probe: `{"extra":1}` in a request-approval payload gives `UNKNOWN_FIELD @actions[0].payload.extra`), while `apply.ts:40` returns `SESSION_ACTION_INVALID` for the same payload. Design.md says "unknown field anywhere -> UNKNOWN_FIELD" (replay order) and "payload invalid -> SESSION_ACTION_INVALID", so both readings are defensible and replay follows the written order. The in-process `payloadProblem` check is then only reachable for live appends. Not a violation. Consider one sentence in `docs/domain-session-log.md` step 5 saying payload fields count as "anywhere".

**N-3. `appendAction` records a payload key whose value is `undefined`, and the recorded log then fails `exportSessionLog`.** `apply.ts:26` (`presentKeys` ignores `undefined` values) with `record.ts:74` (`structuredClone` keeps the key). Probe: user-edit payload with `extra: undefined` (only reachable through a cast) is accepted; `exportSessionLog` returns `UNKNOWN_FIELD`. Req 15.18 speaks of valid logs, so this is an edge. Suggested fix without a signature change: drop `undefined`-valued keys from the cloned payload in `appendAction`. Not tested.

**N-4. Property timeouts are 180 s to 300 s against a measured maximum of 50.6 s.** `replay.props.test.ts:20` (180 s), `sessionRoundTrip.props.test.ts:9`, `confidencePreserved.props.test.ts:35`, `replayWithdrawal.props.test.ts:30` (180 s), `corruption.props.test.ts:21` (300 s). Observed times under the full parallel run: enumerated corruption 50.6 s, Property 18 first test 29.6 s, Property 28 27.0 s, character-replacement 25.4 s, Property 23 20.5 s, Property 19 18.5 s, 100,000-action replay 9.0 s. The generous timeouts hide only a 3.5x to 6x slowdown; they do not hide a failing assertion (fast-check fails on assertion, not on time). A cheaper option, not measured: the enumerated-corruption test (50.6 s, the longest file and so the wall-time floor) runs 300 runs, each replaying a log of up to 30 actions twice; fewer runs would shorten it, at the cost of corruption-kind coverage that I did not quantify. Do not reduce below the spec's 100 runs for Properties 18, 19, 23, 28. Suggest 120 s timeouts so a 2.5x regression shows.

### Spec gaps

**S-1. An `approved` record in `initialDeck` carries no proof of a recorded review.** `serialize.ts:113` validates the deck with `validateDeck`, which accepts an approved deck whose cells are resolved. Probe: an approved initial deck (`uniformApprovedDeck`) and an unapproved fully resolved deck with a hand-pushed `{actionId:"forged", state:"approved", cause:"approve"}` record are both accepted by `createSession` and replay. The unresolved-cell case is rejected (`session.test.ts:432`), but the test title "cannot be forged around the validator" overstates it: a resolved deck can carry a forged record. This is consistent with Req 7.18 (imported approval is not evidence of review), and `docs/domain-session-log.md:75` says so honestly. The frozen signature `importSessionLog -> SessionLog` has no `approvalImported` meta, so a UI must call `currentApproval(log.initialDeck)` itself. Recommend: rename the test title to say "an unresolved cell cannot be approved around the validator" and add the UI hint to the docs. No code change.

**S-2. `initialLoomConfiguration` is checked for unknown fields only, not for shape or profile match, on import and replay.** `serialize.ts:86` (schema walk for unknown keys). Probe: a log with `threadsPerHook: "x"` and a foreign `profileId` and no sim-create replays `OK`; `createSession` would have returned `INVALID_FORMAT`. With a sim-create that uses it, `create` returns the failure as `SESSION_ACTION_FAILED` (probe J). Req 15 does not list this check in the failure order, so the behaviour is within the text, but `importSessionLog` returns a `SessionLog` whose type is then false. Also, the "undigested initial deck" limit (docs line 5) follows from Req 15.7 digesting only post-action states; it is documented and is not a requirement violation.

## Item 3: judgement

The digest is a pure function of the value for every Deck produced by the library. It is not a pure function of the object if a caller mutates it through a cast. Given readonly types and two existing identity caches with the same assumption, I treat this as documentation, not a defect (N-1).

## Item 4: worker choices

- Per-action error path `actions[i]`: matches Req 15.13, 15.14 and the design replay pseudo-code.
- Underlying code in the message (`Underlying code X. ...`) and `report.violations[0]` with the underlying code and the action path: satisfies 15.14 and 15.22; killed mutant M20 shows a test depends on it.
- Payload checks reject missing, unknown and mistyped fields before any deck function runs; range and meaning stay with the deck function and its own code. Matches the design table.
- Export order differs from replay order (TRUNCATED, TOO_LARGE, INPUT_TOO_LARGE): this is the order the design states for `exportSessionLog`, and the TSDoc says so.
- Undigested initial deck: documented limit, see S-2.

## Item 5: test quality

Properties name their Property and Validates lines, carry stated preconditions, use `SEED_P18/19/20/23/28` from `seeds.ts` and bound `numRuns` (100 or 300). The corruption property checks code, path and underlying code per enumerated corruption, both as object and as text, and that the original log is unchanged. The character-replacement test states why `remove-card` is excluded. Checks that match their claims: P18 (twice-byte-identical, digest equality, input frozen and unchanged, copy of first state), P19 (text, deep equality, field order, no timestamp), P23 (confidence in recording and replay).
Weak spots: unit tests alone did not kill M9 (payload config versus log config), M16, M17, M18, M20; the property tests kill them, so the suite as a whole is adequate. The name "cannot be forged" in `session.test.ts:432` overclaims (S-1). The P19 timestamp regex (`/timestamp|"time"|"date"/i`) depends on generator text avoiding those words; it passed at the fixed seed.

## Mutation table (copy under temp, one change each)

| # | Mutant | Killed by |
|---|--------|-----------|
| M1 | `sim-pause` applies `resume` | session.test.ts |
| M2 | `undo-edit` calls `withdrawInference` | session.test.ts |
| M3 | `request-approval` ignores the policy | session.test.ts |
| M4 | digest ignores the simulation | session.test.ts |
| M5 | sequence gap (`<`) accepted | session.test.ts |
| M6 | import accepts unknown `digestAlgorithm` | session.test.ts |
| M7 | `SESSION_TOO_LARGE` off by one (`>`) | session.test.ts |
| M8 | UTF-8 length counts a 4-byte sequence as 3 | session.test.ts |
| M9 | sim-create prefers the log config over the payload | property tests (unit test survived) |
| M10 | export checks too-large before truncated | session.test.ts |
| M11 | `appendAction` does not clone the payload | session.test.ts |
| M12 | duplicate `actionId` unchecked in `checkSessionLog` | session.test.ts |
| M13 | `createSession` skips deck validation | session.test.ts |
| M14 | replay maps `SESSION_ACTION_INVALID` to FAILED | session.test.ts |
| M15 | snapshot `deckDigest` blank | session.test.ts |
| M16 | `sim-seek` runs `step` | property tests (unit test survived) |
| M17 | `revoke-approval` is a no-op | property tests (unit test survived) |
| M18 | digest compare skipped when a simulation is present | property tests (unit test survived) |
| M19 | null confidence digested as 0 | session.test.ts |
| M20 | `violations[0]` is not the underlying error | property tests (unit test survived) |

20 of 20 killed by the full suite. The five that survived the unit file would be caught only by the 12 property tests (about 70 s). Suggest cheap example tests for M16, M17, M18 (a three-action example each) so a change fails fast.

## Item 7

- Frozen surface: `git diff 513df79 c2c2295` adds exports `DIGEST_STATE_NODE`, `utf8ByteLength`, `fnv1a64Hex`, `parseSessionText`, `checkSessionLog` in session modules only. No existing `export` line, `index.ts`, `types.ts`, `result.ts`, `limits.ts`, `sessionLog.ts` or `io/schema.ts` changed. The new exports are module-internal helpers; whether they are re-exported from the package index is unchanged (index untouched).
- Banned globals: none in non-test `src/domain` (matches were comments only). `structuredClone` is used in `apply.ts`, `record.ts`, `replay.ts`; it is a platform function, not on the banned list in `testing-standards.md`.
- Docs: `docs/domain-session-log.md:74` says the digest is a non-cryptographic checksum, "never tamper-proof", and `:75` says an imported approval is not evidence of review. Nothing claims more than the code does. Line 5 states the initial-deck limit.

## Not checked

Full read of `session.test.ts` lines 80 to 420 and 495 to 636, and of `generators/session.ts` beyond the corruption names and filters. Property 28's second test beyond its title and the failing-withdrawal check. Behaviour under a 100,000-action log with a simulation (only the existing 9 s test was observed).

VERDICT: PASS
