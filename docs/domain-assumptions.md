# Historical assumptions and open confirmations

The card domain library models the Garín card format as described in Rodas Lorente et al. (2025), https://doi.org/10.1007/s11042-025-20917-9. It is not a general Jacquard standard.

**None of the assumptions A1 to A11 is verified against the paper.** The items that are profile data are stored as `unverified` in `GARIN_PROFILE`, each with a `basis`; A7 and A10 have no profile field. Code that depends on an item carries a comment `// UNVERIFIED A<n>` that points to `.kiro/steering/jacquard-card-format.md`. SVG export metadata records the status and basis of the geometry fields. The workbench UI is not built yet; its spec requires it to show them.

When an item is checked, the page or figure that confirms it is recorded in the machine profile and in `.kiro/steering/jacquard-card-format.md`. The "Paper page or figure" column below is still empty for every item.

**Correction path.** For every item, a correction is a change to profile data only (`src/domain/profile/garinProfile.ts` and its `verification` entries). It does not change the deck schema or the loom code.

**Licence (A10).** The licence and terms of the Garín5 dataset are unchecked. No dataset samples are redistributed by this library. Test fixtures are synthetic. Check the licence before any sample is added.

## Table A1 to A11

| ID | Item | Working value (unverified) | Basis | Where the code depends on it | Paper page or figure | Correction |
|----|------|----------------------------|-------|------------------------------|----------------------|------------|
| A1 | The eight central alignment positions | A placeholder: row 25, columns 0 to 7, role "alignment (placeholder)". It was inferred from the 51 x 8 geometry and not observed in the paper. | `geometric-inference` | `garinProfile.ts` (`reservedPositions`, `verification.reservedPositions`); SVG export labels them "inferred location" | To be recorded | Profile data only |
| A2 | Two larger end holes | Separate from the instruction grid. Declared as `endHoles`, with no geometry. Their placement and effect on the 51-row count are not confirmed. | `unknown` | `garinProfile.ts`; SVG metadata | To be recorded | Profile data only |
| A3 | Axis of the 51 rows and 8 columns on the card, and photo orientation | 51 rows by 8 columns in grid coordinates. `gridRow` 0 is the top as drawn. "Bottom-up" means descending `gridRow`. | `unknown` | `readOrder.ts`; `exportSvg.ts`; `gridToPhysical` axes | To be recorded | Profile data only |
| A4 | Read-order mapping onto the 400 readable positions | Column by column, starting at the rightmost column, bottom-up, reserved positions skipped. The handling of the reserved positions is not confirmed. | `unknown` | `readOrder.ts` | To be recorded | Profile data only |
| A5 | Meaning of threads-per-hook | Default 16. The meaning, the reason for 16 and the map from read order to warp threads are not confirmed. | `unknown` | `hookMapping.ts`; `config.ts` | To be recorded | Profile data only |
| A6 | Mirror handling | Explicit in each loom configuration, no default. Whether it belongs to the machine or the design is not confirmed. | `unknown` | `garinProfile.ts` (`mirrorOptions`); `config.ts` requires an explicit mirror | To be recorded | Profile data only |
| A7 | Whether all designs may be non-symmetrical | Symmetry is not assumed. The domain has no symmetry logic. | `unknown` | None | To be recorded | Not applicable |
| A8 | Card-to-pass mapping | One card per pass, in deck order (`one-card-per-pass` in the profile). Repeated or skipped cards are not confirmed. | `unknown` | `garinProfile.ts` (`cardToPass`); `interpreter.ts` | To be recorded | Profile data only |
| A9 | Physical dimensions and hole sizes | Unknown. The profile declares none. `mm` SVG export is refused. Needed before any physical export claim. | `unknown` | `exportSvg.ts` | To be recorded | Profile data only |
| A10 | Licence and terms of the Garín5 dataset | Unknown and unchecked. No samples are redistributed. | `unknown` | None (outside this feature) | Not a paper item; check the dataset terms | Not applicable |
| A11 | Which hook mapping applies: `contiguous-visualization` or `repeat` | Both offered. The loom configuration must pick one. Neither is claimed as historical fact. | `unknown` for both mappings in the profile. Stated motivation: `repeat` is historically motivated only; `contiguous-visualization` is a visualization convenience. | `hookMapping.ts`; `docs/domain-loom.md` | To be recorded | Profile data only |

Consequence of A4, A5 and A11: with 400 hooks and 16 threads per hook, both mappings give 6,400 warp threads and at most 625 passes under the 4,000,000-cell cap. See `docs/domain-loom.md`, section 4.

## Open confirmations Q1 to Q5

These come from the "Open questions" section of `design.md`. Q3 is resolved. The others are open.

| ID | Status | Question | Current behaviour |
|----|--------|----------|-------------------|
| Q1 | Open | Reserved placeholder location (A1). Confirm row 25, columns 0 to 7, or supply another place until the paper's figures are checked. | The placeholder is used so that the readable count is 400. Correction is profile data only. |
| Q2 | Open | Sequence numbering. Confirm the two-sequence reading: approvals contiguous from 1 in their own list, and cell entries contiguous from 1 across the deck (`lastEntrySequence`). An action that touches both shares its `actionId`. | One shared sequence cannot keep the approvals list contiguous from 1, as Req 6.5 states. |
| Q3 | Resolved | Approval restore on undo (Req 5.14). | Resolved by the approval integrity amendment of interface 1.2.0 (Req 5.41, 5.42, 5.45): undo restores `approved` only when the reversed edit is still the latest entry, its `unapproved` record is the latest record, and the resulting deck validates. See `docs/domain-loom.md`, section 8. |
| Q4 | Open | Multi-level undo (Req 5.15). Confirm the limit, or amend Req 5.15 to walk back through earlier user edits. | After an undo, the latest entry is an `undo` entry, so a second undo on the same cell returns `NOTHING_TO_UNDO` until a new edit is made. |
| Q5 | Open | Reading of "bottom" (A3). Confirm after checking the figures. | "Bottom-up" is descending `gridRow`, with row 0 at the top as drawn. It changes if the paper shows the card in another orientation. |

## Other limits stated elsewhere

- Restoration confidence is algorithmic and uncalibrated. `null` means not evaluated. See `docs/domain-loom.md`, section 6.
- The virtual loom is an educational simulation. It makes no claim of compatibility with physical looms.
- Cryptographic verification of imported approval records is a deferred, documented limitation. See `docs/domain-loom.md`, section 8.
- The session digest is a non-cryptographic checksum, never tamper-proof. See `docs/domain-session-log.md`.
- Jacquard cards do not encode fabric colours. Colours come only from a separate, user-supplied layer.
