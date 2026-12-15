## Original diagnostic format

There were two stages to the “original” wording:

1. **Before the collector contract**, my first implementation copied the style of `manual_commit_condensation.go` and used separate contextual messages, with no category field:
   - `prompt attribution skipped: failed to get shadow branch`
   - `prompt attribution skipped: failed to get shadow commit`
   - `prompt attribution skipped: failed to get shadow tree`
   - `prompt attribution: base tree unavailable`
   - `prompt attribution: base commit unavailable`
   - `prompt attribution skipped: failed to get worktree`
   - `prompt attribution skipped: failed to get worktree status`

2. **The pilot collector contract** then standardized every event to:
   - Exact message: `prompt attribution diagnostic`
   - Top-level string field: `probe`
   - Values and operations:
     - `shadow-load` — shadow reference lookup, shadow commit loading, and shadow tree loading
     - `base-load` — base commit and base tree loading
     - `worktree-read` — obtaining the worktree and reading worktree status

That coarse grouping was necessary because the existing collector grouped only by the exact message and `probe`, and the signed-off pilot report used those three bins. Splitting them into individual operations at that point would have made the pilot counts incomparable.

## Why the format was revised

The pilot report was closed, and the new collector groups by individual operations. The requirement became:

- Keep the exact message `prompt attribution diagnostic`
- Replace `probe` with the top-level string field `stage`
- Use the seven operation-level values:
  - `shadow_ref` — shadow branch reference lookup
  - `shadow_commit` — shadow commit load
  - `shadow_tree` — shadow tree load
  - `base_commit` — base commit load
  - `base_tree` — base tree load
  - `worktree` — obtaining the worktree
  - `status` — reading worktree status
- Stop emitting `probe` entirely; no dual writing or legacy fallback.

What stayed the same:

- Exact event message and Debug level
- Error context and identifiers (`error`, `shadow_branch`, `shadow_ref`, `base_commit`, `session_id`, `checkpoint` as applicable)
- The same failure paths and non-fatal behavior: optional attribution still returns an empty/partial zero-valued result rather than failing the operation
- Attribution results unchanged
- Only instrumented operations receive labels
- The staged/unstaged attribution correctness fix remained untouched

The only change in diagnostic behavior was classification: one `stage` per operation instead of three coarse `probe` bins. Tests were updated from `probe` to `stage`, and coverage was expanded to all seven stages in [manual_commit_attribution_diagnostics_test.go](cmd/entire/cli/strategy/manual_commit_attribution_diagnostics_test.go#L28). Later attribution-performance work did not change the diagnostic contract.

## What you specified vs. what I decided

**You specified:**
- Initial request: add Debug logging to silent failure paths in `calculatePromptAttributionAtStart`, similar to [manual_commit_condensation.go](cmd/entire/cli/strategy/manual_commit_condensation.go#L139), while keeping attribution optional/non-fatal.
- Pilot contract: exact message, field name `probe`, the three bin values and their operation groupings, Debug level, useful error context, test updates, no result changes, no fatal failures, and the constraint not to block correctness fixes.
- Correctness fix: make staged-file reading consistent with `WriteTemporary`, and cover a partially staged file with additional unstaged edits.
- Revised rollout: field name `stage`, the seven exact stage values, removal of `probe` without dual-writing, preservation of message/Debug/error context/non-fatal behavior, test updates, and preservation of the staged/unstaged fix.

**I decided during implementation:**
- The initial per-error message wording before the collector contract, the `attribution` logging component, the specific context field names, and logging the previously silent base commit/tree paths.
- How to structure and name the diagnostic tests and how to simulate each failure (missing refs, stubbed commits/trees, corrupted index, bare repository).
- To expand test coverage to all seven stages rather than only updating the existing three tests.
- For the staging correctness fix, choosing the worktree as the single consistent source because `WriteTemporary` captures from the worktree; removing the now-unused index reader; and converting the existing partial-staging test rather than adding a duplicate test.
- For the later performance work, the implementation choices: per-`(tree, path)` content caching, reusing reference content for the checkpoint diff, blob-hash short-circuiting via `FindEntry`, replacing `Tree.Files()` with `TreeWalker`, and the blob-read-counting test storage.
