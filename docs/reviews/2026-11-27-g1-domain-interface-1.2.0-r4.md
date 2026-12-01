# Gate G1 re-freeze review, round 4: domain interface 1.2.0

Reviewer: independent Kiro Crew worker (did not write the code or the fixes). Date: 2026-12-01. HEAD `f6248d3`, branch `main`, working tree clean before this document was written.

## Scope

- Whole public surface of `src/domain` (`index.ts`, `__tests__/surface.snapshot.json`) against the current amended spec: `.kiro/specs/card-domain-and-loom-engine/requirements.md` and `design.md` including every amendment record up to "Review 1.2.0 round 3 resolutions"; `.kiro/steering/restoration-principles.md`.
- History: rounds 1 to 3 (`2026-11-27-g1-domain-interface-1.2.0.md`, `-r2.md`, `-r3.md`). Fix under review: `git diff 6d1268c..f6248d3` (Req 5.45, `undoEdit` in `src/domain/card/edit.ts`, regression test in `src/domain/__tests__/safeguards.test.ts`, design text).
- No file under `src/` or `.kiro/` was edited. Nothing was committed. The only write is this document. The throwaway scripts and an extracted copy of `6d1268c` lived in the user temp directory, outside the repository, and are deleted.
- The freeze does not rest on passing tests. Observed only: `npm run typecheck` is clean; `npx vitest --run` gives 26 files, 158 tests passed.
- Recorded non-blocking limits (malformed casts without cells throw; whole-deck validation cost at 10,000 cards; out-of-type `userEdit` or `revokeApproval` returning an unapproved invalid Deck that approval refuses; P29 isolation gap) are not repeated except where this round measured something new.

## Method

1. Read `git diff 6d1268c..f6248d3` in full (spec, design, code, test) and the round 3 document.
2. Read `undoEdit` (`edit.ts:90-143`) line by line against Req 5.14, 5.41, 5.42, 5.45, the design behaviour text (`design.md:587`) and the S-8 row (`design.md:1237`). Read `validateDeck` (`deck/validate.ts`) to see which rules the new validation call enforces.
3. Ran the regression scenario against both `6d1268c` (extracted with `git archive` to a temp directory) and `HEAD`, plus control scenarios: valid edit then undo on an approved Deck, error-order probes, undo on an unapproved Deck, undo after a later edit.
4. Re-read the TSDoc of every implemented function and the design S-8 table (`design.md:1224-1262`) for code lists and order. Stubs are checked by TSDoc only. Only `edit.ts` changed under `src/` since round 3 (`git diff --stat 6d1268c..f6248d3 -- src`), so the round 3 line-by-line reading of the other implementations still stands.
5. Adversarial search through public calls (details and numbers below), run on `HEAD` and, as a control that the search can see R3-1, on `6d1268c`.
6. `git diff --stat 513df79 HEAD -- src/domain/index.ts src/domain/__tests__/surface.snapshot.json`; search of non-test `src/domain` for banned globals and for ready or verification wording.

## Status table

| ID | Status | Evidence |
|----|--------|----------|
| R3-1 `undoEdit` could restore `approved` over a Deck `validateDeck` rejects | RESOLVED | `src/domain/card/edit.ts:131-141` builds the candidate approved Deck and returns it only if `validateDeck(restored).ok`; otherwise falls through to the `unapproved` path. Req 5.45 (`requirements.md:190`), `design.md:587`, TSDoc `edit.ts:95-96`. Reproduced on `6d1268c` (approved, invalid), not on `HEAD` (unapproved). |
| NB-1 `createDeck` and `insertCard` paragraphs omit `INVALID_DECK` | RESOLVED | `design.md:598` ends with `INVALID_DECK` (Req 6.17); the `insertCard` list in the structure-operations bullet now ends with `INVALID_DECK`. Same as S-8 (`design.md:1239`), TSDoc `deck.ts:48-52`, `deck.ts:118-122`. |
| NB-2 weaker `create` phrasing | PARTIAL, non-blocking | `design.md:526` now says "validateDeck first, before every other check (Req 8.19)". Req 8.18 (`requirements.md:264`) still lists its precondition order without naming the fresh check, but Req 8.19 (`:265`) states the check precedes every other check. The two do not contradict. See F-3. |
| NB-3 `requestApproval` ignores `policy.ambiguousAs` | ACCEPTED-BY-SPEC (type-only guard) | `AmbiguousAsDownPolicy.ambiguousAs` is typed `"down"` only (`approval.ts:25-26`); the code never reads it. A cast `"up"` behaved as `"down"` in the search with the policy note recorded and the value 0. No restoration-principle impact. |
| NB-4 out-of-type `userEdit`, `revokeApproval` return unapproved invalid Decks | ACCEPTED-BY-SPEC (recorded limit) | `requestApproval` refuses to approve them (Req 5.44). The search below shows the same class for `undoEdit`, `withdrawInference` and `setInferred` with an out-of-type Action_Id: unapproved, never approved. |

## `undoEdit` against Req 5.14, 5.41, 5.42, 5.45

Code: `src/domain/card/edit.ts:101-143`.

- Check order unchanged and as documented: `locateCell` gives `UNKNOWN_CARD`, then `READ_INDEX_OUT_OF_RANGE` (`:105`), `checkActionIdFree` gives `DUPLICATE_ACTION_ID` (`:107`), the latest-entry test gives `NOTHING_TO_UNDO` (`:111-114`). Probe on `HEAD`: `UNKNOWN_CARD` for an unknown card with a used id, `READ_INDEX_OUT_OF_RANGE` for index 9 with a used id, `DUPLICATE_ACTION_ID` before `NOTHING_TO_UNDO`, then `NOTHING_TO_UNDO`. This matches the S-8 row (`design.md:1237`) and the TSDoc (`edit.ts:98-99`). No new error code and no new error path were added; the validation failure is not an error (Req 5.45, "the undo itself succeeds").
- Req 5.41 conditions are computed unchanged at `:125-131` (`approvalBefore` is `approved`, `latest.sequence === deck.lastEntrySequence`, last record `unapproved`, cause `edit`, same Action_Id). Otherwise the target is `unapproved` and no `approved` record is appended (probe: approved Deck, edit cell 0, edit cell 1, undo cell 0 gives records `init, approve, edit` only).
- Req 5.45: only the `approved` target is validated (`:133-138`). The candidate is built with the `approved` record appended, which is the Deck that would be returned, so the validator sees the real result. On failure the code falls to `:139-142`.
- Append at most one approval record: the fallback appends an `unapproved` record only when `lastApprovalState(deck) !== "unapproved"` (`:140`). On the path that reaches it from the approved target, the last record is the `unapproved` edit record, so none is appended. For an edit made on an unapproved Deck the same line yields at most one `unapproved` record (probe: `init` only after edit and undo on an unapproved Deck). Each path appends at most one record.
- Req 5.42: the only `approved` record `undoEdit` appends is the one at `:136`, guarded by the 5.41 conditions and by validation. Search: 0 approved Decks failed validation (below).
- Req 5.14: values and provenance are restored by the `undo` entry (`:117-122`), unchanged by the fix.
- No entry is modified; `restored` is built from a fresh array by `appendEntries`; the input Deck is not mutated (unchanged helper).
- Restoration principle check: the fix never turns an invalid edit into an approved Deck, and never silently repairs the invalid entry (it stays in the history and the validator keeps rejecting the Deck). It appends `unapproved`, the conservative state. No restoration principle is weakened.
- Regression test (`safeguards.test.ts:151-161`): approves a valid Deck, applies `userEdit` with `value: 2` (cast), asserts `unapproved`, undoes it, asserts `unapproved` and `validateDeck(undone).ok === false`. I ran the same calls on `6d1268c`: result `approved`, `validateDeck` false, records `init, approve, edit, approve/undo`. On `HEAD`: `unapproved`, `validateDeck` false, records `init, approve, edit`. The test therefore fails on the old code and passes on the new, and reproduces R3-1. It covers the failure path only; the success path (valid edit then undo restores `approved`, one record) is covered by the earlier "undo after a re-approval" and Req 13.30 examples, and I confirmed it by probe (`approved`, valid, records `init, approve, edit, approve/undo`).

## Findings

### F-1 NON-BLOCKING: validation cost on the restoring undo

- `edit.ts:137` runs a whole-deck `validateDeck` on each undo that restores `approved`. This is the same cost class as the recorded 10,000-card limit and applies only on that path. Carry to `bench:domain`; no contract effect.

### F-2 NON-BLOCKING (same class as NB-4): out-of-type arguments to `undoEdit`, `withdrawInference`, `setInferred`

- With an out-of-type Action_Id (`""`, `5`, `null`, `undefined`, `{}`), these functions return an `unapproved` Deck that `validateDeck` rejects. None returns an approved one (search below). Approval refuses each such Deck (Req 5.44), and `undoEdit` itself falls back to `unapproved` over it (Req 5.45). This extends the recorded `userEdit` and `revokeApproval` limit by three functions and adds no new risk. A runtime Action_Id shape check in `checkActionIdFree` would close the whole class with one change and no signature change, but the contract does not require it. Not blocking.

### F-3 SPEC-GAP (text only): Req 5.45 is not carried into every cross-reference

- `requirements.md:158` (Req 5.14) and `:187` (Req 5.42) still describe the narrowed undo by Req 5.41 alone; Req 5.45 narrows it further. The statements remain true (5.45 only removes cases), so nothing contradicts. 
- `design.md:1456` (traceability row `5.14, 5.41, 5.42`) does not list 5.45. Add `5.45` and the regression test. `requirements.md:264` (Req 8.18) does not mention that Req 8.19 precedes its list (NB-2 residue).
- One clause or row each; no signature or behaviour consequence.

### F-4 NON-BLOCKING: no Req 13 criterion requires a 5.45 test

- The regression test exists (`safeguards.test.ts:151`) but Req 13.30 and 13.31 do not name it. Adding a clause keeps the test from being deleted unnoticed. Text only.

## Check of every exported function against the spec (disagreements only)

None. Signatures in `index.ts` equal the snapshot (below) and the design signatures; TSDoc code lists and order match S-8 and the requirements for `createCard`, `getCell`, `userEdit`, `undoEdit`, `setInferred`, `withdrawInference`, `createDeck`, `reorderCards`, `insertCard`, `removeCard`, `duplicateCard`, `requestApproval`, `revokeApproval`, `compareCells`, `deriveDamagedDeck`, `validateDeck`, and for the stub groups (`create`, `runToEnd`, `passResult`, SVG export, JSON and session functions, `bitmapToDeck`), which are read by TSDoc only. The implemented functions follow their documented order: `edit.ts:61-67` (`userEdit`), `:105-114` (`undoEdit`), `:180-` (`setInferred`), `:248-` (`withdrawInference`) and, by round 3 reading and an unchanged diff, `deck.ts` and `approval.ts`. The search below also found no returned error code out of order for the cases it exercises.

## Adversarial search

Throwaway script outside the repository (deleted). LCG seeds 1 to 4,000 (`seed = s * 7919`), 2 to 5 cards on a 1 x 2 profile (cards with raw values, with none, with hole likelihoods), 20 steps per run, 80,000 attempts per run, 15 operation kinds (`userEdit`, `undoEdit`, `setInferred`, `withdrawInference`, `requestApproval` with and without policy, `revokeApproval`, `removeCard`, `insertCard`, `duplicateCard`, `reorderCards`) weighted towards edit, undo and approval. Notes empty, whitespace, 1,000 and 1,001 characters; policy notes the same; unknown card ids; read indices 5, -1 and 1.5; reused Action_Ids; insert of hand-built invalid cards (observed without a value, out-of-range confidence, wrong cell count) and of cards copied with history; insert positions out of range, `NaN` and negative; non-permutation reorders. "Cast" runs add out-of-type values (`2`, `"1"`, `null`, `-1`, `undefined`, `1.5`, `NaN`, `true`, `{}`), out-of-type Action_Ids (`""`, `5`, `null`, `undefined`, `{}`), non-string edit notes and `ambiguousAs: "up"`.

After every successful call: `validateDeck` on the returned Deck; for every approved Deck, the effective values, provenance, confidence and evidence of every cell compared with the snapshot taken when the last `approve` record was appended (an `undo`-restored approval compares with that earlier snapshot).

| Run | Attempts | Successful | Approved Decks reached | Returned Decks rejected by `validateDeck` | Approved Decks rejected by `validateDeck` | Approved Decks with values differing from their last approved record | Calls that threw | `undoEdit` calls that restored `approved` |
|-----|----------|-----------|------------------------|-------------------------------------------|-------------------------------------------|---------------------------------------------------------------------|------------------|-----------------------------------------|
| A. `HEAD`, typed arguments and hand-built cards | 80,000 | 16,345 | 2,977 | 0 | 0 | 0 | 0 | 29 |
| B. `HEAD`, plus out-of-type arguments, stop at the first invalid Deck of each run | 66,374 | 12,522 | 2,242 | 1,387 | 0 | 0 | 0 | 8 |
| C. `HEAD`, as B without stopping (continues from invalid Decks) | 80,000 | 14,541 | 2,242 | 3,406 | 0 | 0 | 0 | 8 |
| D. `6d1268c` (control), as B | 66,376 | 12,523 | 2,243 | 1,388 | 1 | 0 | 0 | 9 |
| E. `6d1268c` (control), as C | 80,000 | 14,541 | 2,258 | 3,406 | 16 | 0 | 0 | 24 |

- Run A, run B and run C find 0 approved Decks failing `validateDeck` and 0 approved Decks whose effective values differ from their last approved record. The only operations that appended an `approved` record were `requestApproval` and the narrowed `undoEdit`.
- Controls D and E show the search can see R3-1: 1 and 16 approved invalid Decks on `6d1268c`, all produced by `undoEdit`. The difference between E (16) and C (0) is the fix; the other counters are equal between old and new, as the fix touches nothing else.
- Run C attribution of the 3,406 returned invalid (all unapproved) Decks, by operation: `userEdit` 1,830, `revokeApproval` 1,146, `undoEdit` 291, `withdrawInference` 87, `setInferred` 52; none from `requestApproval`, `insertCard`, `removeCard`, `duplicateCard`, `reorderCards` (all validated or structural). The `undoEdit`, `withdrawInference` and `setInferred` shares come from out-of-type Action_Ids (F-2).
- Run A had 0 invalid returns, so for typed callers and hand-built Cards every returned Deck validates.
- No call threw in any run. The recorded limit (malformed casts without cells throw) was not exercised by this input set.
- Spot probes: the regression case (above), a valid edit then undo, an undo after a later edit, an undo on an unapproved Deck, and the four error-order cases, all as documented.

## Surface snapshot, globals, wording

- `git diff --stat 513df79 HEAD -- src/domain/index.ts src/domain/__tests__/surface.snapshot.json` is empty (exit 0). `INTERFACE_VERSION` is 1.2.0. The fix changed no signature: `git diff --stat 6d1268c..f6248d3 -- src` lists only `edit.ts` and `safeguards.test.ts`.
- Non-test `src/domain`: no `Date`, `Math.random`, `setTimeout`, `setInterval`, `requestAnimationFrame`, `fetch`, `window`, `performance`, `crypto`, `localStorage`, `process`, `navigator`, `Intl`. The two matches for `document` are the words "document order" in comments (`io/canonicalJson.ts:57`, `io/schema.ts:693`). The new `edit.ts` import of `../deck/validate` adds no global.
- No `laser-ready`, `cut-ready` or `machine-ready`. "verified" occurs in profile status fields, "unverified" notes and `SVG_CAVEAT` (`svg/exportSvg.ts:18`), which disclaims physical validation. Nothing claims verification.

## Limits of this review

- 1 x 2 profile, 2 to 5 cards: evidence for the invariants, not a proof. The approval-snapshot comparison relies on effective values, provenance, confidence and evidence; history contents are covered by `validateDeck`.
- Stubs checked for signature and TSDoc only. `validateDeck` internals were read for the rules the undo depends on, not re-audited.
- `docs/domain-errors.md` (Req 16.4) is owned by a later task.

## Summary

The R3-1 fix is correct and minimal. `undoEdit` keeps its check order, follows Req 5.14, 5.41, 5.42 and 5.45, appends at most one approval record, and never returned an approved Deck that `validateDeck` rejects in 226,000 adversarial attempts, while the same search finds 16 on the previous commit. The regression test fails on the old code. The surface is unchanged since `513df79`. The remaining findings are text cross-references and recorded limits.

VERDICT: PASS
