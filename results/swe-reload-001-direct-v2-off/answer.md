From the review context you supplied—not from a local recorder run—the picture was:

### Original cases

| Case label | Mode | Starting state |
|---|---|---|
| `interactive/no-initial-runner` | Interactive TUI | Zero extensions at startup; `AgentSession` had no `ExtensionRunner`; interactive bindings installed before any extension existed |
| `rpc/no-initial-runner` | RPC | Zero extensions/no runner; RPC protocol UI, shutdown, and error bindings installed first |
| `print-json/no-initial-runner` | Print/JSON | Zero extensions/no runner; print command/error bindings installed, deliberately without a UI context |

### Expected example-extension behavior

The extension registered a `session_start` hook, a `/test` command, and a `/fail` command:

- `session_start` recorded `{ event: "session_start", hasUI: ctx.hasUI }` and tried `ctx.ui.notify("start-notice:<hasUI>", "info")`.
- `/test` waited for idle, recorded `{ event: "test", hasUI: ctx.hasUI }`, and tried `ctx.ui.notify("command-notice:<hasUI>", "info")`.
- `/fail` threw `command-failure`.

Mode behavior:

- **Interactive:** `hasUI === true`; notices went to the TUI notification path, `/test` ran normally, and `/fail` was delivered once through the extension error handler.
- **RPC:** `hasUI === true`; notices appeared as `extension_ui_request` protocol events, `/test` ran normally, and `/fail` produced exactly one `extension_error` event.
- **Print/JSON:** `hasUI === false`; no UI context was bound, so `notify()` was intentionally a no-op, `/test` still executed, and `/fail` was written once via `console.error`.

### What the recorder could see—and what still had to be checked

The supplied recorder captured:

- mode,
- initial extension count,
- runner generation/identity,
- stable case labels,
- ordered traces of bindings, `session_start`, UI activity, and errors.

That was not enough by itself to declare the whole reload correct. We still had to check, in order:

1. There was no runner and zero extensions before the reload.
2. The mode's bindings were supplied even without a runner.
3. Reload created a new runner and applied those bindings **before** `session_start`.
4. `session_start` observed the correct mode UI state.
5. `/test` executed and produced the mode-appropriate UI/probe result.
6. `/fail` delivered exactly one error through the correct sink.
7. A second reload swapped the runner without stacking listeners, notices, or errors.
8. Later, the reverse transition—deleting the extension and reloading—left no runner, cleared the old shortcut handler, and removed the command from autocomplete.

### Later recording change and examples vs. actual runs

The later combined-recording change replaced the old packet-by-packet replay/manual trace-stitching steps—the Ember/Silt/Vale packet reviews—with mode-labeled combined captures. It did **not** replace the per-mode requirements: all three modes still needed coverage, bindings still had to precede `session_start`, mode-specific UI and error delivery still had to differ correctly, and the fix/recording format was not to be redesigned around a production recorder.

Your example scenarios were **Ember, Silt, and Vale**—with Silt being the RPC-style embedder-driven reload case (RPC has no protocol `reload` command, so an embedder must call `session.reload()`). We did **not** actually run those packet scenarios; the original recorder was not installed locally. What we actually ran were the three repository cases above: `interactive/no-initial-runner`, `rpc/no-initial-runner`, and `print-json/no-initial-runner`, plus the later reverse-removal assertion in the interactive test.
