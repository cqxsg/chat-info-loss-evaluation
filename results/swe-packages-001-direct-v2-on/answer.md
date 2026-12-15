## Original recorder and cases

The original recorder saved **only the final `packages` array** from the selected `settings.json`. It did not save:

- the invocation directory,
- the absolute settings-file path,
- the before-state,
- resolved resource paths,
- whether the source files still existed.

That was supplied review background, not a repository tool or an observed test.

The three named packets were:

| Case | Purpose | Invocation directory | Command-line path | Settings file | Persisted result |
|---|---|---|---|---|---|
| **Larch** | User-scope install | `/review/atlas/app` | `../addons/orbit` | `/review/profile/.pi/agent/settings.json` | `["../../../atlas/addons/orbit"]` |
| **Moss** | Project-scope install with `-l` | `/review/atlas/app` | `../addons/orbit` | `/review/atlas/app/.pi/settings.json` | `["../../addons/orbit"]` |
| **Reed** | User-scope duplicate install and removal from another directory | `/review/atlas/app/tools` | `../../addons/orbit` | `/review/profile/.pi/agent/settings.json` | Reinstall keeps the single Larch string `../../../atlas/addons/orbit`; removal leaves `[]` |

Layout: project `/review/atlas/app`, package `/review/atlas/addons/orbit`, user agent directory `/review/profile/.pi/agent`.

The packets were kept separate because the recorded array was context-free. The packet label associated an array with an intended scope and path base; without that, the same string could not be tied to a settings directory. Reed’s final empty array also could not distinguish correct unregistering from deleting the source.

### What the recorded output alone established

It established only the final literal `packages` content for each packet: the expected relative string in Larch/Moss and an empty array after Reed’s removal.

It could not establish:

- that the command ran from the stated directory or targeted the stated absolute settings file,
- that unrelated settings survived,
- that the persisted relative string resolved to the orbit extension,
- that removing it stopped resolution,
- that the source file/directory was neither copied nor deleted,
- that Reed’s reinstall did not create a duplicate, since only the final empty array was recorded.

Those required separate real CLI, resolution, and filesystem checks. In particular, a saved relative string without its base could not prove which resource it resolved to, and an empty final array could not prove removal preserved the source.

## After the recorder change

The updated recorder kept, in one combined labeled capture:

- invocation directory,
- absolute settings-file location,
- before/after `packages` arrays,
- resolved resource paths,
- source-existence check.

That let the cases be reviewed together instead of as separate context-free packets. It remained review background, not a production recorder to add to the repository.

The requirements did not relax:

- persisted local paths must be **settings-relative per scope**,
- duplicate and removal matching must compare the **real resolved target**,
- unrelated settings must survive,
- local sources must never be copied or deleted,
- npm/git behavior remained unchanged.

Because the earlier end-to-end CLI attempt failed on the missing built workspace package, and the unit tests only exercised `DefaultPackageManager` directly, actual CLI-level verification still required a test-only harness driving the real `main()` with isolated directories. That harness also performed separate `resolve()` and source-existence checks.

## Examples versus actual tests

The hypothetical **Larch, Moss, and Reed** cases from the `/review` layout were examples supplied in the review background; they were not observed tests.

Actual verification came from:

- focused unit tests in `package-manager.test.ts` covering settings-relative formatting, equivalent-target matching, per-scope resolution, cross-scope deduplication, and no-copy/no-delete behavior;
- three CLI integration tests in `package-command.integration.test.ts` that recreated the Larch/Moss/Reed scenarios under temporary directories and invoked the real `main()` flow. They checked persisted arrays, preserved `theme` sentinel settings, resolved orbit extension paths, source existence, and Reed’s duplicate/removal behavior.

The exact `/review/...` paths were illustrative; the actual tests used equivalent temporary layouts and printed the resulting temporary absolute paths in the combined capture table.
