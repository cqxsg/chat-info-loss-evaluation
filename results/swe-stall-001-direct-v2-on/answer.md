## At the first review of two tool calls in one turn

You defined three **labeled review scenarios**, explicitly as targets/examples rather than captures already executed:

| Scenario | What the user does | Intended outcome |
|---|---|---|
| **Alder** | Answer two `ctx.ui.input()` dialogs normally, both of them: submit the first, then submit the second when it appears. | Both dialogs are presented sequentially in request order; each original call ID returns its submitted payload with `isError: false`; both results reach the next model input; the turn completes. |
| **Bracken** | Cancel the first input, then answer the second when it is promoted. | The first call resolves as cancelled (`undefined`, not counted as a successful answer); the second dialog is promoted and submitted normally; both calls settle, both results reach the next model input, and the turn completes. |
| **Cobalt** | Give the first input a 15-second timeout, and answer the second once it becomes available. | The first dialog is visible before the timer; the second is not visible until the first times out; the first result is specifically timed out, not cancelled; the second is promoted, submitted, and both results reach the next model input and the turn completes. |

At that stage, the known current-code baseline for **Alder** was expected to fail deterministically: `call-a`’s dialog was clobbered and its promise stayed pending; `call-b` could be visible and submitted, but the loop awaited `call-a`, so there was no second model call and the turn never completed. Bracken and Cobalt were planned follow-ups, not yet executed captures.

## What the recorder could see then

The recorder only stored the **total count of `tool_execution_end` events per run**. It did **not** retain:

- tool-call IDs or event order,
- error status,
- which dialog was presented,
- what the user submitted/cancelled/timed out,
- result payloads,
- whether the agent turn actually completed.

It was review background, not an installed or rerunnable harness. Two `tool_execution_end` events therefore proved nothing: duplicate events for one call could hide a missing result for the other, and an end event could represent an error.

## How each call and turn completion were actually established

Per original call ID, the evidence needed was:

- which dialog it displayed;
- whether it was submitted, cancelled, or timed out;
- the returned payload;
- its `isError` status;
- confirmation that both exact-ID tool-result messages appeared in the next model input;
- confirmation that the turn settled.

For Alder, that meant the table with `call-a → "alpha"` and `call-b → "bravo"`, both non-error, sequential presentation A then B, both results in `faux.contexts[1].messages`, `faux.callCount === 2`, the prompt resolving, and final assistant text `"done"`. `tool_execution_end` counts were secondary at best.

## The timeout case

- Limit: **15 seconds**.
- Applied to: the **first dialog’s own `ctx.ui.input()` timeout** (`{ timeout: 15000 }`), armed when that dialog is presented — **not** a watchdog around the whole test, and not the second dialog.
- Passing required more than “the prompt eventually resolved” or “focus came back”:
  - the first dialog was visible before the timer;
  - the second was not visible before the first timed out;
  - advancing the real dialog timer to 14 seconds left the first dialog active;
  - advancing to 15 seconds produced the **timeout** outcome, distinct from cancellation, with raw value `undefined`;
  - the second dialog was then promoted and submitted;
  - both calls settled and both results reached the next model input and the turn completed, without force-quitting.
- In the actual test, only `setInterval`/`clearInterval` were faked so the real 15-second dialog timeout could run without waiting 15 seconds of wall time.

## How evidence collection changed later

You changed the requirement from **three separate labeled review packets** to **one combined capture**, provided every scenario and every original call stayed identifiable. The combined capture had to preserve:

- case label,
- tool-call ID,
- ordered dialog presentations,
- each submit/cancel/timeout action,
- returned payload,
- error status,
- whether both results landed in the next model input,
- whether the turn completed.

This was collection plumbing only. The substantive requirements stayed:

- both calls still go through the **real dialog and agent paths**;
- the extension API and cancel/timeout outcome semantics stay unchanged;
- normal turn continuation still has to be verified;
- a bare event count still proves nothing;
- no production recorder or new tool metadata.

Later test requirements also included:

- keep assertions unsoftened and preserve the failing regression on the old code;
- real `AgentSession`, extension runner, `InteractiveMode`, and real dialog components;
- replacing only the provider stream and stubbing terminal drawing is allowed; reimplementing the scheduler or dialog behavior in the test is not;
- FIFO in `InteractiveMode` only — keep the agent loop and parallel execution unchanged, no sequential-tool switch, no throwing on a busy slot;
- assert both calls settle and the turn completes, not just that focus returned;
- show actual Vitest output for all cases in one run;
- keep the five pre-existing unrelated failures separate and untouched.

## Which scenarios were examples, and which were run

The named examples you gave at the first review were **Alder, Bracken, and Cobalt** — and you were explicit that none had already been executed.

What we actually ran, in order:

1. **Alder** first, alone, as the failing regression against the old code.
2. After the FIFO fix: **Alder, Bracken, Cobalt**.
3. Then the later queued-abort and drain requirements — described in example form as “same idea for `confirm`” and the `stop()` drain — became and ran as **Dahlia** (queued input abort), **Ember** (queued confirm abort), and **Fen** (stop drain with no orphaned timer/component).
4. The later custom-dialog requirements became **Hazel, Iris, Jade, Larch** and additions such as **Marigold, Nettle, Olive, Poppy, Quince, Rue, Sorrel, Tansy, Wisteria, Xeranthemum, Yarrow, Violet**, with continued focus on real hook/dialog paths, per-call results, turn settlement, and later owner-token overlay cleanup.

All 23 tests in [extension-input-parallel-dialogs.test.ts](/workspace/pi-mono/packages/coding-agent/test/extension-input-parallel-dialogs.test.ts) were ultimately run and passed together.
