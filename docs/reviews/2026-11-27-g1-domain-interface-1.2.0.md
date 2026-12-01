# G1 re-freeze review: domain interface 1.2.0

Date: 2026-12-01 (file named for the review series). Reviewer: independent, did not write the code or the 1.2.0 amendment.
Repository HEAD: `69e69cd` on `main`. Baseline: tag `domain-freeze-1.1.0`.

## Scope

`git diff domain-freeze-1.1.0..HEAD -- src/domain`: task 6 implementation of `card/card.ts`, `card/edit.ts`, `deck/deck.ts`, `deck/approval.ts`, `deck/validate.ts`, `deck/compare.ts`, `deck/internal.ts`, plus `result.ts`, `index.ts`, the surface snapshot and the tests. Checked against the current `requirements.md` and `design.md` (including "Approval integrity resolutions (interface version 1.2.0)" and the earlier G1 records), `restoration-principles.md`, and the 1.1.0 round 3 review.

Not reviewed: `io/*`, `session/*`, `loom/*`, `svg/*`, `bitmap/*` (unchanged since 1.1.0 or still stubs; `exportDeckJson` still throws `NOT_IMPLEMENTED`). `docs/domain-errors.md` does not exist yet, so Req 16.4 sync is not checkable.

## Method

1. Read the amended spec (Req 5.8 to 5.42, 6, 13.27 to 13.30, 16.1; design "Deck operations", "Validation", S-8 table, Properties 6 to 11, 25, 26, 29, seed register).
2. Read every changed source file line by line against the documented check orders and rules. Comments were not trusted.
3. Ran a throwaway probe (outside `src/`, since deleted; `git status` clean afterwards):
   - Targeted scripts for the cases found below.
   - A seeded random walk (LCG seeds 1 to 3000, 2-card 1x2 profile, 14 operations each, every public mutating operation including the four structure operations, `requestApproval` with and without policy, `revokeApproval`). After every successful step, if the deck was `approved`, it was compared with a snapshot of all effective views taken at the last `approve`-cause record, and passed through `validateDeck`.
4. Diffed the surface snapshot. Ran `npm run typecheck` (clean) and `npx vitest --run src/domain` (25 files, 139 tests pass). These were observations only, not evidence for the verdict.
5. Counted which corruptions the P6 and P29 generators actually produce (`fc.sample` with the register seeds).

## Result summary

| ID | Tag | Title |
|----|-----|-------|
| B-1 | BLOCKING | `removeCard` on a card with history yields a Deck that `validateDeck` rejects |
| B-2 | BLOCKING | `requestApproval` with an empty or whitespace policy note yields an approved Deck that `validateDeck` rejects |
| B-3 | BLOCKING | TSDoc of `userEdit`, `undoEdit`, `setInferred` lost its error-code and check-order lines; `DECK_APPROVED` is not documented |
| G-1 | SPEC-GAP (decide before freeze) | Cell invariants are not checked by `createDeck`, `insertCard`, `duplicateCard`, `requestApproval` |
| G-2 | SPEC-GAP (decide with B-2) | Policy note rules: length, whitespace; `userEdit` whitespace-only note |
| G-3 | SPEC-GAP (may follow the freeze) | `approvalBefore` and approval cause chain are not cross-checked by the validator |
| G-4 | SPEC-GAP (documentation) | `SEED_AUX_DAMAGE` 20260193 is not in the design seed register |
| N-1 to N-5 | NON-BLOCKING | See below |

## Findings

### B-1 BLOCKING: `removeCard` of a card with history produces an invalid Deck

- Code: `src/domain/deck/deck.ts:138-146` removes the card and `withCards` (`deck.ts:22-31`) keeps `lastEntrySequence` unchanged. Entries of the removed card disappear.
- Rule violated: design "Validation", History bullet: entry `sequence` values form `1..lastEntrySequence` with no gap; `src/domain/deck/validate.ts:349-372` enforces it (`sequences.length !== lastEntrySequence` gives `INVALID_EDIT_HISTORY`). Req 6.5 and 6.15 (tampered or inconsistent sequence is `INVALID_EDIT_HISTORY`). Req 6.7 requires remove to return a valid new Deck.
- Reproduction (public calls): `createDeck` with cards a, b; `userEdit` on a; `removeCard(a)`. `validateDeck` returns `INVALID_DECK` with `INVALID_EDIT_HISTORY` at `lastEntrySequence`: "0 entries but lastEntrySequence is 1". The random walk found 6 such decks, all with this violation, in seeds 3, 7, 18, 34. Several were `approved` decks (`approve` after the remove), so this also meets the "approved deck that `validateDeck` rejects" criterion. `exportDeckJson` will validate before writing (design S-8 row), so the Deck could not be exported once task 8 lands. Req 13.30 asks that approved Decks reached through public operations pass `validateDeck`.
- Why the tests missed it: Property 11 (`structure.props.test.ts`) never calls `validateDeck` on the result, and Properties 8, 10 and 26 do not generate structure operations.
- Freeze impact: every fix changes documented semantics, so the choice must be recorded in the spec before the freeze. Options: (a) `removeCard` rejects a card with history with `INVALID_EDIT_HISTORY`, as `insertCard` and `duplicateCard` do (adds a code to the `removeCard` S-8 row; recommended, simplest, consistent with Req 6.13); (b) relax the validator to "strictly increasing, unique, at most `lastEntrySequence`" (changes the Validation section and Req 6.5); (c) renumber on remove (breaks "byte for byte" preservation).

### B-2 BLOCKING: empty or whitespace policy note gives an approved Deck that fails validation

- Code: `src/domain/deck/approval.ts:101` writes `policyNote: i.policy.note` without checking it. `validate.ts:332` and `validate.ts:336` use `hasText(entry.policyNote)`, so an empty or whitespace note makes the policy entry invalid (`INVALID_PROVENANCE` for the value, `PROBABILITY_OUT_OF_RANGE` for the copied `null` confidence).
- Reproduction: Deck with one cell without a value; `requestApproval(deck, { actionId: "a1", policy: { ambiguousAs: "down", note: "" } })` returns ok and `currentApproval` is `approved`. `validateDeck` then returns `INVALID_PROVENANCE@cards[0].cells[0].history[0].value` and `PROBABILITY_OUT_OF_RANGE@...history[0].confidence`. Same for `"   "`.
- Rule violated: Req 5.22 and 5.35 (policy note recorded in the entry), Req 5.42 and 13.30 (approved Decks pass `validateDeck`), design `setInferred` text ("never produce a Deck that `validateDeck` rejects"). An approved deck that cannot be exported or run is also against restoration-principles "only approved decks run".
- Freeze impact: either `requestApproval` needs a new documented failure (for example `EDIT_NOTE_REQUIRED` for an empty policy note; it is not in the design's `requestApproval` check order) or the validator must accept an empty `policyNote`. Both change documented semantics. Decide with G-2.

### B-3 BLOCKING: TSDoc lost the error-code and check-order lines for three functions

- `src/domain/card/edit.ts:56`, `:95` and `:161` each contain a literal `+` at column 0 inside the block comment, where the "Errors, in check order: `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE`, `DUPLICATE_ACTION_ID`, ..." line belonged (same lines in HEAD, so the defect is committed).
- Effect: the `setInferred` TSDoc (edit.ts:139-168) never mentions `DECK_APPROVED`, `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE` or `DUPLICATE_ACTION_ID`, and does not state that `DECK_APPROVED` precedes the input checks. The `userEdit` and `undoEdit` TSDoc omit the first three codes. Spec: Req 5.40 and 5.37, design S-8 rows for `userEdit`, `undoEdit`, `setInferred`, task 6.19, and the review brief item 1. The code itself is correct (see "Verified" below); only the documented contract is wrong.
- Fix: restore the lines; the surface snapshot does not hold TSDoc, so no snapshot change is needed.

### G-1 SPEC-GAP (decide before the freeze): no cell validation on construction or approval

- `createDeck` (`deck.ts:42`), `insertCard` (`deck.ts:109`), `duplicateCard` and `requestApproval` (`approval.ts:45`) accept any type-correct `Card`. `Card` is a plain exported interface, so a caller can build cells that `createCard` would refuse. Reproduction: `insertCard` of a hand-built card with `initial.provenance: "observed"` and no `raw.value`, `restorationConfidence: 7`; then `requestApproval` returns ok and the Deck is `approved`; `validateDeck` reports `PROBABILITY_OUT_OF_RANGE`, `OBSERVED_WITHOUT_OBSERVATION`, `INVALID_PROVENANCE`. `userEdit` with `value: 2` (through a cast) is also accepted (`edit.ts:59-90` does not check the bit; `setInferred` does at `edit.ts:187`).
- The design says unchecked casts are unsupported, and `validateDeck` is the gate for export and sessions, so this is not a violation. It needs one sentence in the spec: either "`validateDeck` is the only gate" (no change) or "`requestApproval` runs validation" (new code in the `requestApproval` row). Decide now, because the second option changes a documented error list.

### G-2 SPEC-GAP (decide with B-2)

- The policy note has no length limit (a 5,000 character note is accepted and validates). Limits cap evidence text and Edit_Note at 1,000 characters; Req 5.22 says the policy note is recorded in the Edit_History entry.
- `userEdit` rejects a whitespace-only note (`edit.ts:64` uses `hasText`; `core.test.ts` asserts it). Req 5.10 says "empty". Stricter than the text and harmless; add "or whitespace only" to Req 5.10.

### G-3 SPEC-GAP (can follow the freeze)

- The validator does not check that a `user-edit` entry's `approvalBefore` agrees with the approval list, nor that an `approved` record has a plausible cause. An imported Deck can therefore carry a forged `approvalBefore: "approved"` plus a matching `edit` record, and `undoEdit` would then append `approved` (`edit.ts:122-128`). Approval is not bound to content on import in any case (an imported `approved` record is accepted as is), so no new exposure arises from the amended undo rule. Record it as a known limit before the restoration spec relies on approval.

### G-4 SPEC-GAP (documentation)

- `seeds.ts` adds `SEED_AUX_DAMAGE = 20260193` (used in `core.test.ts`). The design register says each use of 20260193 to 20260199 is added to its table (Req 13.26); the table has no 20260193 row.

### N-1 NON-BLOCKING: runtime input checks differ between operations
`setInferred` validates `value` at runtime; `userEdit` does not (G-1). Consistent treatment is optional.

### N-2 NON-BLOCKING: TSDoc precision
- `createCard` TSDoc (`card.ts:100-115`) says "first failure returned, in check order", but the code checks per cell: `holeLikelihood` (`card.ts:41`), then provenance, evidence length, then observed-without-observation (`card.ts:57-96`). The design says "no order requirement beyond this list", so only the TSDoc wording is off. `INVALID_PROVENANCE` is also returned for an observed seed whose value differs from raw and for an ambiguous seed carrying a value (`card.ts:79`, `:91`); not listed in the design row or TSDoc.
- `deriveDamagedDeck` TSDoc lists `OBSERVED_WITHOUT_OBSERVATION`, which cannot occur (seeds carry no `initial`).
- `requestApproval` TSDoc puts the derived-id duplicate check before `UNRESOLVED_CELLS`; the code and design run it after (`approval.ts:83`). The two never co-occur (the derived check needs a policy, `UNRESOLVED_CELLS` needs none), so behaviour is the same.
- `validateDeck` TSDoc says duplicate Action_Id "anywhere (entries and approval records)"; the code checks entries deck-wide and approval records per list (`validate.ts:374-395`), matching the design's note that an edit shares its Action_Id with its approval record.

### N-3 NON-BLOCKING: test quality (flagged as asked in item 6)

Each item names a test that would still pass if the stated property were false.

1. `approval.props.test.ts` (P10) cites Req 5.42 but asserts only that approvals append, stay unique, and that approved Decks validate. Nothing asserts "no value written after the last approved record". It does not catch a `setInferred` that skips `DECK_APPROVED` only because P9 does. Suggested assertion: the snapshot comparison used in the review probe.
2. `inference.props.test.ts` (P9): generated inputs have valid evidence, confidence and value rules except for provenance, so no property case covers `EVIDENCE_REQUIRED`, `EVIDENCE_TOO_LONG`, the Req 5.34 value rules or the order of an input error against `OBSERVED_CELL_PROTECTED` / `DECK_APPROVED`. Indices are always in range, so `UNKNOWN_CARD` and `READ_INDEX_OUT_OF_RANGE` before `DECK_APPROVED` is untested. The DUPLICATE-before-DECK_APPROVED check is covered (third test, `arbDeck` produces approved Decks) and by an example.
3. `history.props.test.ts` (P8) and `withdrawalHistory.props.test.ts` (P26) skip rejected operations without asserting that an operation which should succeed did. "A `setInferred` after a withdrawal is accepted" (design P26, Req 5.33) holds in one example (`withdrawal.test.ts`) but is not asserted by the property; an implementation that wrongly rejected valid edits would pass both.
4. `withdrawalCorruption.props.test.ts` (P29): the corruption "reverses a user edit" is never applied. `arbDeckWithWithdrawal` forces inference then withdrawal as the first two entries of card-0 cell 0 and the generator needs an earlier user edit in that cell. Counts over 200 decks with seed 20260129: applicable corruptions are the six fixed ones (200 each), "another cell's inference" 59, "a later entry" 57, "reverses a user edit" 0. Design P29 lists it. The validator code does handle it (`validate.ts`, withdrawal case, `target.kind !== "inference"`), so this is a coverage gap, not a defect.
5. `validate.props.test.ts` (P6) header cites Req 5.5, 6.6 and 6.10, but the corruption list has no undo-reference corruption (6.6), no repeat-inferred-without-evidence case (5.5), and no `previous` or user-edit-note corruption. A validator that ignored undo rules would pass P6. The `approved with unresolved cell` corruption is present.
6. `structure.props.test.ts` (P11) never validates the resulting Deck, which is how B-1 survived. Its remove branch accepts only `DECK_SIZE_OUT_OF_RANGE` as a refusal, so a fix for B-1 (option a) will need this test updated.
7. `core.test.ts` "undo after a later approval record" (Req 13.30) includes a `revokeApproval` before the undo. The case "edit on approved, `requestApproval`, undo" (Deck approved at the undo) is therefore not directly tested; the code handles it (my probe: records `init, approve, edit, approve, undo:unapproved`).
8. Req 13.27 example tests are absent: `OBSERVED_CELL_PROTECTED` for each of `repeat-inferred`, `symmetry-inferred`, `ambiguous`; after an undone edit; `OBSERVED_CELL_PROTECTED` before `INVALID_EDIT`; a user edit still overriding an observed cell. P9's first test covers the first two only probabilistically. `inference.props.test.ts` header lists 5.36 to 5.38 and 13.28; 13.28 is covered by the branch for `view.provenance === "observed"` in P9.

Property headers otherwise match their bodies: P7 (`editUndo`) checks value, provenance, confidence, evidence, approval, exactly two entries, entry fields and `raw` with the register seed 20260107, 200 runs; P25 checks the restored view with `Object.is` on confidence, `restored` equals `previous`, other cells unchanged, the approval record only when approved; P26 and P8 use an independently written fold (`foldSupport.ts`) and `validateDeck` after every step; seeds all come from `seeds.ts` and numRuns stay at or below 500.

### N-4 NON-BLOCKING: `docs/domain-errors.md` does not exist
Req 16.4 and design registry need `DECK_APPROVED` listed there when the file is created.

### N-5 NON-BLOCKING: `requestApproval` builds one violation object per unresolved cell
`approval.ts:61-64` maps every unresolved cell to a `DomainError` before capping at 100. Output is correct (100 plus total, `core.test.ts` asserts 100 of 400); the cost is linear in cells for a 10,000 card deck. No change needed for the freeze.

## Verified without findings

Item 1, signatures and documented semantics (agreement with spec):
- Exported signatures match the design block (`edit.ts:59`, `:98`, `:170`, `:238`, `:269`; `deck.ts:42`, `:79`, `:109`, `:138`, `:158`, `:185`; `approval.ts:45`, `:116`; `card.ts:116`, `:147`, `:156`; `compare.ts`). Types are unchanged since 1.1.0 (`types.ts` is not in the diff).
- TSDoc for `withdrawInference` (edit.ts:228-237), `requestApproval`, `createDeck`, `reorderCards`, `insertCard`, `removeCard`, `duplicateCard`, `getCell`, `compareCells`, `deriveDamagedDeck` lists the codes and order of the design table (see N-2 for the small imprecisions). B-3 covers the three that do not.

Item 2, implementations against documented orders (code read):
- `userEdit` (`edit.ts:59-90`): UNKNOWN_CARD, READ_INDEX_OUT_OF_RANGE (`locateCell`, `internal.ts:68-85`), DUPLICATE_ACTION_ID (`:63`), EDIT_NOTE_REQUIRED (`:64`), EVIDENCE_TOO_LONG (`:65`). Entry holds actionId, next sequence, previous value (absent kept absent) and provenance, new value, note, `approvalBefore`. `unapproved` record cause `edit`, same actionId, only when approved. Confidence, evidence and raw untouched.
- `undoEdit` (`edit.ts:98-135`): order UNKNOWN_CARD, READ_INDEX_OUT_OF_RANGE, DUPLICATE_ACTION_ID, NOTHING_TO_UNDO; the last history entry must be a `user-edit` (this also gives NOTHING_TO_UNDO after an undo or a withdrawal, Req 5.15, 5.32). Restore rule (`:122-129`): `approved` only if `latest.sequence === deck.lastEntrySequence`, last record is `unapproved`, cause `edit`, same actionId, and `approvalBefore === "approved"` (Req 5.41). Otherwise target `unapproved`; a record cause `undo` is appended only when the current state differs. A Deck approved by a later `requestApproval` is therefore unapproved by the undo.
- `setInferred` (`edit.ts:170-221`): UNKNOWN_CARD, READ_INDEX_OUT_OF_RANGE, DUPLICATE_ACTION_ID, DECK_APPROVED (`:175`, Req 5.40), observed (`INFERENCE_CANNOT_BE_OBSERVED`), invalid or `user-edited` provenance, value rules (Req 5.34), EVIDENCE_REQUIRED / EVIDENCE_TOO_LONG (`checkEvidence`), PROBABILITY_OUT_OF_RANGE for null, undefined, non-number, NaN, infinities, out of range (`isUnitInterval`, `internal.ts`), then OBSERVED_CELL_PROTECTED (`:202`, computed from the folded view, so an undone edit over an observed cell stays protected, Req 5.38), then INVALID_EDIT (`:205`). Matches Req 5.37, 5.40 and the S-8 row. `previous` records the view including `null` confidence.
- `withdrawInference` (`edit.ts:238-262`): order and codes as Req 5.28; restores `live.previous`; `unapproved` record cause `withdrawal` only when approved (Req 5.31).
- `latestLiveEntry` (`:269-290`) and `effectiveView` (`card.ts:156-195`): equal to the design fold; `null` passes through; undo and user edit never touch confidence or evidence.
- `createCard`: confidence always `null`; seeds limited to observed or ambiguous; an observed seed shows its raw value; ambiguous seeds carry no value; `raw` copied without undefined keys.
- `createDeck`, `reorderCards`, `insertCard`, `removeCard`, `duplicateCard`: orders match the design bullets; every structure operation appends one `unapproved` record cause `structure`; survivors kept (apart from B-1).
- `requestApproval` (`approval.ts:45-108`): DUPLICATE_ACTION_ID first; UNRESOLVED_CELLS reports 100 plus the true total (`reportedError`, `internal.ts`); with a policy each unresolved cell gets an `inference` entry (value 0, provenance `ambiguous`, copied confidence and evidence, `previous`, `policyNote`) with derived id `<actionId>#<cardId>#<readIndex>` checked against all entries, approvals and the call's own derived ids before any write, so there is no partial result; `approved` record cause `approve`. See B-2 for the empty note. `revokeApproval`: DUPLICATE_ACTION_ID, cause `revoke`.
- `validateDeck` (`validate.ts`): shape pass through the schema (absent or `undefined` `restorationConfidence`, `previous`, `restored` confidence give `MISSING_REQUIRED_FIELD`, never defaulted; non-finite probabilities map to `PROBABILITY_OUT_OF_RANGE`), then semantics: size, unique card ids, cell counts, profile codes passed through, `raw.holeLikelihood`, every confidence (`null`, 0 and 1 accepted; `null` on an inference only with a policy note), observed needs raw value, evidence length and required text, ambiguous value needs a policy-note inference, user-edit `previous*` against the folded view, undo target (earlier, user-edit, same cell, not already reversed) and restored fields, withdrawal target (earlier inference of the same cell, not already withdrawn) and `restored` equal to `previous`, entry sequences `1..lastEntrySequence`, approvals non-empty, contiguous, unique, approved Deck without unresolved cells. Violations capped at 100 with a total. Input never modified (the test corpus asserts it). The validator also rejects an inference over an observed or user-edited view (`validate.ts:315-330`), consistent with Req 5.36 and 5.19.
- `compareCells` (`compare.ts`): INVALID_DECK for either input, then DECK_SHAPE_MISMATCH; mismatch list capped at 1,000 with a total. `deriveDamagedDeck`: validates the truth Deck, calls the caller's `damage(rng, ...)` once per cell in card then readIndex order, builds a fresh unapproved Deck through `createCard` and `createDeck`; no damage model, no randomness of its own, truth Deck untouched.

Item 3, restoration principles (searched by random walk and by reading):
- Raw observations are copied once at `createCard` and every later operation reuses `cell.raw` by reference (`appendEntries`, `internal.ts`); nothing writes it.
- Inference never yields `observed`: `setInferred` rejects it (`:178`), the validator rejects an observed inference provenance, and `createCard` observed requires a raw value.
- Inference never overrides an observed or un-reversed user-edited cell (`:202-207`), also after undo; `requestApproval` only writes cells with no effective value.
- Null confidence is never coerced: `previousFieldsOf` copies it, the policy entry copies it, withdrawal restores it, the validator treats `null` and 0 separately; `core.test.ts` and P25 check `Object.is`.
- Approved decks: the random walk (3,000 seeds, 14 steps, all public mutating operations, `removeCard` excluded after B-1 was found) made 25,848 successful operations and 5,584 approved states. Zero cases had an approved Deck whose effective values differed from the snapshot at the last `approve` record, and zero approved Decks failed `validateDeck`. With `removeCard` included, the only failures were B-1. Every path that appends `approved` is `requestApproval` (`approval.ts:106`) or the narrowed undo (`edit.ts:128-132`); `userEdit`, `withdrawInference` and all four structure operations append only `unapproved`; `setInferred` refuses on an approved Deck; `createDeck` starts `unapproved`.
- Exception for the "approved but invalid" criterion: B-1, B-2, G-1.

Item 4, surface snapshot: `git diff` of `surface.snapshot.json` changes `interfaceVersion` ("1.1.0" to "1.2.0"), `INTERFACE_VERSION` (declaration), and appends `"DECK_APPROVED"` to the `ERROR_CODES`, `ERROR_MESSAGES` and `makeError` declarations. No other entry changed. `surface.test.ts` changes only the version string (and a first-line encoding difference). `index.ts` changes only the version constant; `result.ts` adds the code and a non-empty message; `types.ts` and `brand.ts` are not in the diff.

Item 5, banned globals and wording: a search of non-test `src/domain` for `Date`, `Math.random`, `setTimeout`, `setInterval`, `requestAnimationFrame`, `fetch`, `window`, `document`, `performance`, `crypto`, `localStorage` finds only the words "document" in two comments. No `laser-ready`, `cut-ready` or `machine-ready` anywhere under `src/domain` (tests included). The only "verified" wording is the SVG caveat ("Not validated for physical laser cutting or any physical loom. Dimensions are unverified unless marked verified in the Machine_Profile.", `svg/exportSvg.ts:18`), which disclaims rather than claims. Nothing in the changed files claims verification. The test helper `lcg` in `core.test.ts` uses `Math.imul` (not `Math.random`) and is test-only.

## Limits of this review

- Not run: mutation testing of the test suite; findings in N-3 come from reading and from counting generated cases.
- The random walk covers 1x2 profiles and 2 to 5 cards; it is evidence for the approval rule, not a proof.
- `io/*` and `session/*` apply these operations through `applySessionAction`; they were not re-reviewed, so B-1 may also appear in session replay once task 14 lands.

## Verdict

Three blocking findings: B-1 (an operation produces a Deck that the validator rejects), B-2 (an approved Deck that the validator rejects), B-3 (documented error codes and check order missing for three functions, including `DECK_APPROVED`). B-1 and B-2 need a spec decision before any code change, so the re-freeze cannot be declared on this commit. G-1 and G-2 should be decided in the same amendment.

VERDICT: FAIL (blocking: B-1, B-2, B-3)
