# G1 re-freeze review (second gate): domain interface 1.2.0

Date: 2026-12-01. Reviewer: independent, did not write the code, the fixes or the amendments.
Repository HEAD: `513df79` on `main`. Previous review: `docs/reviews/2026-11-27-g1-domain-interface-1.2.0.md` (VERDICT: FAIL, B-1, B-2, B-3).

## Scope

The current public surface of `src/domain` against the current amended `requirements.md` and `design.md` (including "Approval integrity resolutions (interface version 1.2.0)" and "Review 1.2.0 resolutions"), `.kiro/steering/*.md` (restoration principles) and the S-8 error table. Not only `git diff 69e69cd..513df79`.

Not reviewed in depth: `io/*` bodies, `session/*`, `svg/*`, `bitmap/*` and `loom/*` bodies. `create`, `runToEnd`, `passResult`, `exportCardSvg`, `exportDeckSvg` are still stubs, so only their signatures and TSDoc were checked, as asked. `importDeckJson` is still a stub; only the `ImportedDeck` type was checked.

## Method

1. Read both amendment records and Req 5.10, 5.14, 5.40 to 5.44, 6.13 to 6.17, 7.18, 8.18, 8.19, 11.12, 12.14, 13.30, 13.31, the S-8 table and the `Deck operations` section of the design.
2. Read the full diff `69e69cd..513df79` for `src/`, then the final text of `card/edit.ts`, `card/card.ts`, `deck/deck.ts`, `deck/approval.ts`, `deck/internal.ts`, `deck/validate.ts`. Code was read, not comments.
3. Compared `surface.snapshot.json` entry by entry between the two commits.
4. Adversarial random walk with a throwaway script in the repository root (not under `src/`, since deleted; `git status` is clean). Numbers below.
5. Mutation check of the strengthened tests. I copied `src/` to a sandbox outside the repository (since deleted), changed one line of the implementation at a time, and ran the suite. Results below. The repository was not touched.
6. `npm run typecheck` (clean) and `npx vitest --run src/domain` (26 files, 156 tests pass). Observation only; the verdict does not rest on them.

## Status of previous findings

| ID | Status | Evidence |
|----|--------|----------|
| B-1 `removeCard` of a card with history | RESOLVED | `src/domain/deck/deck.ts:157-159` returns `INVALID_EDIT_HISTORY` after `UNKNOWN_CARD` and before `DECK_SIZE_OUT_OF_RANGE` (`:160`). TSDoc `:148-152` states this order. Req 6.16, design S-8 `removeCard` row. Random walk: 5,251 `removeCard` calls, no invalid Deck. Property 11 now validates every result (`structure.props.test.ts:74-75`) and asserts the refusal code (`:65-69`). Mutation M2 (check removed) fails Property 11. |
| B-2 empty or whitespace policy note | RESOLVED | `deck/approval.ts:65-72` runs `hasText` then the 1,000 limit right after `DUPLICATE_ACTION_ID` (`:63-64`). `:129-131` validates the resulting Deck before returning it (Req 5.43, 5.44). Probe: `""` and `"   "` give `EDIT_NOTE_REQUIRED`, 1,001 characters give `EVIDENCE_TOO_LONG`, 1,000 is accepted and validates. |
| B-3 TSDoc lost error-code lines | RESOLVED | `card/edit.ts:56-57`, `:95-96`, `:161-170` restored. `setInferred` TSDoc names `DECK_APPROVED` right after `DUPLICATE_ACTION_ID` (`:162`), matching Req 5.40 and the S-8 row. The `userEdit` TSDoc says "empty note" only (see N2-2). |
| G-1 cell invariants not checked on entry | RESOLVED for the three functions the spec names | `createDeck` (`deck.ts:78`) and `insertCard` (`:143`) return `validated(...)` last (Req 6.17); `requestApproval` validates last (Req 5.44). Probe: hand-built Card with confidence 3 and an observed cell without evidence gives `INVALID_DECK` from both; a deck broken by a cast gives `INVALID_DECK` from `requestApproval`. `duplicateCard` and `userEdit` do not validate (Req 6.17 and 5.44 do not name them). Residual: N2-1. |
| G-2 policy note length and whitespace; `userEdit` whitespace note | RESOLVED | Req 5.10 now says "or one that contains only whitespace"; Req 5.43 sets the limits. Code `edit.ts:64` and `approval.ts:65-72` follow. Residual: validator does not cap `policyNote` length (N2-4). |
| G-3 approval not bound to content on import | ACCEPTED-BY-SPEC | Req 7.18 (imported approval is not evidence of review; cryptographic verification deferred as a documented limitation), Req 8.19, Req 11.12. `ImportedDeck.meta.approvalImported: boolean` is in the type (`io/serialize.ts:19`) and in the snapshot. Not implementable until `importDeckJson`, `create`, `passResult`, exports are implemented; their TSDoc is checked below (R2-1 is a defect in one of them). |
| G-4 `SEED_AUX_DAMAGE` 20260193 missing from the design seed register | OPEN (non-blocking) | `design.md` register table (the row "20260193 to 20260199 Reserved...") still has no row for 20260193. `src/domain/__tests__/seeds.ts:38` and `core.test.ts:197` use it. Req 13.26. The 1.2.0 resolution records do not mention G-4. |
| N-3.1 P10 asserted no "values unchanged while approved" | RESOLVED | `approval.props.test.ts:16-23` and `:75-82` compare every effective value and provenance with the snapshot at the last `approve` record. Mutations M1 (no `DECK_APPROVED`), M4 (undo always restores `approved`) and M11 (undo ignores `lastEntrySequence`) each fail P10 on their own. |
| N-3.2 P9 does not cover input errors or error order | OPEN (non-blocking) | `inference.props.test.ts` is unchanged since `69e69cd`. Example tests in `safeguards.test.ts` and `core.test.ts` cover `DECK_APPROVED` order and `OBSERVED_CELL_PROTECTED`. Req 13.31 does not require it. |
| N-3.3 P8 and P26 skip rejected operations without asserting accepted ones | OPEN (non-blocking) | `history.props.test.ts`, `withdrawalHistory.props.test.ts` unchanged. Req 13.31 does not require it. |
| N-3.4 P29 never applied "reverses a user edit" | RESOLVED | `generators/deck.ts:186-196` forces an edit and an undo before the inference when `editFirst`. Counts with seed `SEED_P29`, 200 runs: reverses missing id 29, reverses a user edit 10, duplicate action id 41, restored lacks confidence 27, bad sequence 23, reverses another cell's inference 12, restored differs 21, reverses a later entry 6, reverses an already-withdrawn inference 31. Every corruption of Property 29 now occurs. Weak isolation: see N2-5. |
| N-3.5 P6 had no undo-reference corruptions | PARTIAL | `generators/deck.ts:371-384` adds "undo reverses a missing id" and "undo restores a different value" (Req 13.31). Counts, seed `SEED_P6`, 300 runs: 2 and 1. Mutations M8 and M9 (validator ignores the undo restore rule, or the undo target rule) fail `validate.props`, so the tests do work, but the frequency is thin. Still absent: repeat-inferred without evidence (Req 5.5), `previous` mismatch, user-edit note corruption. Req 13.31 asks only for the undo case. |
| N-3.6 P11 never validated results | RESOLVED | See B-1. |
| N-3.7 "edit, re-approve, undo" not tested directly | OPEN (non-blocking) | No example in `core.test.ts` (`:250` still revokes first). Behaviour is correct (probe: `unapproved`) and P10 covers it only by chance. |
| N-3.8 Req 13.27 examples absent | RESOLVED | `safeguards.test.ts:104-142` covers `OBSERVED_CELL_PROTECTED` for `repeat-inferred`, `symmetry-inferred`, `ambiguous`, after an undone edit, `DUPLICATE_ACTION_ID` first, a user edit still overriding an observed cell. |
| N-1, N-2, N-4, N-5 | unchanged, non-blocking | Not touched by `513df79`. `docs/domain-errors.md` still does not exist (Req 16.4). |

## New findings

### R2-1 BLOCKING: `runToEnd` TSDoc lists the codes of `create` without `INVALID_DECK`

- `src/domain/loom/simulation.ts:60-65`: "Errors: exactly the codes of `create`, in the same order (`INVALID_FORMAT`, `INVALID_THREADS_PER_HOOK`, ... `INVALID_COLOUR_LAYER`)". The list starts at `INVALID_FORMAT`. `create` (`:14-19`) starts with `INVALID_DECK`.
- Spec: Req 8.19 (`create`, `runToEnd` and `passResult` run `validateDeck` first), Req 12.14, design S-8 row "`create`, `runToEnd`, `passResult`: `INVALID_DECK` before the configuration and interpreter codes".
- The sentence and its list contradict each other, and the list is the part a reader or an implementer of task 12 follows. The signature is correct (`Result<SimulationState, ReportedError>`).
- Fix: add `INVALID_DECK` (fresh `validateDeck`, Req 8.19) at the head of that list. Comment only; no snapshot change. `create` (`simulation.ts:14`), `passResult` (`interpreter.ts:48`), `exportCardSvg` (`exportSvg.ts:27`) and `exportDeckSvg` (`:39`) are correct.

### R2-2 SPEC-GAP (fix before the freeze, text only): the design's own paragraphs contradict the amendment

- `design.md` line 601, the `requestApproval` behaviour paragraph, still says "Check order: `DUPLICATE_ACTION_ID`, then `UNRESOLVED_CELLS`". It omits `EDIT_NOTE_REQUIRED`, `EVIDENCE_TOO_LONG` and `INVALID_DECK`, which are in the S-8 row (line 1240) and Req 5.43, 5.44. Code and TSDoc follow the S-8 row.
- `design.md` line 586 (`userEdit`) says "(empty note)"; Req 5.10 now adds whitespace-only. `design.md` line 1340 (Q3 `[CONFIRM]`) still reads as if undo restores `approved` over later changes, which Req 5.14 and 5.41 now forbid.
- Recommendation: update the three passages so the design has one description per function. No code change.

### R2-3 SPEC-GAP (decide before the freeze, one sentence): position of `INVALID_DECK` among the `create` codes

- Req 8.19 says the validation "precedes `DECK_NOT_APPROVED`". The design signature comment for `create` says "validateDeck before DECK_NOT_APPROVED". The S-8 row says before the configuration codes as well. The TSDoc of the five functions says first. Req 8.18 lists the precondition order as configuration validity, approval, ... .
- The TSDoc and S-8 agree with each other, so freezing them is consistent. Because the order is part of the documented contract, record "first, before configuration checks" in Req 8.19 to remove the two weaker phrasings. Recommended reading: S-8.

### N2-1 NON-BLOCKING: malformed hand-built Cards throw instead of returning `INVALID_DECK`

- `createDeck` and `insertCard` read `card.cells.length` and `cell.history.length` before `validateDeck` runs (`deck.ts:76`, `:137`, `hasHistory`). A cast Card with no `cells`, or a cell with no `history`, throws `TypeError` (probe). No invalid Deck is returned. Req 6.17 says hand-built Cards that `createCard` would refuse cannot enter a Deck; they cannot. Unchecked casts are unsupported per the design.
- `requestApproval(deck, { policy: null })` throws for the same reason (type disallows it).
- `userEdit` does not check `value` is 0 or 1 (`edit.ts:59-90`; `setInferred` does at `:185-188`). A cast `value: 2` returns an unapproved Deck that `validateDeck` rejects. A later `requestApproval` refuses it with `INVALID_DECK`, so no approved invalid Deck results.

### N2-2 NON-BLOCKING: `userEdit` TSDoc says "empty note"

- `edit.ts:57`. Code (`:64`, `hasText`) and Req 5.10 refuse whitespace-only notes. Add "or whitespace only".

### N2-3 NON-BLOCKING: validation cost at the size limit

- Measured with the Garín profile (400 cells): `createDeck` of 9,999 cards 2.8 s, `insertCard` into it 4.6 s, `requestApproval` on 10,000 cards 4.7 s. Every `insertCard` and `requestApproval` now walks the whole Deck (Req 6.17, 5.44). Replaying a long session of inserts on a large Deck will be slow. The design defers performance targets to measurement, so this is a number to carry into `bench:domain`, not a violation.

### N2-4 NON-BLOCKING: policy note length is enforced on request, not on validation

- `validate.ts:332-337` checks `hasText(policyNote)` only. An imported Deck with a 5,000-character `policyNote` validates; `requestApproval` would refuse the same note. Harmless for restoration principles. Record as a known asymmetry, or cap it in the validator in a later minor version (adds a rejection, so not before the freeze unless wanted).

### N2-5 NON-BLOCKING: P29 "reverses a user edit" does not isolate the kind check

- Mutation M10 (validator accepts a `user-edit` as withdrawal target) still passes the suite: the corruption also makes `restored` differ from the target's absent `previous`, so another `INVALID_EDIT_HISTORY` violation appears. The property cannot tell the two causes apart. The assertion `toContain(corruption.code)` is satisfied by either.
- Mutation M12 (undo ignores the `lastRecord.actionId` clause, `edit.ts:126`) also passes. Through public operations the clause is implied by the other conditions, so this is a redundant guard, not a test gap.

### N2-6 NON-BLOCKING: Req 13.31 example for `create` with INVALID_DECK is not testable yet

- Req 13.31 lists "an approved Deck edited into invalidity by a cast being refused by `create` with `INVALID_DECK`". `create` is a stub (`NOT_IMPLEMENTED`), so no such test exists. Carry it into the loom task.

## Confirmations requested

### Signatures, TSDoc and order against the spec

| Item | Result |
|------|--------|
| `removeCard`: `UNKNOWN_CARD`, `INVALID_EDIT_HISTORY`, `DECK_SIZE_OUT_OF_RANGE` (Req 6.16) | Code `deck.ts:156-160` and TSDoc `:148-152` agree. |
| `requestApproval` order (Req 5.43, 5.44) | Code `approval.ts:63-72` (duplicate, note empty, note long), `:81` (unresolved), `:104-108` (derived duplicate), `:129-131` (`INVALID_DECK`). TSDoc `:54-58` and S-8 row (`design.md:1240`) agree. Probe: duplicate before note, note before unresolved, derived collision returns `DUPLICATE_ACTION_ID` with a one-violation report. |
| `createDeck` and `insertCard` end with `INVALID_DECK` (Req 6.17) | `deck.ts:78` and `:143`; TSDoc `:48-53` and `:118-123`. |
| Eight functions return `ReportedError` (Req 12.14) | Snapshot declarations for `createDeck`, `insertCard`, `requestApproval`, `create`, `runToEnd`, `passResult`, `exportCardSvg`, `exportDeckSvg` all read `Result<..., ReportedError>`. Non-`INVALID_DECK` errors from the three implemented ones go through `toReported` (`internal.ts`), one violation, `totalViolations` 1 (probe). `UNRESOLVED_CELLS` carries up to 100 references and the true total (`approval.ts:81-92`). |
| Stubs document fresh validation first (Req 8.19, 11.12) | Correct for `create` (`simulation.ts:14`), `passResult` (`interpreter.ts:48`), `exportCardSvg` (`exportSvg.ts:27`), `exportDeckSvg` (`:39`). Wrong for `runToEnd`: R2-1. |
| `ImportedDeck.meta.approvalImported` (Req 7.18) | `io/serialize.ts:19`, with a TSDoc that states imported approval is not evidence of review. In the snapshot. |
| `DECK_APPROVED` in `setInferred` (Req 5.40) | Code `edit.ts:176-178` after `DUPLICATE_ACTION_ID` (`:174-175`) and before the input checks. TSDoc `:161-163`. Probe: unknown card first, duplicate id first, then `DECK_APPROVED`. |
| Narrowed undo (Req 5.14, 5.41, 5.42) | `edit.ts:120-130`: `approved` only when `approvalBefore` is `approved`, the edit's sequence equals `lastEntrySequence`, and the last record is the `unapproved` record with cause `edit` and the same Action_Id. Otherwise `unapproved`; a record is appended only when the state changes. Probe: edit on approved then undo gives `approved`; edit, re-approve, undo gives `unapproved`; two edits then undo of the first gives `unapproved`. No other path appends `approved` (`requestApproval` at `approval.ts:127-128`, undo at `edit.ts:129-130`). |

### Implementations read against the documented order

`removeCard`, `createDeck` (size, duplicate card id, cell count, history, then validate), `insertCard` (duplicate action id, index, cell count, duplicate card id, history, size, then validate), `requestApproval` and `undoEdit` follow their TSDoc and the spec. `duplicateCard` follows the design order (`DUPLICATE_ACTION_ID`, `UNKNOWN_CARD`, `DUPLICATE_CARD_ID`, `INVALID_EDIT_HISTORY`, `DECK_SIZE_OUT_OF_RANGE`). Policy entries carry the copied (possibly `null`) confidence and the policy note; `raw` is never rewritten.

### Surface snapshot

`git diff 69e69cd..513df79 -- src/domain/__tests__/surface.snapshot.json` changes exactly nine entries, compared case-sensitively by name: `ImportedDeck`, `create`, `createDeck`, `exportCardSvg`, `exportDeckSvg`, `insertCard`, `passResult`, `requestApproval`, `runToEnd`. `interfaceVersion` and `INTERFACE_VERSION` stay 1.2.0. No other entry changed. The list equals the one the review brief names.

### Banned globals and wording

A search of non-test `src/domain` for `Date`, `Math.random`, `setTimeout`, `setInterval`, `requestAnimationFrame`, `fetch`, `window`, `document`, `performance`, `crypto`, `localStorage` finds nothing. No `laser-ready`, `cut-ready` or `machine-ready` text. The word "verified" appears only in profile types, schema keys and "unverified" disclaimers, and in `SVG_CAVEAT` (`svg/exportSvg.ts:18`), which disclaims physical validation. Nothing claims verification.

## Adversarial search

Throwaway script, seeds 1 to 3,000 (LCG), 2 to 5 cards of a 1 x 2 profile (cells with and without raw values), 16 steps each, every public mutating operation including `removeCard`, `insertCard` (fresh, duplicate id, out-of-range index, and a Card copied with history), `duplicateCard` (including a source with history), `reorderCards` (valid and non-permutation), `requestApproval` with and without a policy and with notes `"treated as down"`, `""`, whitespace, a 1,000-character note, a 1,001-character note, `" x "` and `"\n"`, `revokeApproval`, `userEdit` (valid, empty and whitespace notes), `undoEdit`, `setInferred`, `withdrawInference`, plus unknown card ids and read index 5.

| Measure | Count |
|---------|-------|
| Operation attempts | 48,000 |
| Successful operations | 14,663 |
| Approved Decks reached | 3,252 |
| Returned Decks that `validateDeck` rejects | 0 |
| Approved Decks that `validateDeck` rejects | 0 |
| Approved Decks whose effective values, provenance, confidence or evidence differ from those at the last `approve` record | 0 |
| Calls that threw | 0 |

Rejected calls by code (selected): `UNKNOWN_CARD` 7,076, `INVALID_EDIT_HISTORY` 3,701 (history Cards refused by remove, insert and duplicate), `EDIT_NOTE_REQUIRED` 3,878 (edit and policy notes), `UNRESOLVED_CELLS` 1,718, `DECK_APPROVED` 536, `EVIDENCE_TOO_LONG` 734, `OBSERVED_CELL_PROTECTED` 548.

An earlier run of the same script reported 12 drifts; they were a defect in my script (the snapshot was cleared whenever the Deck became unapproved, so a legitimate undo-restored `approved` had nothing to compare with). After keeping the snapshot of the last `approve` record the count is 0.

Targeted cases through casts, all as expected: a hand-built invalid Card is refused by `createDeck` and `insertCard` with `INVALID_DECK`; a hand-built Card with history is refused with `INVALID_EDIT_HISTORY` before validation; a Deck broken by a cast is refused by `requestApproval` with `INVALID_DECK`; `userEdit` with `value: 2` returns an unapproved Deck that `validateDeck` rejects (N2-1). Malformed Cards without `cells` or `history` throw (N2-1).

## Mutation check of the strengthened tests

One implementation line changed at a time in a sandbox copy; "fails" means at least one test failed.

| Mutation | Full suite | Property tests alone |
|----------|-----------|----------------------|
| M1 `setInferred` without `DECK_APPROVED` | fails | `approval.props` fails |
| M2 `removeCard` without the history check | fails | `structure.props` fails |
| M3 `requestApproval` without the final `validateDeck` | fails | `approval.props` passes (arbitrary Decks are valid); `safeguards.test.ts` fails |
| M4 undo restores `approved` whenever `approvalBefore` is `approved` | fails | `approval.props` fails |
| M5 no empty policy note check | fails | not isolated |
| M6, M7 `createDeck`, `insertCard` without validation | fail | `safeguards.test.ts` |
| M8, M9 validator ignores the undo restore rule, or the undo target rule | fail | `validate.props` fails |
| M10 validator accepts a `user-edit` as withdrawal target | passes | see N2-5 |
| M11 undo ignores `lastEntrySequence` | fails | `approval.props` fails |
| M12 undo ignores the last record's Action_Id | passes | redundant clause, see N2-5 |
| M13 no policy note length check | fails | not isolated |
| M14 `userEdit` appends no `unapproved` record | fails | not isolated |
| M15 validator drops the approved-with-unresolved-cell check | fails | not isolated |
| M16 validator drops the entry-count check | fails | not isolated |

No strengthened test passes when the property it names is false, apart from M10 (isolation) and M12 (equivalent).

## Limits of this review

- The random walk covers 1 x 2 profiles and 2 to 5 cards. It is evidence for the approval rule, not a proof.
- Stub functions were checked for signature and TSDoc only. Req 8.19, 11.12 and 7.18 behaviour cannot be tested until tasks for `create`, `runToEnd`, `passResult`, the SVG exporters and `importDeckJson` land; they need example tests then (Req 13.31, N2-6).
- `io/*` and `session/*` apply these operations through `applySessionAction`; the new `INVALID_DECK` and `ReportedError` results of `insertCard` and `requestApproval` were not re-checked there.

## Verdict

All blocking findings of the first review are resolved in code, and the adversarial search found no Deck that `validateDeck` rejects and no approved Deck whose values moved after the last approval. One blocking finding remains: the `runToEnd` TSDoc contradicts Req 8.19 and the S-8 row (comment-only fix). R2-2 and R2-3 are text-only spec edits that should be made in the same change, before the freeze is declared.

VERDICT: FAIL (blocking: R2-1)
