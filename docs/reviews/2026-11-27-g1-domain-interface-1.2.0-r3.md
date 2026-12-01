# Gate G1 re-freeze review, round 3: domain interface 1.2.0

Reviewer: independent Kiro Crew worker (did not write the code or the fixes). Date: 2026-12-01. HEAD `6d1268c`, branch `main`, working tree clean.

## Scope

- Public surface of `src/domain` (`index.ts`, unchanged since `513df79`) against the amended spec: `requirements.md` and `design.md`, including "Approval integrity resolutions", "Review 1.2.0 resolutions" and "Review 1.2.0 round 2 resolutions"; `.kiro/steering/restoration-principles.md`.
- History: `docs/reviews/2026-11-27-g1-domain-interface-1.2.0.md` (FAIL B-1 to B-3), `...-r2.md` (FAIL R2-1; R2-2, R2-3, G-4). Fixes: `git diff 513df79..6d1268c`.
- No file under `src/` or `.kiro/` was edited. Nothing was committed. The only write is this document. The throwaway search scripts lived outside the repository and are deleted.
- The freeze does not rest on passing tests. `npm run typecheck` is clean and `npx vitest --run` gives 26 files, 157 tests passed (observed only).

## Method

1. Read `git diff 513df79..6d1268c` in full, then the round 2 document.
2. Read every implemented function (`card/card.ts`, `card/edit.ts`, `deck/deck.ts`, `deck/approval.ts`, `deck/internal.ts`) line by line against its TSDoc, the design behaviour paragraphs (`design.md:583-600`), the S-8 table (`design.md:1227-1257`) and the requirements. Read the TSDoc of every signature stub (`loom/*`, `svg/exportSvg.ts`, `io/*`, `session/*`, `bitmap/bitmapToDeck.ts`) against the S-8 table.
3. Adversarial search through public calls (script described below), then a deterministic probe for each anomaly.
4. Compared the surface snapshot with `513df79`, and its declarations with the design signatures.
5. Searched non-test `src/domain` for banned globals and for ready or verification wording.

## Status of round 2 findings

| ID | Status | Evidence |
|----|--------|----------|
| R2-1 `runToEnd` TSDoc omitted `INVALID_DECK` | RESOLVED | `src/domain/loom/simulation.ts:61-62` now starts the list with `INVALID_DECK` (fresh `validateDeck`, Req 8.19). Matches `create` (`:14-19`) and the S-8 row `design.md:1242`. Comment-only change. |
| R2-2 design paragraphs contradict the S-8 rows | RESOLVED, residue NB-1 | `requestApproval` paragraph (`design.md:601`) now lists `DUPLICATE_ACTION_ID`, `EDIT_NOTE_REQUIRED`, `EVIDENCE_TOO_LONG`, `UNRESOLVED_CELLS`, derived-id `DUPLICATE_ACTION_ID`, `INVALID_DECK`, identical to S-8 `design.md:1240`, TSDoc `approval.ts:54-57` and code `:63-131`. `userEdit` paragraph (`design.md:586`) and TSDoc (`edit.ts:57`) say "empty or whitespace-only note, Req 5.10"; code `edit.ts:64` agrees. Q3 (`design.md:1341`) is marked `[RESOLVED]` by Req 5.41, 5.42. |
| R2-3 position of `INVALID_DECK` in Req 8.19 | RESOLVED, residue NB-2 | `requirements.md:264` now says the check precedes every other check, including the configuration checks and `DECK_NOT_APPROVED`. Same as S-8 and the TSDoc of `create`, `runToEnd`, `passResult`, `exportCardSvg`, `exportDeckSvg`. |
| G-4 `SEED_AUX_DAMAGE` 20260193 missing from the register | RESOLVED | `design.md:1164` row added; range reserved now 20260194 to 20260199. |
| N2-1 malformed casts throw; `userEdit` does not check `value` | OPEN, escalated: see R3-1 | The throw cases are the recorded limit. The unchecked `value` is not harmless: see R3-1. |
| N2-2 `userEdit` TSDoc "empty note" | RESOLVED | `edit.ts:57`. |
| N2-3 validation cost at the 10,000-card limit | ACCEPTED (recorded limit) | Carry to `bench:domain`. |
| N2-4 policy note length not enforced by the validator | OPEN, non-blocking | `validate.ts` still checks only that the note has text. Adding a cap later adds a rejection, so decide before the freeze only if wanted. |
| N2-5 P29 isolation (M10), redundant undo guard (M12) | ACCEPTED (recorded limit) | Unchanged. |
| N2-6 `create` + `INVALID_DECK` example test (Req 13.31) | OPEN, carried | `create` is still a stub. Add the test in the loom task. |
| N-3.2, N-3.3 (P9, P8, P26 gaps) | OPEN, non-blocking | Req 13.31 does not require them. |
| N-3.5 (P6 undo corruptions thin) | PARTIAL, non-blocking | Unchanged. |
| N-3.7 edit, re-approve, undo example | RESOLVED | `safeguards.test.ts:132` ("undo after a re-approval") asserts the record list `init, approve, edit, approve, undo` and that the Deck ends `unapproved` and valid. I also confirmed the behaviour in the search below. |
| N-1, N-2, N-4, N-5 | unchanged, non-blocking | `docs/domain-errors.md` still does not exist (Req 16.4); owned by a later task. |

## Findings

### R3-1 BLOCKING: `undoEdit` can return an `approved` Deck that `validateDeck` rejects

- Where: `src/domain/card/edit.ts:59-85` (`userEdit` does not check that `value` is 0 or 1, nor the Action_Id shape) combined with `edit.ts:120-133` (`undoEdit` restores `approved` without validating the result).
- Spec: Req 5.44 ("so that no operation returns an approved Deck that the validator rejects"), Req 5.41, 5.42, and the design behaviour text for `undoEdit` (`design.md:587`).
- Reproduction (public calls, one out-of-type argument): approve a valid Deck; `userEdit(deck, { value: 2 as any, ... })` returns an `unapproved` Deck that `validateDeck` rejects; `undoEdit` of that edit satisfies the Req 5.41 conditions and appends an `approved` record. Probe output: `value-2 edit then undo: validateDeck(edit result) false, approval approved, validateDeck(undo result) false`. The undo does not repair the invalid `newValue`, because no entry is ever removed.
- Round 2 (N2-1) argued that a later `requestApproval` refuses such a Deck, so no approved invalid Deck results. That is true for `requestApproval` only. The narrowed undo is the second operation that appends `approved` (Req 5.42), and it has no validation step. In the 80,000-attempt search that included casts, 5 approved Decks failed `validateDeck`, all through this path.
- Reach: out-of-type input only (`Bit` is typed). Typed callers cannot trigger it. It still breaks the stated invariant for any caller that passes untyped data (JSON payloads reach `userEdit` through `applySessionAction`; that function checks payload shape, and is a stub today).
- Fix, no signature change and no new code: in `undoEdit`, compute the result and append the `approved` record only when `validateDeck` accepts the resulting Deck, otherwise append `unapproved` (Req 5.41 already says "otherwise leave the Deck unapproved"). Amend Req 5.42 or 5.44 by one sentence so the rule covers the undo. A cheaper alternative is a runtime guard in `userEdit` (`value` must be 0 or 1), which adds a code to its S-8 row (a minor-version change allowed by the design) but leaves other cast fields (Action_Id shape) open. I recommend the `undoEdit` guard, since it closes every cast source at one place. Add one example test.
- Why before the freeze: the fix changes documented semantics of a frozen function (the conditions under which `undoEdit` restores `approved`), so it belongs in 1.2.0, not after the freeze.

### NB-1 NON-BLOCKING (text): `createDeck` paragraph omits `INVALID_DECK`

- `design.md:598` lists the `createDeck` checks and ends at `INVALID_EDIT_HISTORY`. `design.md:594`, the S-8 row (`:1239`), Req 6.17, the TSDoc (`deck.ts:50-51`) and the code (`deck.ts:78`) include `INVALID_DECK` last. One clause to add. The `insertCard` list at `design.md:592` also ends before `INVALID_DECK`; `:594` covers it.

### NB-2 NON-BLOCKING (text): two weaker phrasings remain

- `design.md:526` comment on `create`: "validateDeck before DECK_NOT_APPROVED". True, but weaker than Req 8.19 and S-8 ("first"). `requirements.md` Req 8.18 lists the precondition order starting at configuration validity without saying Req 8.19 precedes it. Neither contradicts the contract; align the wording when the loom task is written.

### NB-3 NON-BLOCKING: `requestApproval` ignores `policy.ambiguousAs`

- `approval.ts:65-72` never reads `ambiguousAs`; a cast `"up"` is treated as `"down"` (probe returned a valid Deck). Type-only guard, no restoration-principle impact because the note is recorded and the value is the documented 0.

### NB-4 NON-BLOCKING: other cast results that fail validation but are `unapproved`

- `userEdit` with a non-string or empty Action_Id, `userEdit` with `value` outside 0 and 1, and `revokeApproval` with a non-string Action_Id each return an `unapproved` Deck that `validateDeck` rejects (counts below). `requestApproval` refuses to approve any of them (Req 5.44). Covered by the fix of R3-1 as far as approval is concerned.

## Check of every exported function against the spec

| Function | Signature and TSDoc against Req and S-8 | Implementation order |
|----------|----------------------------------------|----------------------|
| `createCard` | agrees (Req 12.10; no order beyond the list) | `card.ts:116-140` follows |
| `getCell`, `getCellByCardAndIndex` | `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE` | `internal.ts:55-72` follows |
| `userEdit` | agrees (design:586, S-8, TSDoc `edit.ts:56-57`) | `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE`, `DUPLICATE_ACTION_ID`, `EDIT_NOTE_REQUIRED`, `EVIDENCE_TOO_LONG` at `edit.ts:60-67`; `approvalBefore` recorded; `unapproved` record on an approved Deck. No value check: R3-1 |
| `undoEdit` | agrees; approval rule per Req 5.41 | `edit.ts:102-133` follows; latest entry must be a `user-edit` (so unreversed); approved restore needs `approvalBefore`, sequence equal to `lastEntrySequence`, and last record `unapproved`/`edit`/same Action_Id. No validation: R3-1 |
| `setInferred` | agrees (Req 5.34 to 5.40) | `edit.ts:172-208`: locate, duplicate id, `DECK_APPROVED`, observed/provenance/value rules, evidence, probability, `OBSERVED_CELL_PROTECTED`, `INVALID_EDIT` |
| `withdrawInference`, `latestLiveEntry` | agrees | `edit.ts:239-263` follows; `unapproved` record when approved |
| `createDeck` | agrees with S-8, Req 6.17, Req 12.14 (`Result<Deck, ReportedError>`); paragraph residue NB-1 | `deck.ts:59-85`: size, duplicate card id, cell count, history, validate last |
| `reorderCards` | agrees | `deck.ts:93-110` |
| `insertCard` | agrees with `design.md:592,594`, S-8 | `deck.ts:124-144`: duplicate id, index, cell count, duplicate card id, history, size, validate last |
| `removeCard` | agrees (Req 6.16, S-8) | `deck.ts:153-164`: duplicate id, unknown, history, size |
| `duplicateCard` | agrees | `deck.ts:175-195` |
| `requestApproval` | agrees across design paragraph, S-8, Req 5.43, 5.44, TSDoc | `approval.ts:63-131`: duplicate id, note empty, note long, unresolved, derived id duplicate, validate. The note is checked even when no cell is unresolved, which agrees with S-8 |
| `revokeApproval`, `currentApproval`, `approvalHistory` | agrees | trivial |
| `validateDeck`, `deckEquals`, `compareCells`, `deriveDamagedDeck` | `compareCells` and `deriveDamagedDeck` return `ReportedError`; TSDoc order agrees with S-8 | not re-read beyond TSDoc (unchanged since the first review) |
| `create`, `runToEnd`, `passResult` (stubs) | TSDoc starts with `INVALID_DECK`, then the configuration and interpreter codes, as in Req 8.19 and S-8. `runToEnd` fixed (R2-1) | stubs |
| `exportCardSvg`, `exportDeckSvg` (stubs) | TSDoc: `INVALID_DECK` first, then options, profile id, dimensions, `UNKNOWN_CARD`; matches S-8 and Req 11.12 | stubs |
| `exportDeckJson`, `importDeckJson`, `migrateToCurrent` | order agrees with S-8 and "JSON serialization"; `ImportedDeck.meta.approvalImported` present (Req 7.18) | stubs |
| `createSession`, `appendAction`, `applySessionAction`, `exportSessionLog`, `importSessionLog`, `replaySession`, `replaySessionJson`, `stateDigest` | TSDoc orders agree with S-8 rows | stubs |
| `makeLoomConfig`, `validateLoomConfig`, `bitmapToDeck`, `fabric*`, `decodeCard`, `step` and the other simulation functions | agree | stubs |

The eight `ReportedError` functions read `Result<..., ReportedError>` in the snapshot: `createDeck`, `insertCard`, `requestApproval`, `create`, `runToEnd`, `passResult`, `exportCardSvg`, `exportDeckSvg`; the design signatures at `design.md:499, 526, 532, 571, 573, 580, 849, 850` are the same.

## Adversarial search

Throwaway scripts outside the repository (deleted), LCG seeds 1 to 4,000, 2 to 5 cards on a 1 x 2 profile (cards with raw values, with none, with hole likelihoods and initial evidence), 20 steps per run, 16 operation kinds: `userEdit` (valid, empty, whitespace, long notes), `undoEdit`, `setInferred` (all provenances, values, confidences including `NaN` and `null`, long and empty evidence), `withdrawInference`, `requestApproval` (with and without policy, notes empty, whitespace, 1,000 and 1,001 characters, newline), `revokeApproval`, `removeCard`, `insertCard` (fresh cards, duplicates, indices out of range and `NaN`, eight kinds of hand-built invalid Card, cards copied with history), `duplicateCard`, `reorderCards` (valid and non-permutation), unknown card ids, read indices 5, -1 and 1.5, reused action ids. Each returned Deck was checked with `validateDeck`; each approved Deck had its effective values, provenance, confidence and evidence compared with the snapshot taken when its approve record was appended (an undo-restored `approved` compares with the earlier snapshot). Hand-built probes: a Deck with a forged `approved` record and a corrupted cell fed to `requestApproval`, `insertCard`, `userEdit` and `undoEdit`.

| Run | Attempts | Successful | Approved Decks reached | Returned Decks rejected by `validateDeck` | Approved Decks rejected | Approved Decks with values differing from the last approval | Calls that threw |
|-----|----------|-----------|------------------------|-------------------------------------------|-------------------------|-------------------------------------------------------------|------------------|
| A: public typed calls and hand-built Cards, no out-of-type arguments | 80,000 | 30,989 | 16,415 | 0 | 0 | 0 | 0 |
| B: A plus out-of-type arguments (`value` 2, `"1"`, `null`, -1; Action_Id `""`, 5, `null`; `ambiguousAs` `"up"`) | 80,000 | 27,434 | 10,762 | 1,744 | 5 | 0 | 0 |

- Run A also fed 5,138 forged-approved, corrupted Decks to `requestApproval` and `insertCard`: every returned Deck validated, and `requestApproval` returned `INVALID_DECK` for the corrupted ones.
- Run B, first-failure attribution (658 runs stopped at the first invalid Deck, a repeat with early stop): `userEdit` with an out-of-type `value` 304, `revokeApproval` with an out-of-type Action_Id 247, `userEdit` with an out-of-type Action_Id 107. All three results were `unapproved`. The 5 approved failures come from R3-1 (edit then undo on an approved Deck); I reproduced the case deterministically.
- Run B in the earlier configuration without early stop continued from invalid Decks, which explains the larger count 1,744; the cause counts above are the clean attribution.
- Rejected calls by code in run A, selected: `UNKNOWN_CARD` 6,701, `READ_INDEX_OUT_OF_RANGE` 6,619, `DUPLICATE_CARD_ID` 5,963, `DUPLICATE_ACTION_ID` 5,105, `EDIT_NOTE_REQUIRED` 3,059, `UNRESOLVED_CELLS` 3,456, `INVALID_EDIT_HISTORY` 2,833, `CARD_INDEX_OUT_OF_RANGE` 2,705, `NOTHING_TO_UNDO` 1,987, `EVIDENCE_TOO_LONG` 1,231, `DECK_APPROVED` 874.
- Policy notes, structure operations (`removeCard`, `insertCard`, `duplicateCard`, `reorderCards`) and undo after re-approval produced no approved Deck whose values moved, and no `approved` record from any operation other than `requestApproval` and the narrowed undo.

## Surface snapshot

`git diff 513df79 HEAD -- src/domain/__tests__/surface.snapshot.json` and `-- src/domain/index.ts` are empty. `interfaceVersion` and `INTERFACE_VERSION` are 1.2.0. The declarations of the nine entries changed in `513df79` (`ImportedDeck`, `create`, `createDeck`, `exportCardSvg`, `exportDeckSvg`, `insertCard`, `passResult`, `requestApproval`, `runToEnd`) match the design signatures, including `ImportedDeck.meta.approvalImported: boolean`.

## Banned globals and wording

- Non-test `src/domain`: no `Date`, `Math.random`, `setTimeout`, `setInterval`, `requestAnimationFrame`, `fetch`, `window`, `performance`, `crypto` or `localStorage`. The two hits for `document` and `fetch` are the words "document order" in comments (`canonicalJson.ts:57`, `schema.ts:693`).
- No `laser-ready`, `cut-ready` or `machine-ready`. "verified" occurs only in profile status fields, "unverified" notes and `SVG_CAVEAT` (`svg/exportSvg.ts:18`), which disclaims physical validation. "validated" appears as `validated(...)` helper and in the same caveat. Nothing claims verification.

## Limits of this review

- 1 x 2 profile and 2 to 5 cards; evidence for the invariants, not a proof.
- Stubs were checked for signature and TSDoc only. `validateDeck` internals were not re-read beyond the Action_Id and undo rules.
- `docs/domain-errors.md` is absent (Req 16.4), owned by a later task.

## Summary

Round 2's blocking finding and its text gaps are fixed, and the surface is unchanged. One blocking defect remains: the narrowed undo can restore `approved` over a Deck that `validateDeck` rejects when the earlier `userEdit` received an out-of-type argument. It is reachable only by untyped input, but it contradicts the stated rule of Req 5.44 and the fix changes documented semantics, so it should be made before the freeze.

VERDICT: FAIL (blocking: R3-1)
