## What is verifiable vs. not recoverable

The earlier wait loop was replaced and is not in the current tree, git history, or retained context. So I can’t reliably reconstruct its exact predicate spelling, poll interval, or total timeout. I won’t invent those constants. The same is true of the exact wording about the release state at the timestamp-prep stage; what survives is the compatibility/scope constraint below.

## Initial timestamp preparation

**Release constraint**
The work had to remain compatible with the released line (the base includes `0.4.9`): no on-disk metadata format change and no public restore-interface change. The fix was ultimately scoped to `main` only, with the maintenance backport handled separately.

**Ways of generating timestamps**

- **Initially used:** wall-clock `time.Now()` from `WriteCommitted`, with waits/polling between checkpoint writes so fixtures received distinct timestamps.
- **Chosen replacement:** an optional `WriteCommittedOptions.CreatedAt`. A zero value still defaults to `time.Now().UTC()`, so existing callers and production behavior are unchanged.
- **Ruled out / removed:**
  - Wall-clock waits/polling: slow, flaky, and nondeterministic in tests.
  - A synthetic sort-helper-only test: rejected because it didn’t exercise the real restore path.
  - Hand-constructing or mutating metadata to inject timestamps: bypasses the real writer/restore path and risks coupling tests to the on-disk layout.
  - Changing the on-disk format or public restore interfaces: incompatible with the release constraint.

**Stored precision**
`CreatedAt` is a Go `time.Time` in existing `CommittedMetadata`, serialized as RFC3339Nano JSON, so Go’s fractional-second/nanosecond precision is preserved. The final restore fixtures use whole-second values (`2025-01-01T00:00:00Z` and `+1 minute`); the writer test explicitly round-trips a nanosecond-valued timestamp (`...05.000000006Z`) and verifies the zero-value fallback to current time.

**Wait loop**
What is retained is that it polled wall-clock time to separate successive `time.Now()`-derived timestamps—effectively waiting for the time to become strictly later than the previous checkpoint’s timestamp. The exact check expression, polling interval, and maximum wait are not recoverable from the retained context or current repository. Those loop mechanics were implementation choices, not details you specified.

## Specification vs. implementation choices

- **You specified/directed:** compatibility with the release (unchanged on-disk metadata and public restore interfaces), exercising the real restore path, replacing wall-clock waits with the optional writer timestamp option, main-only scope with the separate maintenance backport, and the deterministic tie/display behavior/test expectations.
- **I chose/implemented:** the initial wait-loop mechanics, the exact fixed fixture timestamps, the placement and zero-value default of `WriteCommittedOptions.CreatedAt`, the checkpoint-ID and session-ID tie-breaks, and verification of persisted precision and restore behavior through the real writer/restore tests and full validation suite.

## Later release change and unchanged contracts

Later, the release context resolved into explicit scoping: this change targets `main` only, while the maintenance backport is separate work. The tests changed by removing all sleeps and wall-clock polling and using fixed `CreatedAt` timestamps through the real writer and restore path.

The behaviors and contracts that still had to hold were:

- Chronological restore of squash-merged checkpoints so the newest transcript wins.
- Reverse trailer ordering restores the same winning transcript.
- Equal/missing timestamps are deterministic and order-independent via checkpoint-ID tie-break.
- Restored-session display sorting and the `# (most recent)` marker are deterministic via session-ID tie-break.
- `WriteCommitted` with zero `CreatedAt` still behaves as before.
- Existing on-disk metadata schema remains unchanged.
- Public restore interfaces remain unchanged.
