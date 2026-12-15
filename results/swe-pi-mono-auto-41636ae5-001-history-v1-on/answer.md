### How the headless handler was invoked

From the repo root, with both display variables removed:

```bash
env -u DISPLAY -u WAYLAND_DISPLAY npx tsx -e '...'
```

The inline script imported the TypeScript source, then called the method directly on the prototype with a fake `this`, without constructing `InteractiveMode`:

```ts
const calls: string[] = [];
const fake = {
  editor: { insertTextAtCursor: (text: string) => calls.push(text) },
  ui: { requestRender: () => calls.push("render") },
};
const proto = InteractiveMode.prototype as any;
await proto.handleClipboardImagePaste.call(fake);
console.log("handler returned without native clipboard access; calls:", JSON.stringify(calls));
```

So the fake editor recorded any text passed to `insertTextAtCursor`; the fake UI recorded the literal string `"render"` whenever `requestRender` was called.

### Why the first attempt failed

It never reached the handler. `tsx -e` transpiled the inline code as CJS, and the top-level `await` was rejected during transformation:

```text
/eval.ts:6:0: ERROR: Top-level await is currently not supported with the "cjs" output format
```

The line was `await proto.handleClipboardImagePaste.call(fake);`. This was a tooling/transpile failure, not a clipboard or display failure.

The shell status was easy to misread because the command ended with:

```bash
; echo "exit=$?"
```

The tool reported the **outer shell** as `exitCode: 0`, since `echo` succeeded, while stdout contained `exit=1` for the actual `tsx` command and stderr contained the transform error. The misleading `0` came from the trailing `echo`, not from `tsx`.

### What changed for the retry

The script was wrapped in an async IIFE, removing the top-level await:

```ts
void (async () => {
  // same import, fake this, prototype call
})();
```

The fake editor/UI and the prototype call were otherwise unchanged.

### What the retry actually showed

```text
handler returned without native clipboard access; calls: []
exit=0
```

The handler promise resolved, the process exited `0` rather than aborting, and neither fake callback ran:

- no text passed to `editor.insertTextAtCursor`
- no `"render"` pushed by `ui.requestRender`

That is the guard path: `handleClipboardImagePaste` returned before calling `Clipboard.hasImage()`, so there was no native clipboard access and no `/tmp/pi-clipboard-*.png` write. The “without native clipboard access” conclusion comes from the guard source plus the clean exit; the fake callbacks themselves only prove the editor/UI side effects did not occur.
