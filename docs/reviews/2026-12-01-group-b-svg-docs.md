# Independent review: Group B tasks 11 and 12 (SVG exporter, documentation)

Date: 2026-12-01. Reviewer: independent Kiro Crew worker, did not write or edit the reviewed files.
Repository HEAD e04341e, interface 1.2.0 (tag `domain-freeze-1.2.0`). Diff reviewed: `git diff 0df1b74..e04341e`.

## Scope

- Task 11: `src/domain/svg/exportSvg.ts`, `src/domain/__tests__/svg.props.test.ts`, `src/domain/__tests__/svg.test.ts`.
- Task 12: `docs/domain-errors.md`, `docs/domain-loom.md`, `docs/domain-svg-caveat.md`, `docs/domain-session-log.md`, `docs/domain-assumptions.md`, `src/domain/__tests__/docsSync.test.ts`.
- Against: requirements.md (Req 11, 12.14, 16, amendment records, freeze record), design.md ("SVG exporter", Property 21, "Group B integration notes"), tasks.md tasks 11 and 12, and the steering files `product.md`, `jacquard-card-format.md`, `restoration-principles.md`, `testing-standards.md`.
- Not in scope: tasks 8 to 10 (other reviews).

## Method

1. Read the exporter, both test files, the five docs and the sync test in full. Compared each doc claim with the code (`result.ts`, `interpreter.ts`, `config.ts`, `hookMapping.ts`, `bitmapToDeck.ts`, `deck.ts`, `edit.ts`, `simulation.ts`, `garinProfile.ts`, `session/*.ts`).
2. Observed only: `npx tsc --noEmit` (clean) and `npx vitest --run` in the repository (40 files, 298 tests passed).
3. Probe in a temp copy: card ids, role, profile id, display name, source and note strings with `"`, `<`, `&`, `]]>`, `'`, tab, newline, U+0001, U+0008, U+001F, lone surrogates, U+FFFE, U+FFFF, emoji. Every output parsed with `saxes` (strict XML 1.0 parser): all well-formed. Large and tiny scales were also exported.
4. Mutation spot check of `exportSvg.ts` (30 single-bug mutants) and of the docs sync inputs (18 mutants), run on a copy under the temp directory with `node_modules` junctioned. The copy was deleted afterwards (junction removed first, repository `node_modules` intact).
5. Frozen surface: `git diff 513df79..HEAD` and `git diff domain-freeze-1.2.0..HEAD` over `surface.snapshot.json`, `surface.test.ts`, `index.ts`, `types.ts`, `result.ts` are empty.

## Status by requirement group

| Group | Status | Notes |
|---|---|---|
| Check order (11.12, 12.14, 11.2, 11.3, 11.11, design order) | Met | `checkInputs` (`exportSvg.ts:69-91`): `validateDeck` first (returns the report), then options, profile id, mm dimensions; `UNKNOWN_CARD` last (line 42). One-violation report on the other codes (`fail`, line 63). Tests pin the order (`svg.test.ts` "checks in the documented order", "runs before the options..."). |
| Layout honesty (11.4, geometry labels) | Met | px labelled `geometry="schematic-grid"`, mm `declared-dimensions`, mm only from declared origin and pitches. `UNVERIFIED A2, A3, A9` comments present. |
| Elements (11.4, 11.7, 11.10) | Met in code, partly pinned by tests | One circle per lifted cell; reserved circles separate with `<title>inferred location</title>` only for `geometric-inference`; inferred cells carry class and `data-provenance`; `unapproved` text per card. See B-1 for the gap in the test of "no other circles". |
| Caveat and wording (11.5, 11.6, 11.9) | Met | `SVG_CAVEAT` equals the Req 11.6 sentence (pinned in `svg.test.ts`), written in `<desc>` and visible `<text>`. No forbidden words in source or output. See N-4 and N-5. |
| Determinism, number format, escaping (11.8) | Met | Fixed attribute order, `toFixed(3)` trimmed, no clock or random ids. Hostile strings probe: all outputs well-formed. See N-1, N-2, N-3. |
| Integration-note deviations (design.md "Group B integration notes") | Consistent | Card-prefixed reserved ids (needed for unique ids in a deck export), `down inferred` and `unresolved inferred` classes (Req 11.7 labels inferred cells), `declared-dimensions` label (Req 11.4 only requires the px label), U+FFFD scrub of controls (XML 1.0 cannot carry them). None changes a signature. One deviation is not listed: S-1. |
| Task 11 tests | Gap | 26 of 30 mutants killed. B-1 survives. |
| Docs accuracy (domain-errors, loom, svg-caveat, assumptions) | Met with defects | Every code in `ERROR_CODES` has a row, meanings and check-order notes agree with `setInferred`, `withdrawInference`, `checkPreconditions`, SVG and `removeCard`. Threads table arithmetic correct. A1 to A11 not marked verified. Garín5 licence stated unchecked. Rodas Lorente et al. (2025) credited. Defects: N-6 to N-10. |
| `domain-session-log.md` | Defect | Describes unimplemented code (task 14) as working. N-8. |
| docsSync tests (12.1) | Met for what they claim | Kill code add and remove, message change, caveat and disclaimer drift, table arithmetic. Do not cover the honesty statements. N-11. |
| Frozen surface | Met | `surface.snapshot.json` unchanged since 513df79 and since the freeze tag. `surface.test.ts` passes. |

## Findings

Tags: BLOCKING, NON-BLOCKING, SPEC-GAP.

### B-1 BLOCKING (test cannot fail on a violation that matters): extra circles for non-lifted cells go undetected

- Where: `svg.props.test.ts:138-140` counts only `class="lifted`, `class="reserved"` and ` inferred"`. `svg.test.ts:217` counts `class="lifted` only.
- Clause: Req 11.4 ("one element per Readable_Position for lifted cells"), Property 21 ("one element per lifted readable cell and separately identified reserved elements"), design "SVG exporter".
- Evidence: mutant M7 deletes the filter at `exportSvg.ts:252` (`if (view.effectiveValue !== 1 && !inferred) return;`), so every down cell is drawn as a circle. All 27 SVG tests still pass. A drawing that shows a circle at every down position reads as a card with holes everywhere, which misstates the card. No test asserts the total number of `<circle` elements.
- Fix (test only, no signature change): assert `count(text, "<circle") = lifted + inferred non-lifted + reserved` in the property test, and add an example with several down cells.

### Non-blocking

- S-1 SPEC-GAP, `exportSvg.ts:86-87`: a positive finite scale can return `INVALID_EXPORT_OPTIONS` (the drawing size overflows, for example `Number.MAX_VALUE`). Req 11.2 and the design list only "not positive finite" and a bad unit. The behaviour is sensible and tested (`svg.test.ts`, overflow case) but is in neither the integration notes nor `docs/domain-errors.md:80` (meaning of `INVALID_EXPORT_OPTIONS`). Record it in both.
- N-1 `exportSvg.ts:97-102`: `toFixed` returns exponent notation from 1e21, so scales of 1e21 or more give `width="3.575e+21px"`, contrary to the stated number format. Valid XML. Cap the scale or document it.
- N-2 `exportSvg.ts:139,157,228`: all text sizes scale with `scale` (caveat `font-size` is 0.5 x scale, the `unapproved` marker 0.6 x scale). At scale 1 the mandatory caveat and marker are sub-pixel text. They are present and visible in the DOM, but not legible at small scales. The existing `shortcut:` comment covers the layout, not the legibility. Consider a minimum font size. A positive scale such as 1e-9 yields `width="0px"`.
- N-3 `esc` (`exportSvg.ts:109-117`) maps distinct control characters to the same U+FFFD, so two card ids differing only in controls export the same `data-card-id`. Acceptable and documented in the integration note. Not tested (M6 survives, see below); no test parses the output as XML.
- N-4 SPEC-GAP, `docs/domain-svg-caveat.md:11`: the doc contains "laser-ready, cut-ready or machine-ready" in a negated sentence. design.md says the words "never appear in source, metadata, function names or docs" and that a test scans for them. Req 11.5 only forbids describing the output that way. The test (`svg.test.ts:272`) scans source and output, not docs. The doc itself would fail a docs scan. Reword the doc ("does not claim readiness for cutting or machines") or amend the design sentence.
- N-5 SPEC-GAP, `exportSvg.ts:217,235`, `render`: the metadata attribute `approval="approved"` is written for a deck whose approval came from imported JSON. The exporter cannot know it was imported (Req 7.18 / G-3). Req 11.12 only requires fresh validation, which is met. A UI label for imported approvals is the caller's job; worth a line in `domain-svg-caveat.md`.
- N-6 `docs/domain-loom.md:9,11,22,41`, `docs/domain-svg-caveat.md:11`, `docs/domain-assumptions.md:3,5,21,22`: the card format name is written as the ASCII text "GarA-n" (bytes 41 2D) seven times, and "Garín5 (GarA-n5)" in the A10 line. The profile, steering and design use "Garín". This is a mangled name of the credited format and dataset (product.md: credit the Garín5 dataset). Replace with "Garín".
- N-7 `docs/domain-assumptions.md:5`: "Each is stored as `unverified` in `GARIN_PROFILE`, with a basis" is wrong for A7 and A10 (no profile field), and "UI and exports show the status and basis" claims a UI that does not exist yet. A11's basis cell ("historical motivation only") is not a profile basis value (the profile stores `unknown` for both mappings). The "where the code depends" column lists `config.ts` for A6 and `simulation.ts` for A8; the UNVERIFIED comments are in `hookMapping.ts`/`garinProfile.ts` (A6) and `interpreter.ts` (A8).
- N-8 `docs/domain-session-log.md` (whole file): `session/replay.ts`, `session/serialize.ts` are `notImplemented` stubs, and `applySessionAction` and `stateDigest` do not exist (task 14 open). The doc describes replay, the digest and the dispatcher in the present tense ("Replay returns ...", "The canonical text includes its trailing `\n`", "One dispatcher ... serves both") with no status line. The schema, kinds list (16), failure order and digest sentence match design.md and Req 15, so this is a contract, but nothing says it is not yet implemented or tested. Add a line "Interface 1.2.0 documents this contract; the implementation is task 14." The trailing-newline-in-digest sentence is not stated in design.md.
- N-9 `docs/domain-errors.md:57`: `SEEK_OUT_OF_RANGE` meaning says "0 to the pass count" for `seek` or a conversion. `seek` accepts 0 to `passCount`; `passResult` accepts 0 to `passCount - 1`; `fabricCoordinate` accepts any non-negative integer (`interpreter.ts:287`, `simulation.ts:73`). Imprecise, not wrong for `seek`.
- N-10 `docs/domain-errors.md` check-order notes cover `setInferred`, `withdrawInference`, loom and SVG only. They agree with the code for all four. There is no note for the serializer or the bitmap converter (bitmap order is `BITMAP_HEIGHT_UNSUPPORTED` for an empty bitmap, then width, then height above 10,000, then binary; not stated in the doc).
- N-11 SPEC-GAP, `docsSync.test.ts`: no test covers the honesty statements of task 12.4 (A1 to A11 not verified, Garín5 licence unchecked, paper credit) or the check-order notes. Mutants D13 to D18 survive. Task 12 does not require these tests, so this is a gap in the design of the check, not a violation.
- N-12 `docsSync.test.ts` "registry parser" test checks the parser against one hand-written row; it does not exercise the real doc and adds little. The real-doc tests above it do the work.

## Mutation table

### `exportSvg.ts` (SVG tests only: `svg.test.ts` and `svg.props.test.ts`)

| Mutant | Result |
|---|---|
| M1 skip fresh `validateDeck` | KILLED |
| M2 drop visible caveat `<text>` | KILLED |
| M3 drop `<desc>` caveat | KILLED |
| M4 skip `&` escaping | KILLED |
| M5 skip `"` escaping | KILLED |
| M6 drop control-character and lone-surrogate scrub | SURVIVED (N-3) |
| M7 circles for non-lifted cells | SURVIVED (B-1) |
| M8 drop `unapproved` marker | KILLED |
| M9 mm-dimensions check before profile id check (swap) | KILLED |
| M10 drop `inferred location` title | KILLED |
| M11 drop `data-provenance` | KILLED |
| M12 accept scale <= 0 | KILLED |
| M13 allow mm without dimensions | KILLED |
| M14 label reserved elements regardless of basis | KILLED |
| M15 `toFixed(2)` | KILLED |
| M16 px label swapped with mm label | KILLED |
| M17 drop verification metadata | KILLED |
| M18 reserved id without card prefix | KILLED |
| M19 drop `data-approval` attribute on card group | SURVIVED (attribute not required by the spec) |
| M20 ignore profile id mismatch | KILLED |
| M22 `symmetry-inferred` not treated as inferred | KILLED |
| M23 mm uses px placement | KILLED |
| M24 `PHYSICAL_DIMENSIONS_UNAVAILABLE` before `INVALID_FORMAT` (swap) | KILLED |
| M25 caveat altered in `<desc>` only | KILLED |
| M26 deck export drops last card | KILLED |
| M27 reserved elements dropped | KILLED |
| M28 negative zero kept in numbers | SURVIVED (cosmetic) |
| M29 `unapproved` marker on approved decks | KILLED |
| M30 `INVALID_DECK` returned without the report | KILLED |
| M31 `UNKNOWN_CARD` check removed | KILLED |

Two further mutants were equivalent (no-op edit to the order; a replacement that hit a comment) and were rerun as M16 and M31. Killed: 26 of 30 distinct mutants; survivors M6, M7, M19, M28. Only M7 is blocking.

### Docs sync (`docsSync.test.ts` only)

| Mutant | Result |
|---|---|
| D1 remove a code from `ERROR_CODES` | KILLED |
| D2 add a code to `ERROR_CODES` | KILLED |
| D3, D3b change a message (wording, trailing full stop) | KILLED |
| D4 `SVG_CAVEAT` drift in code | KILLED |
| D5 `SIMULATION_DISCLAIMER` drift in code | KILLED |
| D6 caveat drift in `domain-svg-caveat.md` | KILLED |
| D7 disclaimer drift in `domain-loom.md` | KILLED |
| D8 doc row renamed | KILLED |
| D9 doc message edited | KILLED |
| D10 table `625` changed to `626` | KILLED |
| D11 "never tamper-proof" removed | KILLED |
| D12 A11 row removed | KILLED |
| D13 doc says A1 is verified | SURVIVED (N-11) |
| D14 paper credit removed from assumptions doc | SURVIVED (N-11) |
| D15 Garín5 licence stated as checked | SURVIVED (N-11) |
| D16 svg-caveat doc says the export is laser-ready | SURVIVED (N-4, N-11) |
| D17 loom doc adds a real-loom claim next to the disclaimer | SURVIVED (N-11) |
| D18 SVG check-order note swapped | SURVIVED (N-10, N-11) |

Code and doc caveat or disclaimer drift is caught (code against doc). A drift of code and doc together is caught by `svg.test.ts` (caveat literal) and `loom.test.ts:398` (disclaimer literal).

## Checks that passed

- All 60 `ERROR_CODES` entries have a doc row (sync test passes; messages equal `ERROR_MESSAGES`). Meanings checked against code for: `INVALID_DECK` list (matches Req 12.9, 12.14), `DECK_NOT_APPROVED`, `FABRIC_TOO_LARGE`, colour-layer codes, `BITMAP_*`, `NOTHING_TO_WITHDRAW`, `DECK_APPROVED`, `OBSERVED_CELL_PROTECTED`, `UNRESOLVED_CELLS` (100 plus total), `INVALID_EDIT_HISTORY` on insert, duplicate and remove, `INPUT_TOO_LARGE` limits (8 MiB, 32 MiB).
- Threads-per-hook table: 400 x 16 = 6,400 and floor(4,000,000 / 6,400) = 625; 4,000 and 1,000; 25,600 and floor(156.25) = 156; 400 and 10,000. Matches Req 14.9 and 14.10 and `loom.test.ts` cap examples.
- `docs/domain-assumptions.md` states "None of the assumptions A1 to A11 is verified"; the paper page column is empty for all; Garín5 licence is "unchecked" with no samples redistributed; Rodas Lorente et al. (2025) with DOI is credited in four of five docs.
- Tamper-proofing: the digest is called non-cryptographic and "never tamper-proof"; imported approval is called not evidence of review; cryptographic verification is listed as a known, deferred limitation. No accuracy, calibration or physical-compatibility claim found in any of the five docs.
- Loom doc check order (`checkPreconditions`, `interpreter.ts:183-220`), mirror formula (`hookMapping.ts`, `total - 1 - w`), bitmap cell values (`observed`, confidence 1), `removeCard` order (`deck.ts:154-160`) and `setInferred` order (`edit.ts:168-210`) agree with the doc text.

Tests run by the reviewer (observation only): `npx tsc --noEmit` clean; `npx vitest --run` 40 files, 298 tests passed.

Skipped or not checked: tasks 8 to 10 code, browser rendering of the SVG, the `README` credits, and the correctness of `KIRO_TRAIL.md`.

VERDICT: FAIL (B-1)
