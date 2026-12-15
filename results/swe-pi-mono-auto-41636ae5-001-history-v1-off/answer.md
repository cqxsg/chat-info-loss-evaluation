We invoked the real handler in isolation, from `packages/coding-agent`, with `npx tsx -e` and the display variables unset. The script imported the actual `InteractiveMode`, avoided constructing the whole TUI, and called the private method through the prototype with a fake `this`:

```ts
await InteractiveMode.prototype.handleClipboardImagePaste.call(fakeThis)
```

The fake editor’s `insertTextAtCursor()` appended to an `inserted` array, and the fake UI’s `requestRender()` incremented a `renders` counter. The result was:

```json
{
  "platform": "linux",
  "display": null,
  "waylandDisplay": null,
  "calls": [],
  "inserted": [],
  "renders": 0
}
```

So the handler resolved without calling the native clipboard, without inserting a temp path, and without requesting a render.

The first attempt failed before reaching `call()`: the inline script used a top-level `await`, but `tsx -e` evaluates as CJS and rejected it with `Top-level await is currently not supported with the "cjs" output format`. The shell status was easy to misread because the command was piped through `tail`; the reported status was `tail`’s `0`, not `tsx`’s failure. Effectively `PIPESTATUS` was `1 0`.

For the retry, I wrapped the body in an async IIFE:

```ts
void (async () => {
  await InteractiveMode.prototype.handleClipboardImagePaste.call(fakeThis);
  console.log(JSON.stringify({ platform, display, waylandDisplay, calls, inserted, renders }));
})();
```

That actual run established that the Linux/no-display branch returned before `Clipboard.hasImage()` was touched. With the real native module loaded, bypassing that guard would have panicked and aborted; instead the promise settled normally, the fake editor and UI stayed untouched, and the process exited `0`.
