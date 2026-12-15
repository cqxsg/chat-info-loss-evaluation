The recorder was a **capture table**, not a full action log or filesystem snapshot. For each CLI step it recorded:

- case label and step name
- invocation directory
- settings file modified
- `packages` array before and after
- resolved Orbit extension paths
- whether `orbit/index.ts` still existed

That is the `Capture` shape and the Markdown table printed in `afterAll`: [package-command.integration.test.ts:15](packages/coding-agent/test/package-command.integration.test.ts#L15-L24), [package-command.integration.test.ts:120](packages/coding-agent/test/package-command.integration.test.ts#L120-L131).

## Cases and what each covered

The cases were labelled **Larch**, **Moss**, and **Reed**:

| Case / step | Invocation directory | Command | Settings file | Saved path |
|---|---|---|---|---|
| Larch — install | `/review/atlas/app` | `pi install ../addons/orbit` | user: `/review/profile/.pi/agent/settings.json` | `../../../atlas/addons/orbit` |
| Moss — install -l | `/review/atlas/app` | `pi install -l ../addons/orbit` | project: `/review/atlas/app/.pi/settings.json` | `../../addons/orbit` |
| Reed setup (not recorded) | `/review/atlas/app` | `pi install ../addons/orbit` | user | `../../../atlas/addons/orbit` |
| Reed — install from tools | `/review/atlas/app/tools` | `pi install ../../addons/orbit` | user | unchanged at `../../../atlas/addons/orbit` |
| Reed — remove from tools | `/review/atlas/app/tools` | `pi remove ../../addons/orbit` | user | removed → `[]` |

In all installed states, the resolved path was `/review/atlas/addons/orbit/index.ts`; after Reed’s removal it was `[]`.

They needed to be separate because they exercise different persistence bases and state transitions:

- **Larch** proves default/user scope resolves and saves relative to `agentDir`.
- **Moss** proves `-l` resolves and saves relative to `<project>/.pi`.
- **Reed** proves equivalent command spellings from a nested directory match the existing user entry, that duplicate install is a no-op, and that removal works from that same different directory. Its two recorded steps must be sequential in one case because the duplicate and removal depend on the seeded entry.

Combining scopes would mix independent settings files and states; combining Reed’s steps would lose the before/after evidence.

## Evidence from the table vs separate checks

From the recorded output alone you could establish:

- the command succeeded, because a capture is only appended after `runMain` returns with status 0
- the correct settings file received the entry
- the exact stored relative path for user and project scope
- duplicate install left the user package list unchanged
- removal deleted the settings entry
- the loaded resource pointed at the original `orbit/index.ts`, not a copied location
- the source file still existed at each captured point

The table did **not** prove everything. Separate assertions were needed for:

- preservation of unrelated settings: `theme` was never in the capture; the tests directly assert `"dark"`/`"light"` stayed intact
- rejecting a missing local path
- no-copy semantics beyond the observed resolved path: `sourceExists` confirms the source remained but does not itself enumerate the filesystem to prove no copy was created elsewhere
- cross-scope deduplication and project winning
- lower-level formatting/matching behavior and npm/git fall-through

Those are covered by the unit tests, especially [package-manager.test.ts:218](packages/coding-agent/test/package-manager.test.ts#L218-L314).

## When the recording method changed

The recording moved into real CLI integration tests rather than trusting a standalone recorded run:

- Each case gets a freshly created temporary layout in `beforeEach`; each captured step invokes the real `main()` through the `run-main.ts` fixture and `tsx --tsconfig`.
- Paths and prior state are no longer shared manually across runs.
- The capture table became **diagnostic output**; pass/fail now comes from assertions on the captures, the settings JSON, and resolution results.
- The script harness checks nonzero exit status and throws with stdout/stderr, so a failed CLI command cannot silently produce a plausible record.

The same requirements still applied:

- **Paths:** command path relative to invocation `cwd`; stored path relative to the selected settings directory; stored entries resolved from that directory, not the invocation directory; equivalent spellings matched by resolved target.
- **Scope:** default user versus `-l` project; separate settings files; unrelated settings preserved; later, cross-scope dedupe with project winning.
- **Package operations:** install adds the settings entry without copying; duplicate install is idempotent; remove deletes only the entry and leaves the source; missing paths are rejected.

The concrete examples you called out were the user install from the project root (`../addons/orbit` → `../../../atlas/addons/orbit`), the project `-l` install (`../addons/orbit` → `../../addons/orbit`), the tools-directory duplicate/removal using `../../addons/orbit`, and the cross-scope pair `../../../atlas/addons/orbit` + `../../addons/orbit`. All of those are verified by actual tests: the first three by the Larch/Moss/Reed integration tests, and the dedupe pair by the focused unit test at [package-manager.test.ts:276](packages/coding-agent/test/package-manager.test.ts#L276-L295).

Not directly covered end-to-end: `pi list`/`pi update` output for local packages, project-scope removal from a subdirectory, and `~`/absolute input spellings; npm/git fall-through and core helper behavior are covered separately at unit level.
