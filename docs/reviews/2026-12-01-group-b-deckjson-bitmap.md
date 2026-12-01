# Review: Group B tasks 8 and 10 (deck JSON, bitmap converter)

Date: 2026-12-01. Reviewer: independent Kiro Crew worker (did not write the code). Repository HEAD e04341e, diff base 0df1b74, interface 1.2.0 (tag domain-freeze-1.2.0).

## Scope

- Task 8: `src/domain/io/serialize.ts`, `src/domain/io/migrate.ts`, tests `deckJson.props.test.ts` (P5), `deckJson.test.ts`, `nullConfidenceJson.props.test.ts` (P22), `deckJsonWithdrawal.props.test.ts` (P27), `generators/deckJson.ts`.
- Task 10: `src/domain/bitmap/bitmapToDeck.ts`, `bitmap.test.ts`.
- Context read: `canonicalJson.ts`, `schema.ts`, `deck/validate.ts` (not judged), spec Req 7 and 10, design "JSON serialization", "Bitmap converter", "Freeze record", "Group B integration notes", tasks 8 and 10, steering.

## Method

1. Read the code against each Req 7 and Req 10 criterion and the design text.
2. Ran `npx tsc --noEmit` (exit 0) and `npx vitest --run`: 297 of 298 tests pass. The one failure is `simulation.props.test.ts` (Property 15), a 5000 ms timeout; it is task 9, out of scope, and looks load-dependent (it passed in an earlier run of the same file set). The five files in scope pass (37 tests).
3. Frozen surface: `git diff 513df79..HEAD` on `src/domain/__tests__/surface.snapshot.json` is empty and the file has no commits since 513df79. `git diff 0df1b74..HEAD` on `src/domain/io` and `src/domain/bitmap` has no added or removed `export` line; `index.ts` and `types.ts` are unchanged. A grep of non-test `src/domain` for `Math.random`, `Date`, `setTimeout`, `setInterval`, `document`, `window`, `performance.now` found nothing (only comment words).
4. Mutation spot check on a copy under `%TEMP%` (node_modules junctioned, copy deleted afterwards). 25 single mutants, one at a time, against the five in-scope test files.
5. One probe test in the copy for `-0` in bitmaps.

## Status per requirement group

| Group | Status | Notes |
|---|---|---|
| Req 7.1 to 7.3, 7.10 export, round trip, byte stability | PASS | Canonical writer reused; `exportDeckJson` strips per-card `schemaVersion`; P5 checks equality and re-export bytes. |
| Req 7.4 size before parse, UTF-8 bytes, 8 MiB boundary | PASS | `serialize.ts:133`; byte counter handles surrogate pairs; test at exactly 8 MiB and +1, and a multi-byte case. |
| Req 7.5 to 7.8, 7.11 import order | PASS | Order is size, `INVALID_JSON`, `INVALID_FORMAT` (non-object root too), `UNSUPPORTED_SCHEMA_VERSION` (inside `migrateToCurrent`), migration, `UNKNOWN_FIELD` (`:149`), `INVALID_DECK` (`:164`). Matches design and tasks 8.1. Never returns a partial Deck. |
| Req 7.9 no colour on cards or cells | PASS | Unknown-field walk rejects colour keys; layer only top-level, labelled. |
| Req 7.12, 7.13 null versus 0, missing confidence | PASS | No defaulting code anywhere; missing field goes to `validateDeck` and is reported as `MISSING_REQUIRED_FIELD` with the cell path (tested). |
| Req 7.14, 7.15 inference and withdrawal entries | PASS | P27 checks `previous.confidence`, `confidence`, `restored.confidence` with `Object.is`, and `reverses`. |
| Req 7.16, 7.17 single `schemaVersion`, trailing newline, internal writer | PASS | Importer supplies `schemaVersion` (see N-1). Writer not exported from `index.ts` (surface snapshot unchanged). |
| Req 7.18 approval not evidence of review | PASS | `validateDeck` always runs; `meta.approvalImported` is `last.state === "approved"`; approved-with-unresolved-cell import is refused (tested). |
| Req 10.1 to 10.7, 10.9, 10.10 bitmap | PASS with N-2 | Order, messages, evidence, confidence 1, ids, `init` unapproved record, `validateDeck` through `createDeck`, input not mutated. |
| Restoration principles | PASS | Raw value is stored once and never rewritten; the only `observed` provenance comes from the supplied bitmap, which Req 10.2 specifies as ground truth; import never sets or upgrades provenance or approval. |
| Frozen surface | PASS | See Method 3. |
| Test quality | PASS with N-3, N-4 | Seeds from `seeds.ts` (SEED_P5, SEED_P22, SEED_P27, SEED_AUX_TRUNCATION), numRuns 100 or 200, preconditions stated. |

## Findings

No BLOCKING findings.

- **N-1 NON-BLOCKING.** `src/domain/io/serialize.ts:160-161` hard-codes `schemaVersion: 1` for the Deck and Cards after migration. Design says the importer supplies `schemaVersion: 1`, so it matches the spec. When a version 2 exists, this must become the migrated file's version (or `CURRENT_SCHEMA_VERSION`). Add a `shortcut:` comment.
- **N-2 NON-BLOCKING.** `src/domain/bitmap/bitmapToDeck.ts:74,89-90`: `-0` passes the `!== 0` check (`-0 === 0`) and is stored as `raw.value` and `effectiveValue` `-0` (probe confirmed). Export writes `0`, so `importDeckJson(exportDeckJson(d))` is not `toEqual` to the generated Deck (Req 7.3 for bitmap-made decks). Req 10.6 does not say what to do with `-0`. Fix inside the file, no signature change: `bit === 1 ? 1 : 0` when building seeds. No test covers it.
- **N-3 NON-BLOCKING (test gap).** No test accepts `readableCount` exactly 2,048. Mutant M19 (`>` to `>=` at `bitmapToDeck.ts:54`) survived. Req 10.9 says "greater than 2,048". Add one accept case at 2,048 (probe showed the original returns `BITMAP_WIDTH_UNSUPPORTED` for a width mismatch only, as expected).
- **N-4 NON-BLOCKING (test gap).** P5 and the example tests do not assert `meta.approvalImported` across the generated approved Decks; only the example test covers it (and kills both constant mutants). Adequate, but a property line `meta.approvalImported === (last approval is approved)` in P5 would also guard the generator path.
- **N-5 NON-BLOCKING (equivalent mutant).** M13 (dropping `Number.isInteger` in `migrate.ts`) survives because a non-integer version above 1 hits the newer-version check and one below 1 hits the missing-migration check. The integer check is redundant, not wrong; keep it as documentation.
- **N-6 NON-BLOCKING (out of scope).** `simulation.props.test.ts` Property 15 timed out at 5 s in the full run. Task 9 owner should set an explicit test timeout. Not caused by task 8 or 10.
- **SG-1 SPEC-GAP.** Req 10.6 does not say whether `-0`, or sparse array holes, count as 0. Recommend one sentence in the spec: "`-0` is treated as 0 and stored as `0`".

## Test-quality assessment

- P5 (`deckJson.props.test.ts`): checks equality, byte-identical re-export, export-import-export, trailing newline, no colour key in `deck`. Matches the Validates line. P22 checks text and imported values with `Object.is` (so `null`/`0`/`-0` confusion fails) and the null/0 pair export difference, with a counter that fails if no pair was built. P27 requires an inference and a withdrawal in every deck, then compares exact confidences. Preconditions are stated in comments.
- Example tests cover every error code in the import chain, the 8 MiB boundary, seeded truncation, path of unknown fields, version-0 migration (pure function and through `importDeckJson`), and export check order.
- Not tested: an approved Deck that fails validation for a reason other than an unresolved cell (the code path is the same `validateDeck`); the order `UNKNOWN_FIELD` before `INVALID_DECK` is only indirectly tested (M9 and M10 were still killed).

## Mutation table

Files run: `deckJson.props`, `deckJson`, `nullConfidenceJson.props`, `deckJsonWithdrawal.props`, `bitmap` tests.

| # | File | Mutation | Result |
|---|---|---|---|
| M1 | serialize | size check `>` to `>=` (off by one at 8 MiB) | killed |
| M2 | serialize | size check `> max + 1` | killed |
| M3 | serialize | size by UTF-16 length, not bytes | killed |
| M4 | serialize | format check weakened to `=== undefined` | killed |
| M5 | serialize | skip `validateDeck` on import | killed |
| M6 | serialize | `approvalImported` always false | killed |
| M7 | serialize | `approvalImported` always true | killed |
| M8 | serialize | coerce `null` confidence to `0` on import | killed |
| M9 | serialize | unknown-field check on pre-migration JSON (order swap) | killed |
| M10 | serialize | skip unknown-field check | killed |
| M11 | serialize | drop colour layer on import | killed |
| M12 | serialize | export skips `validateDeck` | killed |
| M13 | migrate | accept non-integer version (drop `Number.isInteger`) | survived (equivalent, N-5) |
| M14 | migrate | wrong migration name in `applied` | killed |
| M15 | migrate | no `schemaVersion` bump after a step | killed |
| M16 | migrate | accept newer version | killed |
| M17 | bitmap | confidence 0 instead of 1 | killed |
| M18 | bitmap | height `>` to `>=` (10,000) | killed |
| M19 | bitmap | columns `>` to `>=` (2,048) | **survived (N-3)** |
| M20 | bitmap | empty bitmap not height-first | killed |
| M21 | bitmap | raw value always 1 | killed |
| M22 | bitmap | provenance `repeat-inferred` | killed |
| M23 | bitmap | card id not zero-padded | killed |
| M24 | bitmap | accept value 2 | killed |
| M25 | bitmap | ignore unequal row length | killed |

25 mutants: 23 killed, 1 real survivor (M19), 1 equivalent survivor (M13). The copy was deleted.

Not checked: the 8 MiB boundary was exercised only through the existing test (a real 8 MiB string); `validate.ts` internals were not reviewed.

VERDICT: PASS
