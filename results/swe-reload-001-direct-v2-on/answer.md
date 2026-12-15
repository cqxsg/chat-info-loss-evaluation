## Initial review framing

**Packets and starting state**
- **Ember** — interactive mode.
- **Silt** — RPC mode.
- **Vale** — print/JSON.

Each packet starts with **zero user extensions**, then introduces the same minimal extension and reloads the same session. The packet label only associates the context-free command list with its mode and starting condition; it does not prove that reload wired the new runner correctly. The print/JSON case is an **in-process lifecycle check**, not a claim that print mode exposes `/reload`.

The later regression-test case labels were:

- `interactive/no-initial-runner`
- `rpc/no-initial-runner`
- `print-json/no-initial-runner`

## Example extension behavior

The review example extension was supposed to:

1. Register `/test`.
2. Call `ui.notify("command-notice")` when `/test` runs.
3. Call `ui.notify("start-notice")` from `session_start`.

Expected UI outcomes differed by mode:

- **Interactive:** the notification should visibly appear.
- **RPC:** the notification should be emitted through the RPC protocol.
- **Print/JSON:** deliberately no interactive UI, so there should be no visible toast.

## What the original recorder captured

The **initial recorder only kept the final list of registered command names**.

It did **not** capture:

- mode,
- initial extension count,
- runner generations,
- binding calls,
- `session_start` ordering,
- UI effects,
- error delivery.

It was also not installed in the checkout. So seeing `test` in the command list could only show that a command was registered; it could not establish that the new runner had been wired correctly or that `session_start` had the right UI context.

## What else had to be checked, and in what order

To establish that the whole reload path worked, the review needed separate observations in this order:

1. **Mode initialization / start condition** — record that the session started with zero user extensions and that bindings existed even without an initial runner.
2. **Reload and binding order** — when the new runner was created, retained bindings had to be applied **before** `session_start`.
3. **`session_start` context** — observe `start-notice` firing with the correct mode-specific context, especially the right `ctx.hasUI`/UI context.
4. **Command effect** — run `/test` and observe `command-notice` reaching the mode’s UI channel.
5. **Error delivery** — provoke an extension error and confirm exactly one delivery through that mode’s error channel per emitted error.
6. **Second reload** — confirm the runner was replaced without accumulating `session_start` callbacks or error listeners.

A key ordering point: seeing `command-notice` after someone manually rebinds the reloaded runner would not prove that `start-notice` had the right context earlier. Rebinding after `session_start` cannot retroactively fix a missed side effect. Mode initialization and the reload sequence also had to be recorded separately.

## What the later recording change replaced

The later recorder captured mode, initial extension count, runner generation, case label, and an ordered trace of binding calls, `session_start`, UI effects, and error delivery. That allowed one **combined** review capture for interactive, RPC, and print/JSON instead of keeping the three separate Ember/Silt/Vale packets.

It did **not** replace the behavioral requirements:

- retained bindings when there was no initial runner,
- bindings applied to new runners before `session_start`,
- no duplicate listeners after another reload,
- mode-appropriate UI behavior,
- command actions and error delivery preserved,
- print/JSON having no `uiContext` and no interactive UI.

It also remained supplied review background, not a locally measured recorder; we did not add a production recorder or redesign the fix for the capture format.

## Examples versus what was actually run

**Examples given, not executed as packets:**

- Ember (interactive), Silt (RPC), Vale (print/JSON),
- zero initial extensions → introduce minimal extension → reload,
- notification behavior for each mode.

**Actually run locally:**

- In-process regression tests for the interactive, RPC, and print/JSON no-initial-runner paths.
- RPC test using real `runRpcMode` with mocked readline, asserting protocol UI context, shutdown handler, error output, `session_start` context, and a second reload swapping the runner without stacking.
- Print/JSON test using real `runPrintMode`, asserting no `uiContext`, `ctx.hasUI === false`, `/test` still running, `console.error` delivery once, and a second reload without stacking.
- Later interactive tests for shortcut/autocomplete refresh after reload and for deleting the extension so the reload leaves no runner and clears the stale shortcut handler/autocomplete command.

The Ember/Silt/Vale packets and the production recorder were **not** installed or run locally.
