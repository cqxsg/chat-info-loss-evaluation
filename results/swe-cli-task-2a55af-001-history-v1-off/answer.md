## Mixed-session logs-only run

The checkpoint mixed a Claude session with a Gemini session, with Gemini as the checkpoint-level agent.

**Before the routing fix**, every session used the checkpoint agent’s directory and extension:

- Claude content was written to `<gemini-session-dir>/claude-session.json` — a `.json` file containing Claude JSONL.
- Gemini content was written to `<gemini-session-dir>/gemini-session.json`.
- No `<claude-session-dir>/claude-session.jsonl` was created.

**After the routing fix**, each session resolved through its own agent:

- Claude: `<claude-session-dir>/claude-session.jsonl` with Claude JSONL.
- Gemini: `<gemini-session-dir>/gemini-session.json`, or the existing timestamped `session-<date>-<id>.json` when present.
- Neither agent’s transcript appeared in the other agent’s directory.

## Protected-file experiment

The overwrite was first exposed by the rewind log itself: it printed `Restored: .gemini/settings.json`. Reading the marker then confirmed the current marker had been replaced by the checkpoint copy.

After the protected-path fix, the retest logged the ordinary checkpoint files as restored:

- `README.md`
- `app.js`

The protected files were absent from both restoration and untracked-file deletion; `extra.js`, the ordinary untracked file, was still selected for deletion.

The checks reported:

- **Marker check:** `.gemini/settings.json` retained the user’s current marker rather than the checkpoint version; `.gemini/local-only.json` also survived.
- **Transcript-path check:** the restored Gemini transcript resolved to the timestamped `session-<date>-<id>.json` path with the full agent session ID, not a shortened `<session-id>.json` fallback.
