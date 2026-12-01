# Domain loom, read order and approval contract

Interface version 1.2.0. This is an educational simulation, not a statement about any physical loom.

> Educational Jacquard-inspired simulation. Not compatible with, and does not drive, physical looms.

The sentence above is `SIMULATION_DISCLAIMER` (`src/domain/loom/disclaimer.ts`). Every simulation state and every fabric result carries it. A test checks that this file contains the constant exactly.

The card format is the GarA-n card format described in Rodas Lorente et al. (2025), https://doi.org/10.1007/s11042-025-20917-9. It is not a general Jacquard standard. The values below are working assumptions. Every one of them is unverified against the paper unless this file says otherwise. None is said to be verified. See `docs/domain-assumptions.md` for A1 to A11.

## 1. Read order for GarA-n

- The grid has 51 rows and 8 columns (408 positions). Eight positions are reserved and 400 are readable.
- The working read order is column by column, starting at the rightmost column, bottom-up inside a column, with reserved positions skipped. Read indices run from 0 to 399.
- Here "bottom" means descending `gridRow`, with row 0 at the top as drawn. This depends on the card orientation in the photo (assumption A3).
- The exact handling of the reserved positions, and the orientation, are not confirmed (assumptions A3 and A4, both unverified).
- The read order is data in the machine profile. Correcting it needs a profile change, not a code change.
- Grid coordinates, read indices and fabric coordinates are separate systems. The library converts between them with named, tested functions.

## 2. Hook mappings

The loom configuration must name one mapping. There is no default (`HOOK_MAPPING_NOT_CONFIGURED`). `t` is threads per hook, `h` is the hook (read) index and `readableCount` is 400 for GarA-n.

| Mapping | Warp indices driven by hook `h` | Standing |
|---------|--------------------------------|----------|
| `contiguous-visualization` | `h * t + k`, for `k` from 0 to `t - 1` | A display convenience. Not verified and not claimed as historical. |
| `repeat` | `h + k * readableCount`, for `k` from 0 to `t - 1` | Motivated by Jacquard harness tie-ups. Not verified. |

- Neither mapping is verified (assumptions A5 and A11).
- The mapping choice does not change the deck.
- Both mappings give `readableCount * t` warp threads.

## 3. Mirror

- The loom configuration must name a mirror orientation from the profile's options (`none` or `mirrored`). There is no default (`MIRROR_NOT_CONFIGURED`).
- Mirror is applied after the hook mapping. `mirrored` maps warp index `w` to `warpCount - 1 - w`.
- The library never flips a deck silently. Whether mirror belongs to the machine or to the design is unconfirmed (assumption A6).

## 4. Threads-per-hook consequences

The fabric cap is 4,000,000 cells (warp threads times passes). One card is one pass (assumption A8, unverified). Threads-per-hook is an integer from 1 to 64. The default of 16 in the GarA-n profile is unverified (assumption A5).

| Threads per hook | Warp threads (400 x t) | Maximum passes (4,000,000 / warps, rounded down) |
|-----------------:|-----------------------:|-------------------------------------------------:|
| 16 | 6,400 | 625 |
| 10 | 4,000 | 1,000 |
| 64 | 25,600 | 156 |
| 1 | 400 | 10,000 |

Checks: 400 x 16 = 6,400 and 4,000,000 / 6,400 = 625. 400 x 10 = 4,000 and 4,000,000 / 4,000 = 1,000. 400 x 64 = 25,600 and 4,000,000 / 25,600 = 156.25, so 156. 400 x 1 = 400 and 4,000,000 / 400 = 10,000, which equals the maximum deck size.

- The numbers are identical for both hook mappings. The mappings differ only in which warp threads each hook drives.
- A deck with more passes than the cap returns `FABRIC_TOO_LARGE`, stating the warp count, the pass count and the cap.
- The 16 may instead be a property of the machine's hook-to-thread arrangement. The mapping is profile data and is not hard-coded as a product.

## 5. Bitmap pattern space

- A bitmap converts to a deck only when its width equals `readableCount` and its height is 1 to 10,000 rows. Reserved positions carry no data. There is no cropping, padding or scaling.
- Each generated cell has provenance `observed`, a raw observation equal to the bitmap value and restoration confidence 1. A supplied bitmap is treated as ground-truth input. The deck starts `unapproved`.
- Rendered fabric width is `readableCount * t`. Each hook's value spans its `t` threads. Under `contiguous-visualization` those threads are adjacent. Under `repeat` they are spaced `readableCount` apart.
- With `t` = 1, mirror `none` and either mapping, the lifted cells of the fabric equal the bitmap's 1 values, row for row.
- The caller decodes and thresholds images. The library takes an array of arrays of numbers.

## 6. Restoration confidence

- Restoration_Confidence is computed by an algorithm. It is uncalibrated. This repository contains no calibration run, so no accuracy or calibration claim is made.
- `null` means "not evaluated". It is different from `0`, which is an evaluated confidence of zero. Import, export, user edits, undo, approval, structure operations and replay never turn `null` into `0` or the reverse.
- Card detection assigns `null`. A bitmap import assigns 1. Only the inference function (`setInferred`) assigns a computed number, and it rejects `null` with `PROBABILITY_OUT_OF_RANGE`.
- The deck-level `confidenceCalibration` marker is `uncalibrated` unless a caller supplies a benchmark reference.
- Hole likelihood (how likely a hole is present in the image) and restoration confidence (how likely the effective value is right) are separate fields.
- The loom and the SVG exporter give identical output for decks that differ only in confidence values.

## 7. Withdrawal model (interface 1.1.0)

Version 1.1.0 added `withdrawInference`, `latestLiveEntry`, `PreviousFields`, the `withdrawal` entry, the `withdraw-inference` session action kind, the `withdrawal` approval cause and the code `NOTHING_TO_WITHDRAW`.

- An inference is reversed only by `withdrawInference`. Undo works for user edits only.
- `setInferred` stores the previous fields (value or absence, provenance, confidence including `null`, evidence) in its `inference` entry.
- `withdrawInference` checks, in order: `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE`, `DUPLICATE_ACTION_ID`, `INVALID_EDIT` (the latest live entry is a user edit), `NOTHING_TO_WITHDRAW` (no live entry, or the latest live entry is not an inference).
- On success it appends a withdrawal entry that restores the previous fields. It never removes or edits an earlier entry. The raw observation is unchanged.
- If the deck is `approved`, it also appends an `unapproved` approval record with cause `withdrawal`, even when the withdrawn inference was the value an earlier approval covered. If the deck is `unapproved`, it appends no approval record.
- After a withdrawal, undo returns `NOTHING_TO_UNDO` for that cell. No operation reverses a withdrawal. A new inference sets a value again.

## 8. Approval integrity (interface 1.2.0)

Version 1.2.0 adds `DECK_APPROVED` and the narrowed undo rule. An approval covers exactly the values a person reviewed. The rules are:

- **`DECK_APPROVED` (Req 5.40).** `setInferred` on an approved deck returns `DECK_APPROVED` and changes nothing. The caller revokes approval first. It is checked after `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE` and `DUPLICATE_ACTION_ID`, before the input checks.
- **Narrowed undo (Req 5.14, 5.41).** Undoing a user edit made on an approved deck restores `approved` only if both hold: the edit is still the deck's latest history entry, and the deck's last approval record is the `unapproved` record that edit appended (same action id, cause `edit`). Otherwise the deck stays or becomes `unapproved`.
- **Valid deck only (Req 5.45).** Even then, the library runs `validateDeck` on the result first. If it fails, undo appends an `unapproved` record instead (or none, if the deck is already `unapproved`). The undo itself succeeds and returns no error.
- **Only two operations append `approved` (Req 5.42).** `requestApproval` and the narrowed undo of Req 5.41 and 5.45.
- **Policy note (Req 5.43).** For the ambiguous-as-down policy, an empty or whitespace-only note returns `EDIT_NOTE_REQUIRED`, and a note over 1,000 characters returns `EVIDENCE_TOO_LONG`. These checks follow `DUPLICATE_ACTION_ID`. The derived action id `<actionId>#<cardId>#<readIndex>` is checked for uniqueness (Req 5.39).
- **Validate before approving (Req 5.44).** `requestApproval` runs `validateDeck` on the resulting deck before it appends `approved`. A failure returns `INVALID_DECK` with the violation report and leaves the deck unchanged. `createDeck` and `insertCard` also validate their result (Req 6.17).
- **Fresh validation in the loom and SVG (Req 8.19, 11.12).** `create`, `runToEnd` and `passResult` run `validateDeck` before honouring approval. So do `exportCardSvg` and `exportDeckSvg`. A failure returns `INVALID_DECK` with the report. This check comes before every other check of those functions, including `DECK_NOT_APPROVED`.
- **Imported approval is not evidence of review (Req 7.18).** `importDeckJson` always validates and reports `meta.approvalImported`, which is true when the imported deck's current state is `approved`. The UI should label such an approval as imported and offer a fresh review.
- **`removeCard` (Req 6.16).** It returns `INVALID_EDIT_HISTORY` for a card with any history entry, because removing entries would break the contiguous entry sequence. It is checked after `UNKNOWN_CARD` and before `DECK_SIZE_OUT_OF_RANGE`.
- The functions `createDeck`, `insertCard`, `requestApproval`, `create`, `runToEnd`, `passResult`, `exportCardSvg` and `exportDeckSvg` return `ReportedError` (Req 12.14).

**Known limitation.** Cryptographic verification of imported approval records is not implemented. It is deferred and out of scope for this version. An approval record in imported JSON is plain data that anyone can write. Fresh validation checks structure and rules. It cannot show that a person reviewed the values.

## 9. Interpreter checks

The interpreter checks in this order and returns the first failure: fresh deck validation (`INVALID_DECK`), loom configuration, deck approval (`DECK_NOT_APPROVED`), unresolved cells (`UNRESOLVED_CELL`), fabric size (`FABRIC_TOO_LARGE`), colour layer. It never changes the deck.

- Cards run in deck order, one card per pass (assumption A8, unverified).
- A lifted warp thread has the warp colour and a down thread has the weft colour. Colours come only from a separate, user-supplied weft colour layer. Without one the fabric holds the symbols `warp` and `weft`. Jacquard cards do not encode fabric colours.
- The same deck, profile and configuration always give the same output.
- Simulation states are pure values. The library has no timers.

Source: `.kiro/specs/card-domain-and-loom-engine/requirements.md` and `design.md`, including the amendment records and the freeze record for interface 1.2.0.
