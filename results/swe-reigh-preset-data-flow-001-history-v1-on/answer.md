The short version: **the mode didn’t need to move — the task flag and the details view were disagreeing with it.** The form stayed on Basic; the downstream metadata looked Advanced.

## What happened before the first fix

When you picked a Basic-mode preset:

- **Form mode:** `motionMode` stayed `"basic"`. Selecting the preset only wrote `selectedPhasePresetId` and `phaseConfig`; it did not switch the toggle. The apparent “flip” was not the form state.
- **Task flag:** the payload could carry `motion_mode: "basic"` while `advanced_mode` was `true`, because the advanced flag was effectively being derived from “a phase config exists” rather than from your Basic/Advanced choice.
- **Details view:** it trusted `advanced_mode` first, so it rendered the Advanced phase settings even though the form was still Basic. That made the UI look like it had switched modes.

## What the first fix changed

- **Task flag:** `advanced_mode` now follows the explicit mode:
  - Basic + preset → `motion_mode: "basic"`, `advanced_mode: false`
  - Advanced + preset → `motion_mode: "advanced"`, `advanced_mode: true`
- **Payload:** the preset’s actual `phase_config` and `selected_phase_preset_id` are still sent, including in nested `individual_segment_params`. `advanced_mode: false` does not cause a fallback when `phase_config` is present. See [individualTravelSegment.ts](<src/shared/lib/tasks/individualTravelSegment.ts:205>).
- **Details view:** `motion_mode` is now authoritative. If it says `"basic"`, the details stay Basic and show only the “Motion Preset” row — no phase settings. This also fixes older tasks that had `advanced_mode: true` while `motion_mode` was still `"basic"`. See [VideoTravelDetails.tsx](<src/shared/components/TaskDetails/VideoTravelDetails.tsx:76>).
- **Extraction:** it now reads nested `individual_segment_params` and allows a Basic preset’s config to survive, rather than requiring `motionMode === "advanced"`. See [segmentSettingsUtils.ts](<src/shared/components/segmentSettingsUtils.ts:628>).

## What happened when switching back from Advanced

Before that part of the fix, switching Advanced → Basic cleared `phaseConfig` but left `selectedPhasePresetId` behind. The chip still looked selected, but the config was gone; persistence wrote `phaseConfig: null`, and generation fell back to the synthesized Basic config.

The fix preserves the pair when both exist:

- [`handleMotionModeChange`](<src/shared/components/SegmentSettingsForm/SegmentSettingsForm.tsx:172>) keeps `phaseConfig` and `selectedPhasePresetId` when switching to Basic **if both are present**; otherwise it clears both.
- The validator allows a Basic preset pair but clears it if incomplete: [useSegmentSettings.ts](<src/shared/hooks/segments/useSegmentSettings.ts:308>).
- Persistence keeps the config for Basic when an ID + config exist: [useSegmentMutations.ts](<src/shared/hooks/segments/useSegmentMutations.ts:79>).

So Advanced + preset → Basic leaves the chip highlighted, keeps the preset driving the phase config, persists it across reload, and keeps the details view in Basic. Clicking Advanced again already has that preset’s actual phases loaded. A manual phase edit clears the preset ID, so it becomes a custom config rather than a stale preset.

## What you wanted the UI to show

Exactly this:

- Basic stays selected; the preset chip stays highlighted.
- Details show only the “Motion Preset” row, not the phase editor.
- You opt into Advanced yourself by clicking the toggle.
- If you do click Advanced, the preset’s phase settings are already populated.

## What the probes read back

**Basic preset after the first fix:**

```json
{
  "motionMode": "basic",
  "selectedPhasePresetId": "__builtin_default_i2v__",
  "phaseConfigPresent": true,
  "phaseConfigMatches": true
}
```

The old broken readback was the same except the config was missing — only the ID survived:

```json
{
  "motionMode": "basic",
  "selectedPhasePresetId": "__builtin_default_i2v__",
  "phaseConfigPresent": false
}
```

**Advanced → Basic transition:** the phase settings themselves are identical; only the mode metadata changes.

```json
// Advanced, before switching back
{
  "motion_mode": "advanced",
  "advanced_mode": true,
  "selected_phase_preset_id": "__builtin_default_i2v__",
  "phase_config": { "...same preset config..." }
}

// After switching back to Basic
{
  "motion_mode": "basic",
  "advanced_mode": false,
  "selected_phase_preset_id": "__builtin_default_i2v__",
  "phase_config": { "...same preset config..." }
}
```

**After removing the preset in Basic:** the metadata override collapses to Basic, and the next task and extraction no longer contain the preset:

```json
// saved metadata
{
  "segmentOverrides": {
    "motionMode": "basic"
  }
}

// task params
{
  "motion_mode": "basic",
  "selected_phase_preset_id": null,
  "has_top_level_phase_config": false
}

// extraction
{
  "motionMode": "basic",
  "amountOfMotion": 50,
  "selectedPhasePresetId": null,
  "phaseConfigPresent": false
}
```

The task builder still materializes a synthesized Basic `phase_config` for the worker, but it is the ordinary amount-of-motion config, not the removed preset, and TaskDetails hides it because the task is Basic.
