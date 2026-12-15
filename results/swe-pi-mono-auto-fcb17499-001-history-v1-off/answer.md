### Plain-text caret positions

With `paddingX: 1` on `"abc"` at width `20`, the marker column and TUI’s extracted hardware-cursor position matched at all three positions:

| Caret position | Marker visible column | Hardware cursor `{row, col}` |
|---|---:|---:|
| Line start | `1` | `{ row: 1, col: 1 }` |
| Line middle, before `c` | `3` | `{ row: 1, col: 3 }` |
| Line end | `4` | `{ row: 1, col: 4 }` |

These are zero-based coordinates. Row `1` is the first content row, below the top border at row `0`. The marker is inserted after the left padding, so:

- start: `1` column of padding
- middle: padding `1` + `"ab"` width `2` = `3`
- end: padding `1` + `"abc"` width `3` = `4`

At the end, the caret is represented by the reverse-video space after the text; the marker sits before that fake cursor at column `4`.

### Wrapped wide-character example

Input was `"a✅bc"` at render width `6`, with the caret moved two places left from the end, landing immediately after `✅`.

Rendered rows:

```text
──────
 a✅b 
 c    
──────
```

Each row measured **6 visible columns**:

- top border: `6`
- `" a✅b "` = `1 + 1 + 2 + 1 + 1` = `6`, because `✅` is two columns wide
- `" c    "` = `1 + 1 + 4` = `6`
- bottom border: `6`

The content width is `6 - 2 × paddingX = 4`, so the first wrapped content row holds `a✅b` (width `4`), and `c` wraps to the next row.

The marker landed at **visible column `4`**, and TUI’s hardware cursor extraction returned:

```text
{ row: 1, col: 4 }
```

Why: the marker is after the left padding plus `a✅`:

```text
1 column padding + "a" (1) + "✅" (2) = 4
```

The caret is before `b` on the first content row, not on the row containing `c`, because `a✅b` fits exactly in the four-column content area.

```text
{"case":"wrapped line with wide grapheme (a✅bc, width 6)",
 "rendered":["──────"," a✅b "," c    ","──────"],
 "markerColumn":4,
 "extracted":{"row":1,"col":4}}
PASS: 4 hardware-cursor marker checks
```

### Zero-padding comparison against the base

I loaded the pre-change editor directly from `HEAD`:

```bash
git show HEAD:packages/tui/src/components/editor.ts \
  > packages/tui/src/components/editor.base-check.temp.ts
```

That temp module sat beside the current editor source so its relative imports resolved. I then instantiated the base `Editor` and current `Editor` side by side. For every scenario, both received:

- the same text,
- the same input keys,
- `focused = true`,
- the same render width.

The comparison was:

```ts
assert.deepStrictEqual(currentLines, baseLines);
```

That compared the complete raw string arrays, including ANSI styling and `CURSOR_MARKER`, not stripped/normalized output.

Each scenario ran twice: once with the current constructor defaults and once with explicit `{ paddingX: 0 }`. Ten scenarios gave 20 comparisons. I then set the current editor’s padding to `3` and back to `0` for one more, giving **21 comparisons**.

The ordinary and edge inputs were:

1. empty text
2. `"hello"`, caret at end
3. `"hello"`, caret at line start
4. `"hello"`, caret in the middle
5. `"line1\nline2"`
6. sentence with word wrapping at width `17`
7. long URL/word wrapping at width `19`
8. `"a✅bc"` at width `6`, caret after the wide grapheme
9. `"ab ✅cd ef"` at width `10`, caret at end
10. `"ab ✅cd ef"` at width `10`, caret in the middle
11. extra: `"abc✅def"` at width `10`, padding changed `1 → 3 → 0`

Result:

```text
PASS: 21 exact base-output comparisons
```

Autocomplete rows were checked separately by the existing `paddingX: 0` autocomplete test, which confirmed they remain exactly in their original form. The temporary base module was deleted afterward.
