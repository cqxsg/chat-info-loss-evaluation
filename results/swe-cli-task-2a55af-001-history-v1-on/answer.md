## Mixed-session logs-only run

The fixture had one checkpoint (`0b3d69a269e2`) with two per-session entries:

- index `0`: `claude-1` / Claude Code
- index `1`: `gemini-1` / Gemini CLI

Before the routing fix, `rewind --to HEAD --logs-only` resolved a single checkpoint-level agent — Gemini — and wrote both sessions through Gemini’s path rules:

```text
Restoring 2 sessions from checkpoint:
  Session 1: Claude edit
    Writing to: /tmp/entire-investigation/home2/.gemini/tmp/-tmp-entire-investigation-case2/chats/claude-1.json
  Session 2 (latest): Gemini edit
    Writing to: /tmp/entire-investigation/home2/.gemini/tmp/-tmp-entire-investigation-case2/chats/gemini-1.json
gemini --resume gemini-1
```

So it actually wrote:

- `.../home2/.gemini/.../chats/claude-1.json` — Claude transcript bytes (JSONL) in a Gemini directory with a Gemini `.json` extension.
- `.../home2/.gemini/.../chats/gemini-1.json` — the Gemini JSON transcript.

After the routing fix, each session resolved its own agent and path:

```text
Restoring 2 sessions from checkpoint:
  Session 1: Claude edit
    Writing to: /tmp/entire-investigation/home2/.claude/projects/-tmp-entire-investigation-case2/claude-1.jsonl
  Session 2 (latest): Gemini edit
    Writing to: /tmp/entire-investigation/home2/.gemini/tmp/65e9376.../chats/gemini-1.json
gemini --resume gemini-1
```

The resulting files were:

- `.../home2/.claude/projects/-tmp-entire-investigation-case2/claude-1.jsonl` — Claude JSONL.
- `.../home2/.gemini/tmp/65e9376.../chats/gemini-1.json` — Gemini JSON.

No fallback `claude-1.json` under `.gemini` was written after the fix.

## Protected-file experiment

The overwrite first showed up as two related symptoms:

```text
Restored: .gemini/settings.json
```

and the local marker in `.gemini/settings.json` disappeared. That exposed that the checkout restore path was treating `.gemini` as an ordinary tracked path, writing the checkpoint copy over the live config.

After switching to the combined protected-path registry, the retest logged only the ordinary files:

```text
Restored: a.txt
Restored: main.go
```

`.gemini/settings.json` was no longer listed as restored. Its checks reported:

```text
marker=kept
transcript_at_hash=yes
```

The transcript was written to the resolved Gemini path:

```text
/tmp/entire-investigation/home5/.gemini/tmp/f231e68.../chats/gemini-prot.json
```

So the protected file survived, the two ordinary files were restored, and the transcript landed at the agent-resolved hashed project path.
