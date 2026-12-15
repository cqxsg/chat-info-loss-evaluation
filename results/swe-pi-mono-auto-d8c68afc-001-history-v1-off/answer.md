I initially picked the minimal command-only example, [session-name.ts](packages/coding-agent/examples/extensions/session-name.ts:12), which registers `/session-name`. It is the smallest example that is genuinely just a slash command: one `registerCommand`, one handler, and only `ctx.ui.notify` / session-name APIs—no tools, events, model call, or custom UI.

The shutdown example lost out because:

- It registers `/quit`, which is already in [`BUILTIN_SLASH_COMMANDS`](packages/coding-agent/src/core/slash-commands.ts:37). The extension command therefore gets filtered/skipped as a built-in collision.
- It also registers two tools (`finish_and_exit`, `deploy_and_exit`), so it is not a minimal slash-command example.

## First CLI smoke check

That first check was only a boot-level invocation using `--help`. It printed the normal `pi` help/usage screen:

```text
pi - AI coding assistant with read, bash, edit, write tools

Usage:
  pi [options] [@files...] [messages...]

Commands:
  ...
Options:
  ...
```

It did **not** print an extension-command registration confirmation or execute `/session-name`. It only established that the CLI process started and the extension path did not throw during loading.

## Later check of the renamed shutdown command

The full non-interactive CLI attempt stopped before dispatching `/shutdown` because there were no model credentials. It exited `1` with:

```text
No models available.

Set an API key environment variable:
  ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, etc.

Or create /home/agent/.pi/agent/models.json
```

So the full CLI path could not exercise the command in that environment.

The narrower check used a one-off `tsx` harness around the extension loader and `ExtensionRunner`:

- loaded only [shutdown-command.ts](packages/coding-agent/examples/extensions/shutdown-command.ts:13),
- called `getRegisteredCommands()` with a reserved-name set built from `BUILTIN_SLASH_COMMANDS`,
- inspected the returned command list and `getCommandDiagnostics()`.

That established:

- `shutdown` was registered and present in the command list.
- `shutdown` was **not** in the built-in reserved set, so it was not filtered as a collision.
- There were no command-conflict diagnostics.

What remained untested was the actual behavior: invoking `/shutdown`, the `ctx.shutdown()` path, whether the request drains when idle or during streaming, whether `session_shutdown` fires, and whether the TUI teardown/terminal restore actually runs. The narrow check only proved registration metadata, not execution—which is why the next step was tracing and then testing `InteractiveMode`’s shutdown path.
