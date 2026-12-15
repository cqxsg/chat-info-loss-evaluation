## First recorder: what it captured

The first pass used a throwaway end-to-end probe/recorder, not a product-code test. For each case it could capture:

- warning/diagnostic text and count,
- the effective keybinding config for the key,
- the native action and its scope (`global`, `editor`, or `picker`),
- the normalized shortcut key,
- whether the extension shortcut was present in the selected `getShortcuts()` map,
- for the runtime probe, whether invoking that handler actually ran it.

Warning text alone was explicitly not enough. A case needed the warning, the effective binding, the native action/scope, the selected-handler result, and the invocation result to line up.

## Case labels and why they existed

The probe/tests labeled scenarios by behavior rather than using one undifferentiated warning check:

| Case label | Key | Native action(s) / scope | Expected |
|---|---|---|---|
| `editor-non-reserved` | `ctrl+b` in the probe | `cursorLeft` / `editor` | Warn, keep extension shortcut selected, handler invocable |
| `picker-only` | `ctrl+r` in the probe | `renameSession` / `picker` | No diagnostic, keep shortcut selected, handler invocable |
| `picker-session` | `ctrl+1`…`ctrl+6` | `toggleSessionPath`, `toggleSessionSort`, `toggleSessionNamedFilter`, `renameSession`, `deleteSession`, `deleteSessionNoninvasive` / `picker` | No diagnostics or shortcut warning |
| `picker-page` | `alt+1`, `alt+2` | `selectPageUp`, `selectPageDown` / `picker` | No diagnostics |
| `picker-tree` | `alt+7`, `alt+8` | `treeFoldOrUp`, `treeUnfoldOrDown` / `picker` | No diagnostics |
| `autocomplete-navigation` | `alt+3`, `alt+4` | `selectUp`, `selectDown` / `editor` | Warn, keep shortcut selected |
| `autocomplete-reserved` | `alt+5`, `alt+6` | `selectConfirm`, `selectCancel` / `editor`, reserved | Block, shortcut absent |
| `mixed-picker-editor` | `ctrl+7` | `toggleSessionSort` / `picker` + `cursorLeft` / `editor` | Warn naming `cursorLeft`, keep shortcut |
| `mixed-picker-reserved` | `ctrl+8` | `toggleSessionSort` / `picker` + `submit` / `editor`, reserved | Block, shortcut absent |
| `reserved-order` | `ctrl+d` | `exit` / `global`, reserved + `deleteCharForward` / `editor` + `deleteSession` / `picker` | Block regardless of action iteration order |
| `remap-old-key` | `ctrl+p` after remapping `cycleModelForward` | `toggleSessionPath` / `picker` | Quiet, shortcut selected |
| `remap-new-key` | `ctrl+shift+m` | `cycleModelForward` / `global`, reserved | Would block if an extension registered it |

Each needed its own label because the same key can carry several native actions across scopes, and the remap has two different keys with different expectations. A warning on `ctrl+7` must be attributed to `cursorLeft`, not the picker action; `ctrl+p` before and after remapping must not be conflated; and a reserved block must be distinguished from a non-reserved warning even though both produce diagnostics. Labels matched each record to its expected verdict.

## How a case passed

A case passed only when all relevant evidence agreed:

- **Expected diagnostics:** count and message content, including the named action for mixed cases, and no unexpected `console.warn` shortcut diagnostics.
- **Effective config:** the key was actually bound as assumed, especially after writing `keybindings.json`.
- **Native action/scope:** the relevant action was non-picker for conflict checks; picker-only actions were ignored.
- **Selected handler:** warning cases retained the shortcut in `getShortcuts()`; reserved-block cases did not.
- **Invocation:** in the runtime probe, invoking the selected handler ran it; autocomplete input had to be sent as raw terminal input such as `ESC+3` (`"\x1b3"`), not the literal string `"alt+3"`.
- **Remap:** the old and new keys were checked against the effective config, not just defaults.

## Remapping example

For the `ctrl+p` example:

- **Old key `ctrl+p`:** after moving `cycleModelForward` to `ctrl+shift+m`, only picker-only `toggleSessionPath` remained on `ctrl+p`. Because picker-only actions are ignored, `ctrl+p` was supposed to become quiet and the extension shortcut selected.
- **New key `ctrl+shift+m`:** `cycleModelForward` is a reserved global action, so an extension binding `ctrl+shift+m` should be blocked. The probe and regression test asserted the effective config value for the new key and ran the extension against the old key; they did not register a second extension on the new key.

## When the recording method changed

Moving from the throwaway probe to the permanent regression test changed:

- isolation to a temp `agentDir` with a written `keybindings.json`, loaded via `KeybindingsManager.create(agentDir)`, plus extensions loaded via `discoverAndLoadExtensions()` — no ambient agent directory;
- printed JSON records to Vitest assertions over diagnostics, effective config, selected shortcuts, and descriptions;
- cleanup to test-managed temp directories;
- evidence collection to programmatic checks. The permanent `ctrl+p` test asserts diagnostics and selected shortcut/description; actual handler invocation was verified in the earlier probe and in the separate editor dispatch test, not in that regression test;
- the negative proof to temporarily commenting out the picker skip in the source, running only `extensions-runner.test.ts`, observing the expected failures, and restoring the file byte-for-byte.

The scope and override rules themselves did not change:

- picker-only actions are ignored; global/editor actions are conflict-relevant;
- autocomplete navigation/confirmation/cancellation actions are `editor`; page-selection actions are `picker`;
- reserved global/editor actions block; non-reserved ones warn and allow;
- conflict decisions are per key, so any non-picker action on the key decides the outcome;
- reserved status wins regardless of action iteration order;
- the `ctrl+p` test pins picker filtering plus effective-config loading, while the `ctrl+d` test pins reserved precedence.

## Examples versus tests

The concrete examples in the original framing were the editor case (`ctrl+b` / `cursorLeft`) and picker-only case (`ctrl+r` / `renameSession`); you also made the autocomplete scope call and later supplied the `ctrl+p` / `cycleModelForward` / `toggleSessionPath` remap example. The `ctrl+d` ordering case came out of the requested `DEFAULT_KEYBINDINGS` scan.

The throwaway probe ran `ctrl+b` and `ctrl+r` literally and checked both handlers. The permanent tests then used synthetic keys for most categories to avoid reserved/default collisions — `ctrl+1`…`ctrl+6`, `alt+1`/`alt+2`, `alt+3`/`alt+4`, `alt+5`/`alt+6`, `alt+7`/`alt+8`, `ctrl+7`, and `ctrl+8` — while keeping exact permanent tests for `ctrl+d` order independence and the `ctrl+p` remap/docs example.
