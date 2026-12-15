**Initial review: two tool calls in one turn**

The two scenarios were **Bracken** and **Cobalt** (later, **Alder** was added as the normal “both submit” path).

- **Bracken — cancel the first input**
  - User cancels the first parallel input dialog with Escape.
  - The second input dialog must then appear.
  - User types `bracken-b` and presses Enter.
  - Expected: first call resolves `undefined`, second resolves `bracken-b`, both results reach the next model call, and the turn finishes normally.

- **Cobalt — first input times out**
  - The first parallel input has a timeout; the user does nothing on it.
  - The second dialog must appear only after the first times out.
  - User types `cobalt-b` and presses Enter.
  - Expected: first call resolves `undefined`, second resolves `cobalt-b`, both results reach the next model call, and the turn finishes normally.

**What the recorder could see at that stage**

The pass-through instrumentation could see:

- which dialogs were presented, their titles, component identities, and whether they were mounted/active;
- the values returned to each tool’s `await ctx.ui.input(...)` / `ctx.ui.confirm(...)` body;
- the final dialog result records (`toolCallId`, title, value).

It could **not**, from that alone, prove the finalized tool results were delivered to the next model call or that the turn promise had settled. The real TUI was stopped to avoid terminal rendering, so there was no screenshot/render-level evidence either.

To prove each call got the right result and the turn finished, we later correlated:

- each `toolCallId` in `toolResultMessages(harness.faux.contexts[1])`;
- `isError === false` and the expected result text;
- `turnSettled === true` and `turnError === undefined`;
- `harness.faux.callCount === 2`;
- exactly two `tool_execution_end` events;
- `nextModelCallCount === 2`;
- `bothResultsReachedNextModelInput === true`;
- per-call `presentationOrder`, `outcome`, `returnedPayload`, `reachedNextModelInput`, and `settled`.

**Timeout details**

- Limit: **15 seconds** (`15_000` ms).
- Applied only to the **first** input dialog (`ask_a` / “COBALT A” / `call-a`), via `{ timeout: 15_000 }`. It did not apply to the second dialog or to the whole turn.
- The test faked only `setInterval`/`clearInterval`, advanced 14 seconds, asserted the first dialog was still active, then advanced the final 1 second to trigger the timeout.
- Passing meant: first dialog timed out and returned `undefined`; second dialog appeared and accepted `cobalt-b`; outcomes were `["timeout", "submit"]`; returned payloads were `[undefined, "cobalt-b"]`; both finalized tool results reached the next model call; no errors; turn settled; two model calls and two `tool_execution_end` events.

**How evidence collection changed**

It moved from dialog/tool-body observation to end-to-end capture via `buildScenarioCapture` and explicit hard assertions:

- added finalized tool-result correlation against the next model context;
- added turn-settlement, model-call-count, and tool-execution-end counts;
- added presentation order and per-call outcome/payload/settlement fields;
- logged JSON captures with `undefined` rendered as `<undefined>`;
- for Alder, added a single hard `observed` assertion and a diagnostic path that only exposes the current failure rather than accommodating it.

Testing requirements:

- use the real `InteractiveMode`, `createExtensionUIContext()`, and real dialog/custom methods;
- instrument pass-through only: call the real method, then record what it did;
- stop the TUI only to suppress rendering, and stub terminal drawing/control methods;
- fake timers only for the interval-based timeout/drain cases, not for dialog resolution;
- assert the expected behavior directly; no soft assertions or matching broken output.

**Examples versus what actually ran**

The examples you gave were behavioral: normal parallel submission, cancelling or timing out the first dialog, aborting a queued input/confirm, stopping with an active timeout plus queued dialog, custom-vs-input ordering, and overlay/custom teardown. I don’t recall you prescribing the plant names; those were test names used to distinguish the cases.

By the end, all 23 scenarios in [extension-input-parallel-dialogs.test.ts](/workspace/pi-mono/packages/coding-agent/test/extension-input-parallel-dialogs.test.ts) were actually run and passed:

- **Alder**: both parallel inputs submit and both results reach the next model call.
- **Bracken**: cancel first, second proceeds.
- **Cobalt**: first times out at 15s, second proceeds.
- **Dahlia / Ember**: aborting a queued input/confirm resolves immediately and never mounts.
- **Fen**: `stop()` drains the active timeout dialog and queued dialog, leaving no timers or components.
- **Hazel**: custom dialog completes before a queued input.
- **Iris / Jade**: stop closes non-overlay/overlay custom, disposes it, resolves `undefined`.
- **Kestrel / Larch**: late-resolving and throwing custom factories.
- **Marigold**: overlay runs immediately while input is active.
- **Nettle**: stop drains two overlays newest-first plus a queued non-overlay dialog.
- **Olive / Poppy**: overlay handle behavior and late overlay `onHandle`.
- **Quince / Rue**: close continuation cannot mount during stop drain; throwing overlay factory rejects/cleans up.
- **Sorrel / Tansy**: normal overlay close order and focus restoration.
- **Wisteria / Xeranthemum / Yarrow / Violet**: reset and owned sub-overlay cleanup, including hidden/dispose-created overlays.
