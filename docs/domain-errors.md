# Domain error codes

This file lists every error code of the card domain library (`ERROR_CODES` in `src/domain/result.ts`). Interface version 1.2.0.

- A code is never renamed or reused. Its meaning stays the same across minor interface versions (Req 16.2).
- The Message column is the fixed text from `ERROR_MESSAGES`. A returned message may add a detail (a name or a number) after this text.
- A function that fails returns an error and leaves its inputs unchanged. It returns no partial result (Req 16.3).
- `src/domain/__tests__/docsSync.test.ts` fails when this table and the registry differ in codes or in messages (Req 16.4). Keep the table format: one row per code, three columns, the code in backticks.

## Codes

| Code | Message | Meaning |
|------|---------|---------|
| `UNSUPPORTED_SCHEMA_VERSION` | Unsupported schema version. | A deck or session log has a `schemaVersion` this library cannot read. |
| `INVALID_FORMAT` | The value does not match the expected format. | A format marker, digest algorithm, shape or profile identifier is wrong. Also returned when SVG export options name a different profile than the deck. |
| `INVALID_PROFILE` | The machine profile is invalid. | A machine profile fails validation and no more specific code applies. |
| `PROFILE_COUNT_MISMATCH` | The profile position counts are inconsistent. | The profile's `readableCount` does not equal rows times columns minus the reserved positions. |
| `POSITION_OUT_OF_RANGE` | The grid position is outside the card grid. | A grid row or column, a warp index or a thread offset is outside its valid range. |
| `RESERVED_POSITION` | The grid position is reserved and holds no instruction. | A reserved position was given where a readable position is required. |
| `READ_INDEX_OUT_OF_RANGE` | The read index is outside the readable positions. | A read index is not an integer in 0 to `readableCount - 1`. |
| `PHYSICAL_DIMENSIONS_UNAVAILABLE` | Physical dimensions are not available in the profile. | A physical-location conversion or an `mm` SVG export was requested, but the profile declares no physical dimensions. The library does not estimate them. |
| `OBSERVED_WITHOUT_OBSERVATION` | A cell cannot be observed without a raw observation. | A cell has provenance `observed` but no raw observation value. |
| `PROBABILITY_OUT_OF_RANGE` | A probability or confidence must be a number in [0, 1]. | A hole likelihood or restoration confidence is outside 0 to 1 or not finite. `null` is allowed for restoration confidence in a stored cell, but an inference with `null` confidence is rejected with this code. |
| `INVALID_PROVENANCE` | The provenance is not valid for this cell. | The provenance is not one of the five defined values, or it does not fit the call (for example an inferred provenance without a value, `ambiguous` with a value, or a seed with an inferred or `user-edited` provenance). |
| `INFERENCE_CANNOT_BE_OBSERVED` | An inference cannot have observed provenance. | `setInferred` was called with provenance `observed`. |
| `EDIT_NOTE_REQUIRED` | A non-empty edit note is required. | An edit note, or the note of the ambiguous-as-down approval policy, is empty or only whitespace. |
| `EVIDENCE_REQUIRED` | Non-empty evidence text is required. | An inferred cell has no evidence text, or the text is only whitespace. |
| `EVIDENCE_TOO_LONG` | The evidence text is too long. | Evidence text, an edit note or a policy note is longer than 1,000 characters. |
| `DUPLICATE_ACTION_ID` | The action id has already been used. | The action id (or an id derived from it for the approval policy) already exists in the deck's history or in the session log. |
| `NOTHING_TO_UNDO` | There is no user edit to undo. | The latest entry of the cell's history is not a user edit that is still un-reversed. Inferences are not undone with undo. |
| `INVALID_EDIT` | The edit is not valid. | The edit conflicts with the cell's state. For example, an inference or a withdrawal targets a cell whose latest live entry is an un-reversed user edit. |
| `INVALID_EDIT_HISTORY` | The edit history is not valid. | A cell's history breaks a rule: an undo or withdrawal references a wrong entry, a sequence number is inconsistent, or restored fields differ from the recorded previous fields. Also returned by `insertCard`, `duplicateCard` and `removeCard` when the card has history. |
| `UNKNOWN_CARD` | No card with that identifier exists in the deck. | A `cardId` is not in the deck. |
| `UNRESOLVED_CELLS` | The deck has unresolved cells. | Approval was requested, without the ambiguous-as-down policy, for a deck that has ambiguous cells with no effective value. The error lists up to 100 card and read-index pairs plus a total. |
| `UNRESOLVED_CELL` | The cell is unresolved. | An approved deck has a cell without an effective value (validation), or the loom met such a cell. |
| `MISSING_REQUIRED_FIELD` | A required field is missing. | A required field is absent, for example a cell without `restorationConfidence`. The field is never defaulted to `null` or `0`. |
| `INVALID_DECK` | The deck is invalid. | Fresh validation of a deck failed. The error carries a violation report (up to 100 violations plus a total). Returned by `validateDeck`, `createDeck`, `insertCard`, `requestApproval`, `createSession`, `exportDeckJson`, `deriveDamagedDeck`, `compareCells`, `create`, `runToEnd`, `passResult`, `exportCardSvg`, `exportDeckSvg` and session replay. The loom and SVG functions check this before any other condition, so an approval record in a stored or imported deck never authorizes execution or export without validation. |
| `DECK_SIZE_OUT_OF_RANGE` | The number of cards in the deck is out of range. | A deck has fewer than 1 or more than 10,000 cards. |
| `DUPLICATE_CARD_ID` | A card identifier is used more than once. | Two cards in a deck share a `cardId`. |
| `CELL_COUNT_MISMATCH` | The number of cells does not match the readable position count. | A card has a number of cells different from the profile's `readableCount`. |
| `INVALID_REORDER` | The reorder request is not a permutation of the deck cards. | A reorder names an absent card or lists a card twice. |
| `INPUT_TOO_LARGE` | The input exceeds the size limit. | Deck JSON is larger than 8 MiB, or a session log is larger than 32 MiB. Checked before parsing. |
| `INVALID_JSON` | The text is not valid JSON. | The text is not syntactically valid JSON, including truncated text. |
| `UNKNOWN_FIELD` | The input contains an unknown field. | Imported JSON has a field the schema does not define. The error names the path. |
| `INVALID_THREADS_PER_HOOK` | Threads per hook must be a positive integer within the limit. | Threads per hook is not an integer in 1 to 64. |
| `MIRROR_NOT_CONFIGURED` | Mirror handling is not configured. | The loom configuration has no mirror orientation. There is no default. |
| `UNSUPPORTED_MIRROR` | The mirror option is not supported by the profile. | The mirror orientation is not among the profile's `mirrorOptions`. |
| `HOOK_MAPPING_NOT_CONFIGURED` | Hook mapping is not configured. | The loom configuration has no hook mapping. There is no default. |
| `UNSUPPORTED_HOOK_MAPPING` | The hook mapping is not supported by the profile. | The hook mapping kind is unknown or not among the profile's `hookMappings`. |
| `HOOK_MAPPING_INVALID` | The hook mapping is invalid. | A hook mapping inside a machine profile has an unknown kind or bad parameters. Reserved for bad profile data. |
| `DECK_NOT_APPROVED` | The deck is not approved. | The loom was asked to run a deck whose current approval state is `unapproved`. Fresh validation runs first. |
| `FABRIC_TOO_LARGE` | The fabric would exceed the size limit. | Warp threads times passes is more than 4,000,000 cells. The error states the warp count, the pass count and the cap. |
| `COLOUR_LAYER_OUT_OF_RANGE` | The colour layer references a position outside the fabric. | A weft colour layer names a pass or warp index outside the fabric. |
| `INVALID_COLOUR_LAYER` | The colour layer is invalid. | A weft colour layer has a bad structure, or lacks a colour for a thread or pass that has no default. |
| `ALREADY_COMPLETE` | The simulation is already complete. | `step` was called on a simulation whose status is `complete`. |
| `PAUSED` | The simulation is paused. | `step` was called on a simulation whose status is `paused`. |
| `SEEK_OUT_OF_RANGE` | The seek target is outside the pass range. | The target of `seek` is not an integer in 0 to `passCount`, the pass index of `passResult` is not an integer in 0 to `passCount - 1`, or the pass index given to `fabricCoordinate` is not a non-negative integer. |
| `BITMAP_WIDTH_UNSUPPORTED` | The bitmap width is not supported. | The bitmap width differs from `readableCount`, or the profile's `readableCount` is above 2,048. The converter does not crop, pad or scale. |
| `BITMAP_HEIGHT_UNSUPPORTED` | The bitmap height is not supported. | The bitmap has no rows or more than 10,000 rows. |
| `BITMAP_NOT_BINARY` | The bitmap contains values other than 0 and 1. | A bitmap value is not 0 or 1, or the rows have unequal lengths. The error names the first row and column. |
| `INVALID_EXPORT_OPTIONS` | The export options are invalid. | SVG scale is not a positive finite number, or the unit is not `px` or `mm`. |
| `SESSION_DIGEST_MISMATCH` | The replayed state does not match the recorded digest. | After an action, the computed state digest differs from the recorded one. The error names the first such action. No partial result is returned. |
| `SESSION_TRUNCATED` | The session log is truncated. | `actionCount` differs from the number of actions present. |
| `SESSION_SEQUENCE_INVALID` | The session log sequence numbers are invalid. | Action sequence numbers are not contiguous from 1, or an `actionId` is duplicated. |
| `SESSION_TOO_LARGE` | The session log exceeds the size limit. | The log has more than 100,000 actions. |
| `SESSION_ACTION_INVALID` | A session action is invalid. | An action has an unknown `kind` or a payload that fails validation. |
| `SESSION_ACTION_FAILED` | A session action failed during replay. | Applying an action returned an error. The error carries the path of the action and the underlying code. The action is not skipped, repaired or reordered. |
| `NOTHING_TO_WITHDRAW` | There is nothing to withdraw: the cell has no live entry, or its latest live entry is not an inference. | `withdrawInference` found no live entry on the cell, or the cell's latest live entry is not an `inference` entry. |
| `DECK_SHAPE_MISMATCH` | The decks have different profile identifiers or different card identifier lists. | `compareCells` was given two decks that do not share a profile identifier and the same list of card identifiers. |
| `CARD_INDEX_OUT_OF_RANGE` | The card index or insert position is outside the deck. | `decodeCard` got a card index outside the deck, or `insertCard` got a position that is not an integer in 0 to the card count. |
| `INVALID_APPROVAL_HISTORY` | The approval history is empty or its sequence numbers are not contiguous from 1. | Validation found an empty approval record list, or approval sequence numbers that do not run 1, 2, 3 and so on. |
| `OBSERVED_CELL_PROTECTED` | An observed cell cannot be changed by an inference; only an explicit user edit may override an observation. | `setInferred` targeted a cell whose current effective provenance is `observed`. This also holds when a user edit of the cell was undone. |
| `DECK_APPROVED` | The deck is approved; revoke approval before changing an inferred value. | `setInferred` was called on a deck whose current approval state is `approved` (added in interface 1.2.0). The caller revokes approval first. |

## Check order notes

- `setInferred` checks `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE`, `DUPLICATE_ACTION_ID`, then `DECK_APPROVED`, then its input checks, then `OBSERVED_CELL_PROTECTED`, then `INVALID_EDIT`.
- `withdrawInference` checks `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE`, `DUPLICATE_ACTION_ID`, `INVALID_EDIT`, then `NOTHING_TO_WITHDRAW`.
- `create`, `runToEnd` and `passResult` run fresh validation first (`INVALID_DECK`), then the configuration checks, `DECK_NOT_APPROVED`, `UNRESOLVED_CELL`, `FABRIC_TOO_LARGE` and the colour layer checks.
- `exportCardSvg` and `exportDeckSvg` run fresh validation first (`INVALID_DECK`), then `INVALID_EXPORT_OPTIONS`, `INVALID_FORMAT`, `PHYSICAL_DIMENSIONS_UNAVAILABLE`, and for a single card `UNKNOWN_CARD`.
- The per-function code lists are in the TSDoc of each exported function. If this note and the TSDoc differ, the TSDoc and the spec (`design.md`, "Error codes per function") decide.

Source: `.kiro/specs/card-domain-and-loom-engine/requirements.md`, Requirement 16. Card-format background: Rodas Lorente et al. (2025), https://doi.org/10.1007/s11042-025-20917-9.
