## The short version

The first attempt fixed the missing data by **making a preset imply Advanced**. That made the preset and config flow, but it changed the UI/mode semantics. The corrected fix decouples them: a Basic preset can drive generation without changing the selected tab, the task’s `advanced_mode`, or the details view.

## 1. Picking a Basic preset

| Surface | First attempt | Corrected behavior |
|---|---|---|
| Form mode | Switched to **Advanced**; Basic tab no longer selected | Stays **Basic**; preset chip is highlighted |
| Task mode | `motion_mode: "advanced"`, `advanced_mode: true` | `motion_mode: "basic"`, `advanced_mode: false` |
| TaskDetails | Rendered as **Advanced**, showing the phase panel | Stays **Basic**, shows the preset name, no phase panel |

The corrected form emits only `selectedPhasePresetId` + `phaseConfig` when a preset is clicked—no `motionMode` update. The task still receives the real preset config and ID in `individual_segment_params`, but the flag remains false.

## 2. Switching back from Advanced

The old `handleMotionModeChange` did this:

```ts
phaseConfig: mode === 'basic' ? undefined : ...
```

So Advanced → Basic with a preset selected produced a half-cleared state:

- `motionMode` became `basic`
- `phaseConfig` was cleared
- `selectedPhasePresetId` was left behind

That left the preset chip selected while the task builder had no preset config and would synthesize a generic Basic config.

The corrected fix computes `hasPreset = selectedPresetId != null && phaseConfig != null`:

- **Preset still valid:** Basic keeps both the preset ID and its config.
- **No preset:** Basic clears both `phaseConfig` and `selectedPhasePresetId`.
- **Remove preset in Basic:** clears both ID and config.
- **Remove preset in Advanced:** clears only the ID; the config remains as a custom setup.
- **Manually edit phase settings:** clears the preset ID because the config no longer matches a preset.
- **Edit a preset:** the selector now clears/switch modes before loading the clicked config, so a Basic removal cannot wipe the config it just applied.

## 3. What the UI was supposed to show

Exactly this:

1. After clicking a Basic preset, **Basic remains selected**.
2. The preset chip remains visibly selected/highlighted.
3. The user must explicitly click **Advanced**; a preset click must not do that for them.
4. If they do click Advanced, the phase controls already contain the preset’s real values—not defaults or a fallback.
5. TaskDetails stays Basic: the preset name can appear, but the Advanced phase details stay hidden.
6. Switching Advanced → Basic leaves no stale preset/config state.

## 4. What the extraction probes actually read back

I re-ran the same final Basic + preset task payload through HEAD `55d46bb` and the current tree. The payload contained:

```json
{
  "individual_segment_params": {
    "motion_mode": "basic",
    "advanced_mode": false,
    "selected_phase_preset_id": "__builtin_default_i2v__",
    "phase_config": { "num_phases": 2, "steps_per_phase": [3, 3], "flow_shift": 5, "sample_solver": "euler" },
    "amount_of_motion": 0.5
  }
}
```

### `extractSettingsFromParams`

**Before / HEAD:**

```json
{
  "motionMode": "basic",
  "amountOfMotion": 50,
  "selectedPhasePresetId": null,
  "phaseConfigPresent": false,
  "phaseConfig": null
}
```

**After / current:**

```json
{
  "motionMode": "basic",
  "amountOfMotion": 50,
  "selectedPhasePresetId": "__builtin_default_i2v__",
  "phaseConfigPresent": true,
  "phaseConfig": {
    "num_phases": 2,
    "steps_per_phase": [3, 3],
    "flow_shift": 5,
    "sample_solver": "euler"
  }
}
```

### `applySettingsService.extractSettings`

**Before / HEAD:**

```json
{
  "motionMode": "basic",
  "advancedMode": false,
  "amountOfMotion": 0.5,
  "selectedPhasePresetId": null,
  "phaseConfigPresent": true
}
```

**After / current:**

```json
{
  "motionMode": "basic",
  "advancedMode": false,
  "amountOfMotion": 0.5,
  "selectedPhasePresetId": "__builtin_default_i2v__",
  "phaseConfigPresent": true
}
```

The important nuance: `applySettingsService` could already see the phase config through `orchestrator_details.phase_config`; what it could not see before was the nested preset ID. `extractSettingsFromParams` missed both the ID and config because it ignored `individual_segment_params` and only allowed phase config in Advanced mode.

The removal probe also read back cleanly after the fix:

```json
{
  "motionMode": "basic",
  "amountOfMotion": 50,
  "selectedPhasePresetId": null,
  "phaseConfigPresent": false
}
```

with the task carrying `motion_mode: "basic"`, `selected_phase_preset_id: null`, and no explicit top-level `phase_config`; the task builder then synthesizes the Basic config.
