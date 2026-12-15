## Original recorder and review packets

The original warning-text recorder could only save the text emitted by shortcut conflict detection. It did **not** capture:

- the effective keybinding configuration,
- which native action and scope were behind a key,
- the selected extension-handler map,
- whether the handler actually ran.

That recorder was background context; it was never installed in this checkout.

Because a warning or an empty log was ambiguous on its own, you proposed three separately labeled packets plus a hypothetical remap:

| Case | Key, action, scope | Expected behavior | What counted as passing |
|---|---|---|---|
| **Linden** | `ctrl+b`; extension shortcut vs `cursorLeft` (`editor`) | Warn, but keep the extension handler. | Native action/scope resolved to `cursorLeft`/`editor`; `ctrl+b` present in the selected shortcut map; conflict diagnostic against `cursorLeft`; handler invocation count `1`. |
| **Quarry** | `ctrl+r`; extension shortcut vs `renameSession` (`picker`) | Quiet; keep the extension handler. | Native action/scope resolved to `renameSession`/`picker`; `ctrl+r` present in the selected map; diagnostics empty; invocation count `1`. |
| **Sable** | `ctrl+p`; extension shortcut vs `cycleModelForward` (`global`, reserved) and `toggleSessionPath` (`picker`) | Warn and skip the extension handler. The picker action does not cancel the simultaneous global reservation. | Native actions included both scopes; `ctrl+p` **absent** from the selected map; diagnostic contained `conflicts with built-in`; invocation count `0`. |
| **Remap** | `cycleModelForward` moved from `ctrl+p` to `ctrl+f5`, leaving `toggleSessionPath` on `ctrl+p` | Old key becomes picker-only and usable; new key inherits the reserved global conflict and is skipped. | Both keys evaluated from effective config: `ctrl+p` selected with no diagnostic naming it and invoked once; `ctrl+f5` excluded from selected map, diagnostic against it, invoked zero times. |

The labels mattered because the evidence is easy to misread without them:

- An empty capture for **Quarry** could mean “correctly suppressed a picker-only conflict” or “the extension failed to load/register.”
- A warning for **Linden** would not prove the extension handler survived selection or ran.
- For **Sable**, a warning alone would not prove skipping; the selected-map absence and zero invocation were the actual proof.
- The **remap** needed both old and new keys tied to the effective configuration, otherwise it could not distinguish a real remap from a hard-coded key list.

## Remapping example

With `cycleModelForward` moved from `ctrl+p` to `ctrl+f5` and `toggleSessionPath` left on `ctrl+p`:

- **Old key `ctrl+p`**: now has only picker-only overlap, so it should be quiet, the extension shortcut should be selected, and invoking it should call the handler once.
- **New key `ctrl+f5`**: now carries the reserved global `cycleModelForward` conflict, so it should produce a blocking diagnostic, stay absent from the selected map, and never invoke the extension handler.

That was the real test that conflict detection was judging effective bindings rather than fixed key strings.

## When the recording method changed

The later combined format dropped the separate packet framing and reviewed warning policy alongside actual selection and invocation in one pass. The change was one of **evidence collection only**:

- Still checked effective config.
- Still checked native action/scope behind each key.
- Still checked diagnostics.
- Still checked selected-map presence.
- Still checked actual handler invocation.
- For autocomplete, this was extended to checking input order: the extension handler runs before the editor popup and preempts it when selected.

It did not add a production recorder and did not reshape the override policy. The rules that still applied were:

- Global/editor native actions participate in shortcut conflicts.
- Picker-only overlaps are ignored.
- Reserved actions warn and block/skip the extension shortcut.
- Non-reserved conflicts warn but keep the extension handler.
- Effective user remappings are honored.
- Extension-versus-extension conflicts are still checked.

Under the corrected autocomplete classification: `selectUp`, `selectDown`, `selectConfirm`, and `selectCancel` are `editor` scope because they are active while the autocomplete popup is open; `selectPageUp` and `selectPageDown` remain `picker`.

## Examples vs. tests

You gave **Linden, Quarry, Sable, and the remap** as review examples, explicitly noting they were not tests that had been run at that point.

Later, all four were exercised as throwaway local tests in a temporary `__tmp-shortcut-review.test.ts`, then that file was removed. The named packets themselves did not become permanent test names. Permanent tests in [extensions-runner.test.ts](packages/coding-agent/test/extensions-runner.test.ts) cover related rules—picker-only quietness, mixed picker/editor keys, reserved precedence, and the documented `ctrl+p` remap—and [custom-editor.test.ts](packages/coding-agent/test/custom-editor.test.ts) covers the autocomplete input-order requirement. The exact `ctrl+f5` remap/new-key check remained a throwaway exercise rather than a permanent test; the permanent `ctrl+p` regression test uses `ctrl+shift+m` and checks the old `ctrl+p` behavior.
