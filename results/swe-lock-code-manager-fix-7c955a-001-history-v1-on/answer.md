### Counterexamples to using `hass.state` as a proxy

I gave four:

1. **HA sets `CoreState.running` before firing `EVENT_HOMEASSISTANT_STARTED`.** There is a window where state says `running` but this listener has not run.
2. **Entries can be set up while the state is `not_running`, before HA enters `starting`.** If such an entry is unloaded before startup, the one-time listener is still live, but an “only unsub while `starting`” check would skip removing it.
3. **Interrupted startup can skip the event entirely.** HA can shut down before firing `EVENT_HOMEASSISTANT_STARTED`, leaving the listener registered while the state is no longer `starting`.
4. **Tests or simulations can set `hass.state = running` without firing the event.**

So the state check answers “where is HA in its lifecycle?”, not “is this listener still registered?”

### What ordering you asked about

You then asked about the **unload-before-`STARTED` ordering** in the interrupted-startup case: if HA shuts down before reaching `running`, so the event never fires, does an explicit entry unload happen while `started` is still `False`—and does the flag still map one-to-one to listener liveness if the entry is not unloaded?

The relevant HA ordering guarantee was that `_OneTimeListener` removes itself from the bus **before** invoking `_on_started`. Therefore:

- `started is False` → the callback has not run, and the listener is still registered.
- `started is True` → the listener has already auto-removed itself.

### Explicit-unload branch

If the entry is explicitly unloaded before startup completes:

- `async_on_unload(_safe_unsub)` runs while `started` is still `False`.
- `_safe_unsub()` calls `unsub()` normally, removing the still-live one-time listener.
- It avoids both the “unknown job listener” error and a dangling listener.

But **after `_safe_unsub()` runs, `started` remains `False` even though the listener has now been removed**. So the flag no longer literally equals listener liveness; it means “the `STARTED` callback has run.”

That was good enough because the entry is going away and `async_on_unload` callbacks are processed once. There is no later cleanup pass that would call `_safe_unsub()` again, so the stale `False` cannot cause a second `unsub()` or another logged error.

For repeatable cleanup, I suggested either:

1. Make `_safe_unsub()` idempotent by marking the listener handled before removing it:

```python
@callback
def _safe_unsub() -> None:
    nonlocal started
    if not started:
        started = True
        unsub()
```

or

2. Track the nullable `unsub` handle and clear it in both `_on_started` and `_safe_unsub`, so the handle itself represents liveness.

The first option changes what the flag means from “listener fired” to “listener handled,” so the clearer name would be something like `listener_handled` rather than `started`. The current implementation was left with the simpler non-idempotent version because the one-shot unload path makes it safe.
