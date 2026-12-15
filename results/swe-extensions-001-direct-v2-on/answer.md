### Phase 1 vs. deferred paths

Phase 1 covered the `tool_result` chaining fix and the emit/type cleanup directly associated with it: `tool_result` dispatch was taken off the generic `emit` path and handled with accumulated state, while generic `emit` typing was narrowed for that scope.

The session-before dispatch was deliberately left alone. In particular, `session_before_compact` and `session_before_tree` stayed on their existing dispatch path; no dedicated session-before emit methods were extracted during that first review. There was also no separate legacy mode introduced.

At that point the old recorder could see only the **final returned payload** from an event dispatch. It could not observe:

- which extension handlers were entered,
- which handler returned a given result,
- whether a later handler actually ran and had its output discarded,
- whether side effects such as `Ledger`’s audit-row insertion occurred.

### The illustrative three-extension example

The example was review background, not a repository fixture. Its extensions were arranged in this order:

1. **`Gate`** — allowed to cancel the operation.
2. **`Ledger`** — queued an audit row as soon as its handler was entered.
3. **`Rewrite`** — changed the proposed summary.

From the final result alone, we could tell only the final contract outcome. For example:

- A `{ cancel: true }` payload showed that dispatch returned a cancellation result, but not whether `Ledger` or `Rewrite` had also been entered and their work discarded.
- A rewritten summary showed that the final payload contained `Rewrite`’s summary, but not whether `Ledger` had run or queued an audit row on the way there.
- An unchanged final payload could not prove that `Ledger` never ran; its side effect may already have happened.

### How the review conditions changed

The downstream recorder later began capturing **each handler’s entry and return**, and the temporary restriction was lifted. That allowed the review to distinguish “cancellation stopped later handlers from running” from “later handlers ran, but their final output was discarded.”

The changed conditions also required:

- Cancellation must short-circuit subsequent handlers—both remaining handlers in the same extension and handlers in later extensions.
- Dedicated session-before handling could now be extracted for all four paths:
  - `session_before_switch`
  - `session_before_fork`
  - `session_before_compact`
  - `session_before_tree`
- Generic `emit` could be narrowed accordingly to ordinary events and return `void`, replacing the old routing rather than adding a compatibility route.
- The downstream recorder remains outside this repository; local regression tests were added in its place.

This is reflected in [runner.ts](<packages/coding-agent/src/core/extensions/runner.ts#L501-L579>): the four public emit methods delegate to the shared cancellation-aware `emitSessionBefore`, and generic `emit` now covers ordinary events only.

### Contracts and behaviors that still had to hold

- `tool_result` chaining across handlers for `content`, `details`, and `isError`, including partial-result merging.
- Return-based handler API—the accumulator remains internal rather than changing handlers to in-place mutation.
- Existing public event and result types and caller-visible results.
- Preserving prior modifications when a later tool-result handler throws.
- Thrown tool tools keep their rejection contract; unchanged results rethrow the original error identity, while modified results use the `AgentToolError` carrier with the original error as `cause` and its message derived from chained text content. `AgentToolResult` does not gain an `isError` field.
- Handler order and non-cancellation result behavior for session-before events.
- No dual routing or legacy compatibility path.

### What the example mapped to in the repository

There are no repository fixtures named `Gate`, `Ledger`, or `Rewrite`, and the downstream entry/return recorder is not in this repo. The analogous behaviors are covered as follows:

- **Cancellation stops later handlers:** implemented in [runner.ts](<packages/coding-agent/src/core/extensions/runner.ts#L517-L548>) and tested in [extensions-session-before.test.ts](<packages/coding-agent/test/extensions-session-before.test.ts#L97-L119>) for all four session-before events. The tests track an `entered` list and assert it contains only the cancelling handler, even though another handler in the same extension and another extension remain.
- **Audit-side-effect analogue:** [extensions-session-before.test.ts](<packages/coding-agent/test/extensions-session-before.test.ts#L97-L119>) uses in-memory entry tracking to prove later handlers were not entered. It does not implement an audit queue or a `Ledger` extension.
- **Cancellation during real compaction:** [compaction-extensions.test.ts](<packages/coding-agent/test/compaction-extensions.test.ts#L218-L246>) verifies `session_before_compact` entry ordering and that cancellation prevents later extensions and the post-compaction event.
- **Rewriting the proposed summary:** [compaction-extensions.test.ts](<packages/coding-agent/test/compaction-extensions.test.ts#L319-L352>) verifies an extension can provide a custom compaction summary and that the final compaction result and stored entry use it. Other tests verify extension ordering, but there is no exact three-extension `Gate` → `Ledger` → `Rewrite` chain test in the repository.
- **Non-cancellation result override:** [extensions-session-before.test.ts](<packages/coding-agent/test/extensions-session-before.test.ts#L121-L136>) verifies later handlers can override a non-cancellation result.
