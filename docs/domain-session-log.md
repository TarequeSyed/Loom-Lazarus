# Session log and deterministic replay

**Status:** recording, replay, the digest and the session serializer are implemented (task 14, interface 1.2.0) and tested by Properties 18, 19, 20, 23 and 28 and `src/domain/__tests__/session.test.ts`.

**Limits:** the digest caches the canonical text of each Deck object and assumes Decks are never mutated (the types are readonly; the validator and profile caches make the same assumption). A Deck changed in place through a cast keeps its old digest; replay then reports `SESSION_DIGEST_MISMATCH`. An approved record already present in a valid initial deck is accepted, as for imported Deck JSON (Req 7.18): it is not evidence of review in this session.

The initial deck carries no digest. Replay validates it, and a change to it normally shows up as a digest mismatch at the first action that depends on it. A change that no action depends on (for example on a card the first action removes), or any change in a log with no actions, is not detected.

Interface version 1.2.0. A session log records the actions that took a deck from its initial state to its current state. Replaying the log with the same pure functions gives the same states.

## Schema

A log is canonical JSON with a stable key order and no timestamps. The text ends with exactly one `\n`.

| Field | Meaning |
|-------|---------|
| `format` | The marker `"loom-lazarus-session"`. |
| `schemaVersion` | `1`. |
| `digestAlgorithm` | `"fnv1a-64-v1"`. |
| `initialDeck` | The deck at the start, with its machine profile. The deck and each card carry their own `schemaVersion`. Its keys are `schemaVersion`, `profile`, `cards`, `approvals`, `lastEntrySequence`, `confidenceCalibration`. |
| `initialLoomConfiguration` | Optional. The default for `sim-create`. |
| `actionCount` | Must equal the number of actions. |
| `actions` | The ordered action list. |

Each action has `sequence` (integers contiguous from 1), `actionId` (unique in the log), `kind`, `payload` and `stateDigest` (the digest of the state after the action). An action has no timestamp.

## The 16 action kinds

| Kind | Payload | Applies |
|------|---------|---------|
| `user-edit` | `cardId`, `readIndex`, `value`, `editNote` | `userEdit` |
| `undo-edit` | `cardId`, `readIndex` | `undoEdit` (user edits only) |
| `set-inferred` | `cardId`, `readIndex`, `provenance`, optional `value`, `confidence`, `evidence` | `setInferred` |
| `withdraw-inference` | `cardId`, `readIndex` | `withdrawInference`, using the action's `actionId` |
| `request-approval` | optional `policy` (`ambiguousAs: "down"`, `note`) | `requestApproval` |
| `revoke-approval` | none (empty object) | `revokeApproval` |
| `reorder-cards` | `order` (list of card ids) | `reorderCards` |
| `insert-card` | `card`, `at` | `insertCard` |
| `remove-card` | `cardId` | `removeCard` |
| `duplicate-card` | `cardId`, `newCardId` | `duplicateCard` |
| `sim-create` | optional `loomConfiguration` (defaults to the log's initial configuration) | `create`, which snapshots the current deck |
| `sim-step` | none | `step` |
| `sim-pause` | none | `pause` |
| `sim-resume` | none | `resume` |
| `sim-seek` | `passIndex` | `seek` |
| `sim-reset` | none | `reset` |

- One dispatcher, `applySessionAction`, serves both `appendAction` and replay.
- A simulation action before `sim-create` fails.
- The withdrawal entry and any approval record with cause `withdrawal` are part of the state and of its digest.

## Failure order of replay

`replaySessionJson` returns the first failure in this order. `replaySession` starts at `INVALID_FORMAT`.

1. `INPUT_TOO_LARGE`: text over 32 MiB, checked before parsing.
2. `INVALID_JSON`: not valid JSON, including truncated text.
3. `INVALID_FORMAT`: unknown `format` or `digestAlgorithm`.
4. `UNSUPPORTED_SCHEMA_VERSION`.
5. `UNKNOWN_FIELD`, with the path.
6. `SESSION_TOO_LARGE`: more than 100,000 actions.
7. `SESSION_TRUNCATED`: `actionCount` differs from the number of actions.
8. `SESSION_SEQUENCE_INVALID`: sequences not contiguous from 1, or a duplicate `actionId`.
9. `INVALID_DECK`: the initial deck fails validation.
10. Then, for each action in order: `SESSION_ACTION_INVALID` (unknown kind or bad payload), `SESSION_ACTION_FAILED` (the action returned an error; the error holds the path and the underlying code), `SESSION_DIGEST_MISMATCH` (the computed digest differs from the recorded one).

For `withdraw-inference` the underlying code is one of `UNKNOWN_CARD`, `READ_INDEX_OUT_OF_RANGE`, `DUPLICATE_ACTION_ID`, `INVALID_EDIT` or `NOTHING_TO_WITHDRAW`.

Replay returns the initial state followed by one state per action. It never returns a partial sequence, never skips, repairs or reorders an action, and leaves the input log unmodified. Replay does not change any restoration confidence, including `null`, except as the recorded actions do.

## State digest: `fnv1a-64-v1`

- The digest is a 64-bit FNV-1a hash over the UTF-8 bytes of the canonical JSON of `{ deck, simulation? }`. It is written as 16 lowercase hex characters. The shared canonical writer always ends its text with one `\n`, so the hashed bytes include it.
- In the digested form, the simulation's deck snapshot is replaced by its own `deckDigest`. The stored simulation state keeps the full deck.
- A `null` confidence and a `0` confidence give different digests.
- **The digest is a deterministic, non-cryptographic checksum.** It detects accidental corruption and replay divergence. It is never tamper-proof. Anyone who edits a log can recompute the digests. It does not show that a person reviewed a deck, and it does not authenticate who wrote the log.
- A session log, like a deck file, can contain an approval record. An imported approval is not evidence of review. See `docs/domain-loom.md`, section 8.

Source: `.kiro/specs/card-domain-and-loom-engine/requirements.md`, Requirement 15.
