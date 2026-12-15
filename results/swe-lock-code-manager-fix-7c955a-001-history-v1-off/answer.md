The counterexamples were about `hass.state` tracking Home Assistant’s lifecycle, not this particular listener:

1. **`running` is set before `EVENT_HOMEASSISTANT_STARTED` is dispatched.** During that window, an unload could see `hass.state == CoreState.running`, skip `unsub()`, and leave a live listener that later fires for an entry that has already been unloaded.
2. **Core state can change independently of listener registration.** A one-time listener can already have fired and removed itself while state remains `running`, and normal shutdown does not invoke every config entry’s `async_on_unload` callbacks. So state cannot answer “is this listener still registered?”

You then asked about the exact ordering. The answer was that Home Assistant sets `CoreState.running` first and fires `EVENT_HOMEASSISTANT_STARTED` afterward. That ordering is precisely what creates the race if state is used as a proxy.

For the explicit-unload branch, the flag still meant **“the STARTED callback ran”**, not “cleanup has run” or “the listener is still registered.” If cleanup ran before startup, `_safe_unsub()` called `unsub()`, but `started` remained `False` even though the listener was now gone.

That was good enough because `config_entry.async_on_unload(_safe_unsub)` invokes cleanup once per unload, and nothing later in that lifecycle re-consulted the flag. There was no second unsub to attempt.

For genuinely repeatable cleanup, I suggested modelling listener/resource ownership directly rather than overloading `started`, for example:

```python
unsub: CALLBACK_TYPE | None = hass.bus.async_listen_once(
    EVENT_HOMEASSISTANT_STARTED, _on_started
)

@callback
def _on_started(event: Event) -> None:
    nonlocal unsub
    unsub = None  # HA removed the one-time listener before calling us
    _setup_entry_after_start(hass, config_entry, event)

@callback
def _cleanup() -> None:
    nonlocal unsub
    if unsub is not None:
        unsub()
        unsub = None
```

That makes cleanup idempotent: the `None` value means “listener is no longer registered,” whether because it fired or because cleanup explicitly removed it. A separate `cleaned_up` boolean checked at the start of cleanup would also work, but the callable-ownership approach captures the actual resource state more directly.
