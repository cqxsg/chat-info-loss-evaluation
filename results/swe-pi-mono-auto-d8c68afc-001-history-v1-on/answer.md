### The first example choice

I chose [session-name.ts](packages/coding-agent/examples/extensions/session-name.ts#L12-L26). It was the cleanest teaching example: 27 lines, one `pi.registerCommand("session-name", ...)`, and no additional machinery.

[shutdown-command.ts](packages/coding-agent/examples/extensions/shutdown-command.ts#L13) lost out because, although it also registered a slash command, it bundled three tools alongside that command. It demonstrated more than the minimal slash-command registration pattern.

### First CLI smoke check

The command was:

```bash
node packages/coding-agent/dist/cli.js \
  -e packages/coding-agent/examples/extensions/session-name.ts \
  --version 2>&1 | tail -20
```

It printed exactly:

```text
0.52.7
```

with exit code `0`. That only proved the CLI started and accepted the extension path; it did not prove the slash command was registered.

### Renamed `/shutdown` check

The full CLI attempt was:

```bash
node packages/coding-agent/dist/cli.js \
  -e packages/coding-agent/examples/extensions/shutdown-command.ts \
  -p "hi"
```

It never reached command dispatch because no model was configured:

```text
No models available.

Set an API key environment variable:
  ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, etc.
...
exit=1
```

So the blocker was model configuration, not the extension or the command name.

The narrower check loaded the extension through the built loader and inspected its command map directly:

```js
const res = await loadExtensions(["./packages/coding-agent/examples/extensions/shutdown-command.ts"], process.cwd());
const names = res.extensions.flatMap((e) => [...e.commands.keys()]);
const builtins = new Set(BUILTIN_SLASH_COMMANDS.map((c) => c.name));
```

It printed:

```text
registered commands: shutdown
built-in collision: none
```

and exited `0` only when `shutdown` was present and no registered name was in `BUILTIN_SLASH_COMMANDS`. That established registration and collision status against the built-in command list.

What remained untested was the command’s actual behavior: entering `/shutdown` in interactive mode, invoking its handler, and confirming that `ctx.shutdown()` performed a clean TUI teardown. The loader check only verified metadata. That gap is exactly where the later deferred-latch bug surfaced.
