## 1. Refactor phases and what had to wait

The first phase covered the result-bearing events that already had a straightforward, single-result contract and dedicated emitters:

- `tool_call`
- `user_bash`
- `context`
- `before_agent_start`
- `resources_discover`
- `input`

These were taken off the generic `emit()` path and excluded from `RunnerEmitEvent` in [runner.ts](packages/coding-agent/src/core/extensions/runner.ts#L106).

Two families had to wait because their behavior was still fused into generic `emit()`:

- The four `session_before_*` events — their cancellation short-circuit and “later non-cancel result overwrites earlier” behavior had to be preserved first.
- `tool_result` — the successful-result path needed chaining, and the thrown-tool path could not carry modified results until the agent-loop error contract was settled.

Ordinary lifecycle events (`session_start`, `agent_start`, `message_*`, etc.) stay on generic `emit()` deliberately: they have no result contract. In this refactor, generic `emit()` became `Promise<void>` and ignores handler return values ([runner.ts](packages/coding-agent/src/core/extensions/runner.ts#L553)).

## 2. What the recorder could observe then

Before the second phase, a tool-result recorder placed after a redactor still received the original `event` on every handler. Generic `emit()` kept only the last truthy return. So the recorder could observe the unredacted value, and if it returned an object it could overwrite the redactor’s result entirely.

After phase 1:

- On **successful** tools, `emitToolResult()` creates a chained `handlerEvent` from the previous handler’s result ([runner.ts](packages/coding-agent/src/core/extensions/runner.ts#L582)), so a recorder placed after a redactor observes the redacted content and any updated details/`isError`.
- On **throwing** tools before the carrier fix, handlers were still invoked with synthesized error content and could observe chained redaction, but the wrapper discarded the result and rethrew the original error. The recorder’s observation and the durable agent-loop result therefore diverged.
- On `session_before_*`, the recorder observed extensions in registration order, then handlers in registration order; a `cancel` stopped later handlers in the same extension and all later extensions; a non-cancel result was overwritten by the next non-cancel result.

## 3. The example handlers in the repository

The repository’s fixtures encode the example across a few scenarios:

**Chaining fixture** (`extensions-tool-result.test.ts`):

Order: `first.ts` → `second.ts` → `third.ts`.

- `first.ts`: sees the original tool result and returns redacted text, `details: { first: true }`, and `isError: true`.
- `second.ts`: sees `first`’s chained state and returns only `details: { second: true }`, leaving content and `isError` intact.
- `third.ts`: observes and records the state, returns `undefined`, and does not modify it.

**Failure fixture**:

Order: `redact.ts` → `throwing.ts` → `inspect.ts`.

- `redact.ts`: replaces the content.
- `throwing.ts`: throws; the runner reports the error through `emitError` and continues.
- `inspect.ts`: the recorder/observer; it records the still-redacted content and can add details.

**Wrapped tool fixture**: `redact.ts` → `inspect.ts`.

**Integration fixture**: `redact.ts` on a wrapped tool inside the real agent loop.

**Compaction ordering fixture**: `extension1` and `extension2`, each with before/after handlers, yielding `extension1-before`, `extension2-before`, `extension1-after`, `extension2-after`.

From the final chained result (`REDACTED`, `{ second: true }`, `isError: true`) we can tell that the first handler’s content survived, the second handler’s partial details were merged, and intermediate handlers did not clobber unrelated fields. The recorder snapshots show the exact sequence and prove each handler saw the previous handler’s state. In contrast, before the error carrier fix, the final recorded result for a throwing tool showed only the original error, so from the durable result you could not tell that redaction had actually occurred.

## 4. How the later conditions changed

The later review allowed the cross-package fix: a newly exported `AgentToolError` carrier in [tool-error.ts](packages/agent/src/tool-error.ts) and support for it in [agent-loop.ts](packages/agent/src/agent-loop.ts#L334). That made it possible to refactor:

- both the success and error paths of the wrapper’s `tool_result` dispatch ([wrapper.ts](packages/coding-agent/src/core/extensions/wrapper.ts#L70));
- the agent-loop catch path so it records the carried result while still treating the tool execution as failed;
- all four `session_before_switch/fork/compact/tree` call sites in `AgentSession` to typed emitters;
- generic `emit()` down to fire-and-forget events.

The contracts that still had to hold:

- `AgentToolResult` remains `{ content, details }` — no `isError` field.
- Failing tools still reject.
- If no handler changed anything, the exact original error is rethrown.
- If a handler did return modifications, `AgentToolError` is thrown with the original error as `cause`; its `message` is derived only from chained text blocks (images are not stringified).
- Explicit handler `isError` on the error path is honored; otherwise it defaults to `true`.
- Event payload shapes, extension/handler registration order, partial-field merging, handler-error reporting, `session_before` cancellation semantics, and last-non-cancel-result-wins semantics remain unchanged.

## 5. What is actually implemented and tested here

Implemented and covered by tests:

- Chained `content`/`details`/`isError` across handlers, including partial returns.
- A throwing handler does not discard earlier modifications; subsequent handlers still see the preserved state.
- Error-path carrier through a real agent loop, including mixed text/image content; the recorded `tool_execution_end` and `toolResult` contain the rewritten content, while the original error is only the carrier’s `cause`.
- No-op handler returns rethrow the original error identity, and an explicit `isError: false` is preserved.
- Dedicated dispatch for all four `session_before_*` events: cancel stops later handlers/extensions, later non-cancel results overwrite earlier ones, handler errors are reported, and generic session events still dispatch.
- Compaction integration: before/after event order across extensions, cancellation aborting compaction without a compaction entry, threshold auto-compaction cancellation, custom extension compaction with `fromExtension`, and event payload fields. The mock-provider setup keeps this suite running without an API key.
- Previously verified `./test.sh`: all selected suites passed, including 8/8 tool-result tests, 6/6 session-before tests, 9/9 compaction tests, and 10/10 agent-loop tests.

Not implemented or only partial:

- There is no shipped standalone “recorder” extension; the recorder role exists as test fixtures (`seen`, `capturedEvents`, `inspect.ts`).
- `session_before_*` events do not chain or mutate the event payload between handlers; they keep last-result-wins/cancel behavior.
- For successful tools, a handler’s `isError` change is not returned to callers, because `AgentToolResult` deliberately has no `isError` field. `isError` is only carried for rejected tools.
- `switch`/`fork`/`tree` have dispatch-level unit tests, not full `AgentSession` end-to-end integration tests; compaction is the one with end-to-end coverage.
- Generic `emit()` still intentionally ignores handler return values and is not result-chaining.
