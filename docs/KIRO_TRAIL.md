# Kiro Trail

Verified record of how Kiro was used to build Loom Lazarus. Procedure: `.kiro/steering/kiro-evidence.md`. Entries are append-only and in date order. A field that cannot be shown from the repository says "unverified".

### 2026-11-23  Repository created
- Surface: unverified
- Steering: none
- Feature Spec: none
- Hooks fired: none observed
- MCP tools used: none
- Bugfix Spec: none
- Tests: none
- Screenshots: none
- Commits: c4abaac
- Decisions: MIT licence (`LICENSE`).

### 2026-11-26  Steering files for product, tech, structure, card format, restoration, UI, testing and evidence
- Surface: Kiro IDE
- Steering: added `product.md`, `tech.md`, `structure.md`, `jacquard-card-format.md`, `restoration-principles.md`, `ui-design-system.md` (fileMatch `src/ui/**/*`), `testing-standards.md` (fileMatch on test files), `kiro-evidence.md`, `update-kiro-trail.md`, `submission-check.md` (manual)
- Feature Spec: none
- Hooks fired: none observed
- MCP tools used: none
- Bugfix Spec: none
- Tests: none
- Screenshots: none
- Commits: 7a94742, 2e425ed
- Decisions: the card format is documented as the Garín format from Rodas Lorente et al. (2025) with a VERIFY checklist; no detail is treated as verified. A `scripts` folder entry was added to `structure.md` (2e425ed).

### 2026-11-26  Five Feature Specs: requirements, design and tasks, each phase approved by the user
- Surface: Kiro IDE, spec workflow (requirements, then design, then tasks)
- Steering: all always-included files above
- Feature Spec: `card-domain-and-loom-engine`, `card-detection`, `restoration-engine`, `benchmark-and-evaluation`, `web-app-workbench`
- Hooks fired: none observed
- MCP tools used: none
- Bugfix Spec: none
- Tests: none (no code). Kiro spec format validation was run on each document.
- Screenshots: none
- Commits: 0a7b5c8 (restoration), eda2b02 (detection), b44b606 (benchmark), 96d590a (domain), c3336f6 (Workbench); c40cf39 removed an obsolete earlier spec
- Decisions: cross-spec amendments made during review, each approved by the user before the next phase. Examples: append-only withdrawal of inferences in the domain; `null` restoration confidence meaning "not evaluated"; synthetic-only priors disabled by default on real decks; damage levels owned by the benchmark spec.

### 2026-11-26  Implementation plan, risk register and demo script
- Surface: Kiro IDE
- Steering: all always-included files
- Feature Spec: all five, read for planning
- Hooks fired: none observed
- MCP tools used: none
- Bugfix Spec: none
- Tests: none
- Screenshots: none
- Commits: 7691139
- Decisions: `docs/PLAN.md` found 18 cross-spec contradictions before any code. The user approved the plan with two corrections: synthetic data is never marked real to pass validation, and the prior-enablement control is P0.

### 2026-11-26  Amendment batch A0 applied to the specs
- Surface: Kiro IDE, spec workflow
- Steering: unchanged
- Feature Spec: all five amended
- Hooks fired: none observed
- MCP tools used: none
- Bugfix Spec: none
- Tests: none. Kiro spec format validation passed on every changed document, with two known warnings.
- Screenshots: none
- Commits: 9e0b5dc
- Decisions: per-card `Synthetic_Image_Attestation` instead of relabelling synthetic data as real; prior gate panel promoted to P0; one integrator owns `package.json` and all configs; worker import rule aligned with `structure.md`; demo deck built from simulated intact context cards plus one damaged card.
### 2026-11-26  M0 scaffold, hooks, MCP configuration and domain task 1.1
- Surface: Kiro IDE (spec task execution through the `spec-task-execution` sub-agent)
- Steering: all always-included files; `testing-standards.md` applied to the new test file
- Feature Spec: `card-domain-and-loom-engine` task 1.1 completed
- Hooks fired: "Protect .kiro from .gitignore" (PreToolUse on file-write tools) fired on the sub-agent's file writes during task 1.1 and blocked one write to `src/domain/__tests__/helpers.ts`, an unrelated file. The user then chose to change it to a `fileEdited` hook on `.gitignore` only. "Typecheck and test after task" (PostTaskExec, `npm run check`): not observed firing yet
- MCP tools used: none. Playwright MCP configured in `.kiro/settings/mcp.json` (`@playwright/mcp@0.0.86`), not yet used
- Bugfix Spec: none
- Tests: `npm run check`: typecheck passed; Vitest 5.1.2, 1 test file, 2 tests passed (Node v26.13.1, npm 11.20.0)
- Screenshots: none
- Commits: this entry's commit
- Decisions: one integrator owns `package.json` and every config (amendment A0-1). TypeScript pinned to 6.0.3 rather than 7.0.2, because the boundary tests use the compiler API and version 7 publishes it as unstable. `esbuild`'s install script was approved explicitly after npm blocked it.
### 2026-11-26  Domain tasks 1.2 (import-boundary test) and 1.3 (Result, branded types, limits, error registry)
- Surface: Kiro IDE, two `spec-task-execution` sub-agents run in parallel on disjoint files
- Steering: all always-included files; `testing-standards.md` for the test files
- Feature Spec: `card-domain-and-loom-engine` tasks 1.2 and 1.3 completed; task 1 complete
- Hooks fired: "Protect .kiro from .gitignore" (now `fileEdited` on `.gitignore`): both sub-agents reported running its `git check-ignore` command (exit 1, nothing under `.kiro` ignored) even though neither saved `.gitignore`. I could not confirm from the repository whether the hook triggered or the agents ran the check on their own. "Typecheck and test after task": not observed
- MCP tools used: none
- Bugfix Spec: none
- Tests: `npm run check`: typecheck passed, 3 files and 14 tests passed. A planted file importing `../ui/App` and calling `Date.now()` made the boundary test fail with both violations named; the file was then removed and the test passed again
- Screenshots: none
- Commits: this entry's commit
- Decisions: task 1.3 reported its own run with one failing boundary self-test, because it ran while task 1.2 was still correcting a test input; the combined rerun passed. Constructor error codes chosen by task 1.3 (`INVALID_FORMAT`, `POSITION_OUT_OF_RANGE`, `READ_INDEX_OUT_OF_RANGE`, `SEEK_OUT_OF_RANGE`) are recorded for review at the interface freeze.
### 2026-11-26  Domain tasks 2.1, 4.1, 2.2, 2.3, 3.1, 3.2, 3.3 (types, canonical JSON, machine profile, Garín profile, generator, read order, hook mapping)
- Surface: Kiro IDE, `spec-task-execution` sub-agents. 2.1, 4.1 and 2.2 ran one at a time because the schema key lists depend on the type names; 2.3, 3.1, 3.2 and 3.3 ran in parallel on disjoint files
- Steering: all always-included files; `jacquard-card-format.md` for the Garín profile values
- Feature Spec: `card-domain-and-loom-engine` tasks 2 and 3 complete (optional tests 2.4, 3.4 to 3.7 not yet run), 4.1 complete
- Hooks fired: the sub-agents reported running the `.gitignore` hook's `git check-ignore` check (exit 1, nothing under `.kiro` ignored); trigger source unverified. "Typecheck and test after task": not observed
- MCP tools used: none
- Bugfix Spec: none
- Tests: combined `npm run check` after the parallel batch: typecheck passed, 10 files and 68 tests passed. During the batch, task 3.2 saw two failures in task 3.3's test file that 3.3 then fixed (wrong expected value in its own test), so per-worker reports differed until the combined run
- Screenshots: none
- Commits: this entry's commit
- Decisions: every Garín field is `unverified`; reserved positions are the row 25 placeholder with basis `geometric-inference`. `gridRow` 0 is the top edge and bottom-up means descending `gridRow` (UNVERIFIED A3, A4). Items for the interface-freeze review: task 4.1 property uses seed 4101 outside the domain seed register; `CompiledProfile` shape and `gridToPhysical` pitch formula chosen by the workers; hook-mapping functions return `Result` and take a local `HookMappingConfig`.
### 2026-11-26  Domain tasks 3.4, 3.5, 4.2, 4.3, 4.4 (property tests, signature stubs, public index, surface snapshot)
- Surface: Kiro IDE, `spec-task-execution` sub-agents; 3.4, 3.5 and 4.2 in parallel on disjoint files, then 4.3 and 4.4 in sequence
- Steering: all always-included files; `testing-standards.md` for the property tests
- Feature Spec: `card-domain-and-loom-engine` tasks 1 to 4 complete (M0 domain scope). Optional tests 2.4, 3.6 and 3.7 not run
- Hooks fired: sub-agents reported running the `.gitignore` check (nothing under `.kiro` ignored); trigger source unverified. "Typecheck and test after task": not observed
- MCP tools used: none
- Bugfix Spec: none
- Tests: Property 1 (read-order bijection, seed 20260101, 300 runs, profiles up to 256 x 256) and Property 2 (rejected positions, seed 20260102, 200 runs) pass. The first version of the Property 1 test took about 230 seconds and timed out; its author replaced per-cell assertions in the hot loop and it now runs in about 1.3 seconds. Surface snapshot: 170 exports (78 values, 92 types), interface version 1.1.0. Combined `npm run check`: typecheck passed, 14 files and 79 tests passed. A text search found no "laser-ready", "cut-ready" or "machine-ready" wording in `src`
- Screenshots: none
- Commits: this entry's commit
- Decisions: `CellSeed.initial` is `Omit<CellInitial, "restorationConfidence">`, so callers cannot pass a numeric confidence and `createCard` always writes `null`. `MIGRATIONS` and the schema key tables are not on the public surface. Several stub error-code lists were inferred by the worker and are flagged for review at the interface freeze (task 5).
### 2026-11-26  Kiro Crew dry run attempted from the IDE: blocked
- Surface: Kiro IDE, `kirocrew-conductor` agent invoked from the main IDE session
- Steering: all always-included files
- Feature Spec: none (two documentation chores: `docs/vision-dev-dependencies.md`, `data/README.md`)
- Hooks fired: none observed
- MCP tools used: Kiro Crew work-ledger and dispatch tools were called and refused
- Bugfix Spec: none
- Tests: none
- Screenshots: none
- Commits: none from the run. The repository stayed on `main` at 26a46c7 with a clean working tree, one worktree and no `crew/*` branches
- Decisions: Crew refused to open a work ledger and to dispatch workers because a session started from the IDE has no identity Crew can verify. It reports that Crew sessions must start from the Kiro Crew dashboard (Conductor mode) with `kirocrew-work` and `kirocrew-dashboard` routed through MCP Management or listed in `mcp_gateway.stub_servers`, checked with `kirocrew doctor`. Crew also has no worktree tool; isolation would come from each worker creating its own `git worktree`. Host free memory was 2.8 GB, which Crew rated tight. Credit meter before the run: 570.47 of 4,000 used (read by the user). Risk R-21 (Crew behaviour unverified) has materialised; the plan's fallback in Section 8.5 applies until Crew runs from the dashboard.
### 2026-11-26  Domain interface freeze (task 5), after three independent reviews
- Surface: Kiro IDE; `semantic_reviewer` agent for reviews, `spec-task-execution` sub-agents for fixes (tasks 4.5 to 4.8)
- Steering: all always-included files; `restoration-principles.md` drove finding R2-5
- Feature Spec: `card-domain-and-loom-engine` tasks 4.5 to 4.8 and checkpoint 5 complete; requirements and design amended twice ("G1 review resolutions", "G1 review round 2 resolutions")
- Hooks fired: sub-agents reported the `.gitignore` check each time (nothing under `.kiro` ignored); trigger source unverified. "Typecheck and test after task": not observed
- MCP tools used: none
- Bugfix Spec: none
- Tests: round 1 review FAIL (B-1 hook-mapping signatures and missing profile checks; B-2 `INVALID_DECK` documented without a report type), round 2 FAIL (R2-1 doc mismatch; R2-5 `setInferred` could override an observed cell, against the restoration principles), round 3 PASS. The reviews judged signatures and documented semantics against the spec, not test results. Surface guard now records declaration text; a changed return type or an added optional parameter makes it fail, regeneration is refused under `CI`, and a regeneration run fails after writing (checked live). `npm run check`: typecheck passed, 14 files and 91 tests passed
- Screenshots: none
- Commits: ca45a4f, b4f8388, this entry's commit; tag `domain-freeze-1.1.0`
- Decisions: new error codes `DECK_SHAPE_MISMATCH`, `CARD_INDEX_OUT_OF_RANGE`, `INVALID_APPROVAL_HISTORY`, `OBSERVED_CELL_PROTECTED`. No implicit default for hook mapping or mirror. From this commit, `types.ts`, `result.ts`, `brand.ts`, `limits.ts`, `profile/*`, `index.ts` and every exported signature change only through a spec update. Open non-blocking items: SG-R3-1 (`createDeck` `INVALID_EDIT_HISTORY` lacks a requirement clause), N-R3-1 to N-R3-5 (wording and test details).
### 2026-11-27  Correction: history rewritten to remove private planning documents
- Surface: Kiro IDE
- Steering: unchanged
- Feature Spec: none
- Hooks fired: "Protect .kiro from .gitignore" (fileEdited) fired after a temporary script outside the repository was saved, not only after `.gitignore` saves, so its file pattern matches more than intended. Its `git check-ignore` check found nothing under `.kiro` ignored
- MCP tools used: none
- Bugfix Spec: none
- Tests: none for this change
- Screenshots: none
- Commits: this entry's commit
- Decisions: at the user's request, `docs/PLAN.md`, `docs/RISKS.md` and `docs/DEMO_SCRIPT.md` are private. They now live in an ignored local `private/` folder and were removed from every commit with `git filter-repo`. The Kiro trail and review documents stay public. The rewrite gave every commit a new hash; the original history is kept in a local backup bundle. Commit hashes cited in earlier entries and in `docs/reviews/` refer to the old history. Their new values:

| Old hash | New hash |
|---|---|
| c4abaac | d7d1988 |
| 7a94742 | 7a94742 |
| 2e425ed | 013a549 |
| 0a7b5c8 | 100407f |
| eda2b02 | ffd1d0a |
| b44b606 | ed36a7e |
| 96d590a | 9c5570f |
| c3336f6 | 10593ba |
| c40cf39 | 7d97b49 |
| 7691139 | removed (it only added the planning files) |
| 9e0b5dc | fbf1881 |
| d3b19d3 | 69fa2ba |
| 98dfe28 | fe09ba3 |
| af0ff63 | 0b7e8ce |
| 26a46c7 | eddc8b4 |
| af339af | f49b66e |
| ca45a4f | e404e08 |
| b4f8388 | 5ad909a |
| e9d80eb | c634ed8 |
| 3c2162b | e0193a8 |

Earlier entries that mention `docs/PLAN.md` describe the plan as it was; that file is no longer in the repository.
### 2026-11-27  Domain task 6 (core deck work) and the approval integrity amendment (interface 1.2.0, not yet re-frozen)
- Surface: Kiro IDE, main session (single worker, as task 6 requires)
- Steering: all always-included files; `restoration-principles.md` drove the approval fixes; `testing-standards.md` for the tests
- Feature Spec: `card-domain-and-loom-engine` tasks 6.1 to 6.19 complete. Requirements amended (5.14 narrowed, 5.40 to 5.42, 13.30, `DECK_APPROVED` in 16.1), design amended (check order, undo approval rule, version 1.2.0), task 6.19 added
- Hooks fired: "Protect .kiro from .gitignore" fired after many file saves in this session, not only `.gitignore` saves; every check found nothing under `.kiro` ignored. "Typecheck and test after task": not observed
- MCP tools used: none
- Bugfix Spec: none. The two defects were found by property tests before any release and fixed through a spec amendment
- Tests: `npx vitest --run`: 25 files, 139 tests passed; `tsc --noEmit` clean. Properties 6 to 11, 25, 26 and 29 run with their register seeds. A generator probe over 300 decks produced 340 user edits, 517 inferences, 26 undos and 167 withdrawals, so the properties exercise real histories
- Screenshots: none
- Commits: this entry's commit
- Decisions: Properties 8 and 26 found that an approved Deck could hold a value no one reviewed, in two ways: an inference on an approved Deck kept it approved, and an undo restored `approved` after a later action. The user approved the fix: `setInferred` returns new code `DECK_APPROVED` on an approved Deck, and undo restores `approved` only when its edit is still the latest entry and its `unapproved` record is the latest record. The exported `ErrorCode` union changed, so the interface is 1.2.0 and the surface snapshot was regenerated once (diff: the error-code union and the version only). The interface is NOT re-frozen: an independent review is required, and no review agent was available in this session.
### 2026-11-27  First independent Kiro Crew review of domain interface 1.2.0: FAIL, then fixes
- Surface: Kiro Crew. The main Kiro IDE session dispatched one `kirocrew-worker` sub-agent (id `5224b82aaf4dc116`) through `spawn_sub_agents`. Two earlier attempts in this session failed and are recorded here as they happened: the Crew gateway on 127.0.0.1:5476 was not running (fixed by the user starting Kiro Crew), then the agent harness was OpenAI Codex, which Crew refuses on native Windows (fixed by the user selecting Kiro CLI in Settings, Agent Harness). The worker's transcript is at `~/.kiro/crew/subagents/5224b82aaf4dc116/result.txt` (local, not committed)
- Steering: all always-included files; `restoration-principles.md` was the reviewer's main yardstick
- Feature Spec: `card-domain-and-loom-engine`; requirements and design amended ("Review 1.2.0 resolutions"), task 6.20 added
- Hooks fired: "Protect .kiro from .gitignore" fired after every file save, including temporary scripts outside the repository; each check found nothing under `.kiro` ignored. "Typecheck and test after task": not observed
- MCP tools used: `kirocrew-core` `spawn_sub_agents`
- Bugfix Spec: none
- Tests: the reviewer did not rely on tests. It read the code, ran a random walk of 25,848 successful public operations (5,584 approved states) and found three blocking defects: B-1 `removeCard` of a card with history produced a Deck the validator rejects; B-2 an empty policy note produced an approved Deck the validator rejects; B-3 three TSDoc error-code lines had been replaced by a stray `+` during a scripted edit. After the fixes: `tsc --noEmit` clean, `npx vitest --run` 26 files and 156 tests passed
- Screenshots: none
- Commits: this entry's commit; review document `docs/reviews/2026-11-27-g1-domain-interface-1.2.0.md`
- Decisions (approved by the user): `removeCard` refuses a card with history; `requestApproval` checks the policy note and validates before approving; `createDeck` and `insertCard` validate their result; imported approval records are not evidence of review, so the loom and SVG entry points re-validate before honouring approval and `importDeckJson` reports `approvalImported` for the UI (cryptographic verification deferred and documented). Eight functions now return `ReportedError`; the surface snapshot changed in exactly those eight plus `ImportedDeck`. The interface is still not frozen: a second Crew review follows.
### 2026-11-27  Second independent Kiro Crew review of domain interface 1.2.0: FAIL on a documentation defect, then fixes
- Surface: Kiro Crew, one `kirocrew-worker` sub-agent (id `d304f3619d93902b`) dispatched from the Kiro IDE session through `spawn_sub_agents`; transcript at `~/.kiro/crew/subagents/d304f3619d93902b/result.txt` (local)
- Steering: all always-included files
- Feature Spec: `card-domain-and-loom-engine`; "Review 1.2.0 round 2 resolutions" added to requirements and design
- Hooks fired: "Protect .kiro from .gitignore" after every file save; nothing under `.kiro` ignored. "Typecheck and test after task": not observed
- MCP tools used: `kirocrew-core` `spawn_sub_agents`
- Bugfix Spec: none
- Tests: the reviewer marked B-1, B-2, B-3, G-1, G-2 resolved and G-3 accepted by the spec. Its adversarial search made 48,000 public call attempts (14,663 successful) and reached 3,252 approved Decks; none failed `validateDeck` and none held a value that differed from its last approval. It also mutated the implementation one line at a time: the mutants that Properties 6, 10 and 11 target all fail the suite; two survive (a Property 29 isolation gap and an unreachable redundant guard). Blocking R2-1: the `runToEnd` TSDoc omitted `INVALID_DECK`. After the fixes: `tsc --noEmit` clean, 26 files and 157 tests passed, surface snapshot unchanged
- Screenshots: none
- Commits: this entry's commit; review document `docs/reviews/2026-11-27-g1-domain-interface-1.2.0-r2.md`
- Decisions: R2-1 fixed in TSDoc; R2-2 design paragraphs aligned with the S-8 rows and stale Q3 marked resolved; R2-3 Req 8.19 says fresh validation precedes every other check; G-4 seed register row added; one missing example (edit, re-approve, undo) added. Known non-blocking limits recorded in the review: malformed hand-built cards without `cells` throw instead of returning `INVALID_DECK`; at the 10,000-card limit, `insertCard` and `requestApproval` take about 4.7 seconds because they validate the whole Deck. A third review follows before the freeze.
### 2026-11-27  Third independent Kiro Crew review of domain interface 1.2.0: FAIL on R3-1, then fix with a regression test
- Surface: Kiro Crew, one `kirocrew-worker` sub-agent (id `a0ff6dc85936e3e0`) dispatched from the Kiro IDE session. It waited about 20 minutes in `waiting_permission` until the user approved its first shell command in Kiro Crew, then ran 26 minutes and used 12.3 credits (reported by Crew)
- Steering: all always-included files; `restoration-principles.md`; `testing-standards.md` (regression test before fix)
- Feature Spec: `card-domain-and-loom-engine`; new Req 5.45 and "Review 1.2.0 round 3 resolutions" in requirements and design
- Hooks fired: "Protect .kiro from .gitignore" after every file save; nothing under `.kiro` ignored. "Typecheck and test after task": not observed
- MCP tools used: `kirocrew-core` `spawn_sub_agents`, `spawn_status`
- Bugfix Spec: none
- Tests: the reviewer's search made 80,000 attempts per run over seeds 1 to 4,000. With typed calls and hand-built invalid cards: 30,989 successful calls, 16,415 approved Decks, zero invalid returns, zero approved Decks that changed after approval. With out-of-type arguments added it found R3-1: an untyped `userEdit` with value 2 on an approved Deck, followed by its undo, restored `approved` over an invalid entry (5 approved invalid Decks). Fix: the undo restores `approved` only when the resulting Deck validates. The new regression test failed against the previous `edit.ts` and passes now. `tsc --noEmit` clean, 26 files and 158 tests passed, surface snapshot unchanged
- Screenshots: none
- Commits: this entry's commit; review document `docs/reviews/2026-11-27-g1-domain-interface-1.2.0-r3.md`
- Decisions: Req 5.45 added (no signature change). Design text for `createDeck`, `insertCard` and `create` aligned (NB-1, NB-2). Out-of-type arguments to `userEdit` and `revokeApproval` still return unapproved Decks that fail validation (NB-4); approval refuses them, so this stays a recorded non-blocking limit. A fourth review follows before the freeze.

### 2026-12-01  Correction: dates of earlier entries
- Surface: Kiro IDE
- Decisions: Several earlier headings carry the wrong date. Git author dates (preserved by the history rewrite) show the real dates. Earlier entries are left unchanged; this entry corrects them.
  - "M0 scaffold, hooks, MCP configuration and domain task 1.1", "Domain tasks 1.2 ... 1.3", "Domain tasks 2.1 ... 3.3", "Domain tasks 3.4 ... 4.4" and "Kiro Crew dry run attempted from the IDE: blocked" (headed 2026-11-26): commits dated 2026-11-27.
  - "Domain interface freeze (task 5), after three independent reviews" (headed 2026-11-26): fix and freeze commits dated 2026-11-28; review documents written between 2026-11-27 21:10 and 2026-11-28 01:12 local time (file timestamps).
  - "Correction: history rewritten to remove private planning documents" (headed 2026-11-27): commits dated 2026-11-28.
  - "Domain task 6 ..." and the first, second and third Kiro Crew reviews of interface 1.2.0 (headed 2026-11-27): commits dated 2026-12-01 (`69e69cd`, `513df79`, `6d1268c`, `f6248d3`).
  - The review documents `docs/reviews/2026-11-27-g1-domain-interface-1.2.0*.md` keep their file names because the spec cites them; their date prefix is a series label. Round 4 states its real date (2026-12-01) inside the document.

### 2026-12-01  Fourth independent Kiro Crew review of domain interface 1.2.0: PASS; interface re-frozen
- Surface: Kiro Crew, one `kirocrew-worker` sub-agent (id `4cfa23efc302c347`) dispatched from the Kiro IDE session. Crew recorded 309 s elapsed, 28 turns and 8.46 credits (`state.json`, `tombstone.json`)
- Steering: all always-included files; `restoration-principles.md`; `kiro-evidence.md`
- Feature Spec: `card-domain-and-loom-engine`; freeze records appended to requirements and design; task 6.20 checked
- Hooks fired: none observed for this step's edits, which a script made. The `.gitignore` check for `.kiro` was run by hand (`git check-ignore -v`, exit 1, nothing ignored). "Typecheck and test after task": not observed
- MCP tools used: `kirocrew-core` `spawn_sub_agents`, `spawn_status`
- Bugfix Spec: none
- Tests: the reviewer reviewed HEAD `f6248d3` and ran a search of 80,000 attempts per run over seeds 1 to 4,000, with typed and out-of-type arguments. At HEAD: 0 approved Decks rejected by `validateDeck` and 0 approved Decks whose values differ from their last approved record (runs A to C). Control runs on `6d1268c` found 1 and 16 approved invalid Decks, all from `undoEdit`, which shows the search detects R3-1. After applying F-3 and F-4: `tsc --noEmit` clean, 26 files and 158 tests passed, surface snapshot unchanged
- Screenshots: none
- Commits: this entry's commit; tag `domain-freeze-1.2.0`; review document `docs/reviews/2026-11-27-g1-domain-interface-1.2.0-r4.md`
- Decisions: VERDICT: PASS. Text-only notes applied before tagging: F-3 (Req 5.14 and 5.42 cite 5.45; Req 8.8 cites 8.19) and F-4 (new Req 13.32 for the R3-1 regression example). F-1 (validation cost on a restoring undo) and F-2 (out-of-type Action_Ids give unapproved invalid Decks, which approval refuses) are recorded non-blocking limits. A signature change from here needs a spec update and a new review.

### 2026-12-01  Domain task 7 checkpoint and Group B (tasks 8 to 12) by five parallel Kiro Crew workers
- Surface: Kiro Crew, five `kirocrew-worker` sub-agents dispatched from the Kiro IDE session with `spawn_run`, each in its own git worktree and branch (`group-b/task-8` to `group-b/task-12`) created from `0df1b74`. Crew records (`tombstone.json`): task 8 `a00a7fc461270fff` 449 s, 11.28 credits; task 9 `d1d350e829e0d322` 691 s, 20.89 credits; task 10 `2d05369f9291ed96` 145 s, 2.88 credits; task 11 `4f1c7cb20e7a76c5` 302 s, 8.03 credits; task 12 `91da2878bf794e69` 242 s, 7.38 credits. Tasks 11 and 12 were queued by Crew for low memory and started when the first workers finished
- Steering: all always-included files; `testing-standards.md`; `restoration-principles.md`; `jacquard-card-format.md`
- Feature Spec: `card-domain-and-loom-engine` tasks 7 to 12 (task 13 checkpoint still open); "Group B integration notes" appended to the design; `SEED_AUX_TRUNCATION` (20260194) added to the seed register before dispatch
- Hooks fired: none observed for this step's edits, which scripts and workers made. The `.gitignore` check for `.kiro` was run by hand (`git check-ignore -v`, exit 1, nothing ignored). "Typecheck and test after task": not observed
- MCP tools used: `kirocrew-core` `spawn_run`, `wait`
- Bugfix Spec: none
- Tests: each worker reported `tsc --noEmit` clean and a green `npx vitest --run` in its worktree. After merging all five branches into `main`: `tsc --noEmit` clean, 40 files and 298 tests passed (158 earlier, plus 26 deck JSON, 62 loom, 11 bitmap, 27 SVG and 14 docs sync), surface snapshot unchanged. No mutation testing was run
- Screenshots: none
- Commits: `0df1b74` (task 7 checkpoint, seed); worker commits `229ac22`, `dcd4679`, `b0c5211`, `4e88ab4`, `4d361cd`; merges `136e619`, `00a069a`, `82243ec`, `e315fd9`, `6ea4676`; this entry's commit
- Decisions: Workers worked in separate worktrees so one worker's half-written files could not break another's typecheck; one integrator merged and ran the combined check. Where tasks.md predates the amendments, workers followed the amended requirements (fresh validation first in loom and SVG, Req 8.19 and 11.12; `approvalImported`, Req 7.18; empty bitmap, Req 10.10; both 1.1.0 and 1.2.0 changes documented). Choices where the design was silent are recorded in the design's "Group B integration notes". The worker results were checked by the integrator, not by an independent reviewer.

### 2026-12-01  Independent Kiro Crew review of Group B: FAIL on a test gap, fix, round 2 PASS; task 13 closed
- Surface: Kiro Crew, `kirocrew-worker` sub-agents dispatched from the Kiro IDE session with `spawn_run`. Round 1 ran three reviewers in parallel on HEAD `e04341e`: deck JSON and bitmap `abcbe73f982e1ab3` (407 s, 5.29 credits), loom `a1d07569300ac248` (594 s, 6.06 credits), SVG and docs `714150f7a6bcdd62` (900 s, 18.33 credits). Round 2 on `b252881`: `6a81a04e8018aacd` (262 s, 5.18 credits). Figures from Crew `tombstone.json`
- Steering: all always-included files; `testing-standards.md`; `restoration-principles.md`; `kiro-evidence.md`
- Feature Spec: `card-domain-and-loom-engine` task 13 (checkpoint, Group B merged)
- Hooks fired: "Protect .kiro from .gitignore" fired after a file save in this step (a temp script); `git check-ignore -v` exited 1, nothing under `.kiro` ignored. "Typecheck and test after task": not observed
- MCP tools used: `kirocrew-core` `spawn_run`, `wait`
- Bugfix Spec: none
- Tests: round 1 verdicts PASS (deck JSON and bitmap, 23 of 25 mutants killed), PASS (loom, 23 of 24 killed), FAIL B-1 (SVG and docs: 26 of 30 SVG mutants killed; mutant M7, which draws circles for down cells, passed all 27 SVG tests; docs mutants D13 to D18 survived). Fix commit `b252881`: SVG tests now assert that no circle is drawn for an observed down or unresolved cell and that the circle count adds up; docs corrected (format name, readiness wording, assumptions statements, session-log status line, `SEEK_OUT_OF_RANGE` meaning); bitmap stores a `-0` bit as `+0`; new tests for the 2,048 boundary, the nested config snapshot and docs honesty statements; P15 timeout raised to 60 s. The integrator re-ran 7 surviving mutants (M7, M11, M19, `-0`, D13, D16, credit removal) in a scratch worktree: all 7 killed. Round 2 verdict PASS, B-1 RESOLVED. Combined: `tsc --noEmit` clean, 40 files and 304 tests passed, surface snapshot unchanged
- Screenshots: none
- Commits: `b252881`; this entry's commit; review documents `docs/reviews/2026-12-01-group-b-deckjson-bitmap.md`, `-loom.md`, `-svg-docs.md`, `-svg-docs-r2.md`
- Decisions: a test that cannot fail on a misdrawn card was treated as blocking, and the fix was re-reviewed by a fresh reviewer before the checkpoint closed. Recorded non-blocking items: the docs forbidden-word scan covers the five domain docs only; the 60 s P15 timeout can hide a slowdown; the circle-count assertion must change if a new circle kind is added; `step`, `seek` and `reset` trust their input state (Req 8.19 names only three functions); the exporter cannot tell an imported approval from a session approval.

### 2026-12-01  Session log and replay (task 14) and properties 14 and 24 (tasks 16.1, 16.6) by Kiro Crew workers, reviewed; domain benchmark script
- Surface: Kiro Crew, `kirocrew-worker` sub-agents dispatched from the Kiro IDE session with `spawn_run`, each in its own git worktree from `591fa91`. Implementation: task 14 `ebd2ff7c129c4948` (3,216 s, 55.45 credits); tasks 16.1 and 16.6 `99c4210d4725725a` (415 s, 9.72 credits). Independent reviews: task 14 `3b4a519a391b3352` (1,535 s, 11.18 credits); tasks 16.1 and 16.6 `4a11a99ba8ed4384` (599 s, 5.62 credits). Figures from Crew `tombstone.json`. The benchmark script was written by the integrator in the IDE session
- Steering: all always-included files; `testing-standards.md`; `restoration-principles.md`; `kiro-evidence.md`
- Feature Spec: `card-domain-and-loom-engine` tasks 14.1 to 14.12, 16.1 and 16.6 done; 16.4 started (script written, not closed, see Decisions)
- Hooks fired: "Protect .kiro from .gitignore" fired after file saves in this step (a temp script and `scripts/bench-domain.ts`); `git check-ignore -v` exited 1 each time, nothing under `.kiro` ignored. "Typecheck and test after task": not observed
- MCP tools used: `kirocrew-core` `spawn_run`, `wait`
- Bugfix Spec: none
- Tests: workers reported mutants killed in throwaway copies (task 14: 24 of 24; tasks 16.1 and 16.6: 9 of 9). Reviews: task 14 VERDICT: PASS (20 of 20 reviewer mutants killed; no way found to reach an approved state that a live call would refuse); tasks 16.1 and 16.6 VERDICT: PASS (12 of 14 reviewer mutants killed; M10 is killed by `bitmap.test.ts`, M14 is equivalent at threads-per-hook 1). After merging and the review text fixes: `tsc --noEmit` clean, 48 files and 354 tests passed, surface snapshot unchanged. The full check now takes about 95 s (it was about 20 s before task 14)
- Benchmark (`npm run bench:domain -- --export-cards 41`, one recorded run, node v26.13.1, win32 x64, AMD Ryzen 7 7435HS, 16 logical CPUs, 3 repeats): `runToEnd` at 625 passes by 6,400 warps (4,000,000 cells), median 871 ms; `exportDeckJson` of 41 Garín cards (8,142,789 bytes), median 82 ms; `replaySession` of 100,000 actions, median 3,041 ms. With the default 10,000 cards, `exportDeckJson` threw `RangeError: Invalid string length` in the canonical writer
- Screenshots: none
- Commits: worker commits `c2c2295`, `3782571`; merges `d534956`, `b00310f`; `ce8188f` (session-log doc status); this entry's commit; review documents `docs/reviews/2026-12-01-task-14-session.md` and `docs/reviews/2026-12-01-tasks-16-1-16-6.md`
- Decisions: Recorded non-blocking items: the digest cache assumes Decks are never mutated in place (documented); an unknown payload field gives `UNKNOWN_FIELD` on replay but `SESSION_ACTION_INVALID` on append; an `undefined` payload key reached through a cast records a log that export refuses; property timeouts of 180 s or more; `initialLoomConfiguration` is checked only for unknown fields; Property 24 compares states without their deck snapshot. Open finding for the user (not fixed): one Garín card exports to about 200 KB of Deck JSON, so the 8 MiB import limit holds about 41 cards while the Deck limit is 10,000, and export of a deck at the limit throws instead of returning an error. Task 16.4 stays open until this is decided.