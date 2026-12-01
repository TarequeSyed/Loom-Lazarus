# Group B review, round 2: SVG exporter tests and docs (fix commit b252881)

Reviewer: independent (did not write the code or the fixes). Date: 2026-12-01. HEAD b252881.

## Scope

- Round 1 finding B-1 and the non-blocking items N-6 to N-9 and N-11 of `docs/reviews/2026-12-01-group-b-svg-docs.md`.
- Every change in `git show b252881` (13 files): docs, bitmap `-0` fix and tests, 2,048 boundary test, loom config snapshot test, P15 timeout, docsSync honesty tests, SVG assertions.
- Frozen surface: `src/domain/__tests__/surface.snapshot.json`, `src/domain/index.ts`.

## Method

- Read the diff and the touched code. Checked doc statements against `garinProfile.ts`, `config.ts`, `interpreter.ts`, `simulation.ts`, `brand.ts`, `exportSvg.ts`, `design.md` and `requirements.md`.
- `npx tsc --noEmit`: no output (clean). `npx vitest --run`: 40 files, 304 tests passed (was 298 in round 1).
- Mutation tests in a throwaway copy under the temp directory (source copied, `node_modules` junctioned). The copy and the junction were removed afterwards. The repository was not edited, apart from this document. Nothing was committed.

## Status table

| Item | Status | Basis |
|------|--------|-------|
| B-1 SVG circles for non-lifted, non-inferred cells | RESOLVED | M7 and two variants are killed; the one surviving variant is equivalent (see Mutation results). |
| Docs: format name, readiness sentence, assumptions statements (profile fields, UI, A6, A8, A11), session-log status and digest sentence, SEEK_OUT_OF_RANGE | Correct | Each checked against code and spec (findings 1 to 7). |
| Bitmap `-0` fix and tests; Requirement 10 | Correct | R10 intact (finding 8). |
| 2,048 boundary test | Correct | Off-by-one mutant killed. |
| Loom config snapshot test | Correct | Removing the snapshot is killed. |
| P15 timeout | Acceptable | Run count unchanged (finding 10). |
| docsSync honesty tests | Correct | Five of six doc mutants killed, one mutant pattern absent (see Mutation results). |
| Frozen surface | Unchanged | No diff of `surface.snapshot.json` or `index.ts` since 513df79; the commit touches no exported signature. |
| N-6 | RESOLVED | No "GarA-n" remains in docs, src or .kiro outside review files (one deliberate occurrence in `docsSync.test.ts:134`, the negative assertion). |
| N-7 | RESOLVED | Statements now match the profile and code. |
| N-8 | RESOLVED | Status line added; digest sentence now matches design.md line 1256. |
| N-9 | RESOLVED | Meaning now matches `simulation.ts:73`, `interpreter.ts:259` and `interpreter.ts:288`. |
| N-11 | RESOLVED | Honesty tests added (finding 9). The check-order notes (N-10) remain untested, which round 1 allowed. |

## Findings

No BLOCKING findings.

1. `docs/domain-assumptions.md:3,11` and `docs/domain-loom.md`, `docs/domain-svg-caveat.md`: "Garín" and "Garín5" now used; the DOI and Rodas Lorente et al. (2025) credit are kept. Matches product.md credit rule. Correct.
2. `docs/domain-svg-caveat.md:11`: the sentence "makes no claim that it is ready for cutting or for any machine" removes the three forbidden hyphenated words, so a docs scan (design.md) can now pass. Req 11.5 is met. Correct.
3. `docs/domain-assumptions.md:5`: "items that are profile data are stored as `unverified` ... each with a `basis`; A7 and A10 have no profile field". Checked against `garinProfile.ts:100-130`: A1 to A6, A8, A9, A11 have verification entries; A7 and A10 have none. SVG metadata writes status and basis at `exportSvg.ts:220-223`. "The workbench UI is not built yet; its spec requires it to show them" matches Requirement (profile) criterion 7 (requirements.md:99). Correct.
4. `docs/domain-assumptions.md` A6 and A8 rows now point to `garinProfile.ts` (`mirrorOptions`, `cardToPass`), `config.ts` (explicit mirror, `config.ts:28,43`) and `interpreter.ts` (UNVERIFIED A8 comment at `interpreter.ts:12`). Correct.
5. A11 row: "`unknown` for both mappings in the profile" matches `garinProfile.ts:69-85`. The stated motivation is kept as a motivation, not a basis. Correct.
6. `docs/domain-session-log.md:3` status line and `:69` digest sentence. Task 14 is open, the functions are stubs (`_stub.ts` `NotImplementedError`). The "shared canonical writer always ends its text with one `\n`" wording matches design.md:680 and 1256. Correct. The doc still describes behaviour in the present tense below the status line, which the status line now covers.
7. `docs/domain-errors.md:57` `SEEK_OUT_OF_RANGE`: `seek` 0 to `passCount` (`simulation.ts:73-77`), `passResult` 0 to `passCount - 1` (`interpreter.ts:259`), `fabricCoordinate` non-negative integer (`interpreter.ts:288`). Correct.
8. `src/domain/bitmap/bitmapToDeck.ts:88-92`: `bit === 1 ? 1 : 0`. The binary check (`:68-78`) runs first and accepts only `0`, `-0` and `1` (`-0 !== 0` is false), so the mapping cannot turn an invalid value into a valid one. Input is not mutated. Nothing is cropped, padded or scaled. Cell values stay `observed`, confidence 1. Req 10 intact. The test `bitmap.test.ts` "stores a -0 bit as +0" uses `Object.is`, and the revert mutant fails it.
9. `docsSync.test.ts:111-137`: the new tests pin the forbidden words (built by `join` so the test file does not contain them), the "None of the assumptions" sentence, the A10 "unchecked", the dataset "unchecked" text, the credit and DOI, and the spelling. NON-BLOCKING: the forbidden-word scan covers five docs, not `README.md` or `.kiro/steering`. Round 1 did not require more.
10. `simulation.props.test.ts:18-20`: `{ timeout: 60_000 }` on the describe, with the run count unchanged and the reason in a comment. NON-BLOCKING: the timeout hides a slow test; the suite took 14 s here, so it is not a problem now.
11. NON-BLOCKING, `svg.props.test.ts:141-149`: the circle count equation is exact only because the exporter has two circle sites (`exportSvg.ts:245,258`). A new circle kind would need the equation updated. That is the intended failure.
12. NON-BLOCKING, `svg.props.test.ts:141`: a non-inferred cell with no effective value cannot be built by a valid deck (observed requires a raw value, `card.ts:72-74`; undo and withdrawal restore only the recorded provenance, and an unresolved restored state is `ambiguous`). The assertion `not.toMatch(/class="(down|unresolved)"/)` therefore has no false-failure case. Class `unresolved` without `inferred` is unreachable.
13. SPEC-GAP, carried from round 1 (N-1 to N-5, N-10, N-12): unchanged and still recorded, not re-judged.

## Mutation results

Copy of the repository at HEAD. Baseline: the two SVG test files pass (27 tests).

| Mutant | Change | Result |
|--------|--------|--------|
| M7 | remove `if (view.effectiveValue !== 1 && !inferred) return;` | KILLED: `svg.test.ts` (1 failed) and `svg.props.test.ts` (1 failed) |
| V5 | draw down non-inferred cells (`effectiveValue === undefined && !inferred` returns) | KILLED: both files |
| V3 | draw lifted cells only, skip inferred non-lifted | KILLED: `svg.props.test.ts` |
| V1 | additionally draw unresolved non-inferred cells | SURVIVES. Equivalent mutant: no valid deck has such a cell (finding 12). Not a B-1 gap. |
| B1 | bitmap: `bit as 0 \| 1` (revert `-0` fix) | KILLED: `bitmap.test.ts` |
| B2 | bitmap: `readableCount >= maxBitmapColumns` | KILLED: `bitmap.test.ts` |
| L1 | loom: `config: plan.value.config` (no snapshot) | KILLED: `loom.test.ts` |
| D13 | assumptions doc: "A1 is verified" | KILLED |
| D14 | assumptions doc: paper credit removed | KILLED |
| D15 | assumptions doc: dataset "checked" | KILLED |
| D16 | svg-caveat doc: "laser-ready" | KILLED |
| D19 | loom doc: "GarA-n" | KILLED |
| D20 | session-log: add "laser-ready" | not run (the pattern `laser` is absent from that doc); the scan covers it by construction |

The copy and the `node_modules` junction were removed.

## B-1 verdict

RESOLVED. Both assertions fail when non-lifted, non-inferred cells are drawn. `svg.test.ts` covers an example with an observed down cell. The property test counts every `<circle` against lifted, reserved and inferred non-lifted circles. Across the 100 generated cases the full run passes, so there are no false failures. The `<circle` count has no other source in the exporter.

Skipped or not checked: browser rendering of the SVG, tasks 8 to 10 code beyond the touched files, and `README.md` credits. Round 1 items N-1 to N-5, N-10 and N-12 are not re-judged.

VERDICT: PASS
