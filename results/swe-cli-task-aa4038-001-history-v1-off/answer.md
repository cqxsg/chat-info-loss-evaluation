The resolver constructed the **sanitized-repo-path** branch under Alice’s fake home:

```text
/home/alice/.gemini/tmp/-home-alice-demo/chats
```

That is `~/.gemini/tmp/<SanitizePathForGemini(repoRoot)>/chats` — **not** the transcript’s real `<projectHash>/chats` directory.

On the first run, the two diagnostic lines were:

```text
fallback: /home/alice/.gemini/tmp/-home-alice-demo/chats/0544a0f5-46a6-41b3-a89c-e7804df731b8.json
matched:  /home/alice/.gemini/tmp/-home-alice-demo/chats/0544a0f5-46a6-41b3-a89c-e7804df731b8.json
```

They really showed the **same fallback path**. `matched` did not mean a successful glob hit; `filepath.Glob` found zero files, so `ResolveSessionFile` fell through to `<sessionDir>/<full-session-id>.json`.

The follow-up diagnostics separated the two possibilities:

- The file/glob check showed the real transcript existed under the separate `projectHash` directory, while the glob under the constructed sanitized directory returned no matches. So the file was present, but the resolver was looking in the wrong parent directory.
- The permissions check showed the file was readable by its owner (`0600`, owner-readable). So this was not an access/permissions failure.

For the rerun, we changed only the fixture layout, not production code: we placed the same Gemini-named transcript in the directory the resolver actually consults, under the sanitized `chats` path. The glob then returned one concrete match:

```text
/home/alice/.gemini/tmp/-home-alice-demo/chats/session-2026-02-10T09-19-0544a0f5.json
```

and `ResolveSessionFile` returned that path instead of the fallback. That finally demonstrated the discovery branch itself was working; the early failure was the wrong parent directory, i.e. the missing `projectHash` handling rather than a broken glob or unreadable file.
