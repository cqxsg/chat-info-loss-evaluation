At the point of that focused check, the results were:

## Plain-text caret positions

Text: `abc`, render width: `20`, `paddingX: 1`. All three renders had the same three rows — top border, content row, bottom border — and the marker was on content row `1`.

| Caret position | Marker visible column | `extractCursorPosition()` | Fake cursor cell |
|---|---:|---|---|
| Line start | `1` | `{ row: 1, col: 1 }` | reverse-video `a` |
| Line middle | `3` | `{ row: 1, col: 3 }` | reverse-video `c` |
| Line end | `4` | `{ row: 1, col: 4 }` | reverse-video space |

The columns are zero-based internal columns. The terminal hardware cursor is written as `col + 1` with `\x1b[<n>G`, so those correspond to terminal columns `2`, `4`, and `5`.

The marker itself is zero-width and is placed immediately before the fake cursor. `extractCursorPosition()` measures the visible width before the marker and strips it, so the marker column and hardware-cursor column are the same.

## Wrapped wide-character case

Text: `a✅bc`, width: `6`, `paddingX: 1`. The cursor was moved left twice from the end, landing after `✅` and before `b`.

Rendered rows:

```text
──────       width 6
 a✅b         width 6
 c            width 6
──────       width 6
```

More precisely, the content rows were `" a✅b "` and `" c    "`, each measuring 6 columns.

- Content width: `6 - 2 × 1 = 4`.
- Layout put `a✅b` on the first content row and wrapped `c` to the next.
- The cursor was at index `2`, i.e. `"a✅|bc"`.
- Marker/hardware-cursor position: `{ row: 1, col: 4 }`.
- That is terminal column `5` (zero-based `col 4`).
- Reason: left padding `1` + `a` (`1`) + `✅` (`2`) = visible column `4`.
- The fake cursor was the reverse-video `b` at that cell; the marker sat immediately before it.

The raw marker check was:

```text
{"case":"wrapped line with wide grapheme (a✅bc, width 6)","rendered":["──────"," a✅b "," c    ","──────"],"markerColumn":4,"extracted":{"row":1,"col":4}}
```

## Zero-padding comparison against the base

The base was not reconstructed from memory or a snapshot. I extracted the actual pre-change editor from `HEAD`:

```bash
git show HEAD:packages/tui/src/components/editor.ts \
  > packages/tui/src/components/editor.base-check.temp.ts
```

Then both `Editor` and `BaseEditor` were rendered with the same TUI/theme, text, width, key inputs, and focus state. Comparison used `assert.deepStrictEqual` on the **raw line arrays**, including ANSI styling and `CURSOR_MARKER`; nothing was stripped or normalized.

The 21 exact comparisons were:

- 10 scenarios × both constructor forms:
  - default constructor
  - explicit `{ paddingX: 0 }`
- Plus one dynamic-return case: create with `paddingX: 1`, set it to `3`, then back to `0`.

The 10 scenarios:

| Kind | Input |
|---|---|
| Ordinary | empty editor |
| Ordinary | `hello`, cursor at end |
| Ordinary | `hello`, cursor at start |
| Ordinary | `hello`, cursor in middle |
| Ordinary | `line1\nline2` |
| Edge | word-wrapped sentence at width `17` |
| Edge | long URL/word wrap at width `19` |
| Edge | `a✅bc` wide-grapheme wrap at width `6`, cursor after `✅` |
| Edge | `ab ✅cd ef` wide grapheme at word boundary, cursor at end |
| Edge | same wide-grapheme input, cursor in middle |

The dynamic-return comparison used `abc✅def` at width `10`, after going from padding `0 → 1 → 3 → 0`.

Result:

```text
PASS: 21 exact base-output comparisons
```

A separate autocomplete test also confirmed that with `paddingX: 0`, autocomplete rows remain exactly `["  first", "  second"]` rather than being re-padded.
