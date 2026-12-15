### Initial review images

The early review was **timeline-focused/cropped**. What was visible was the thumbnail row and the selection treatment on the selected thumbnails. What was **out of view** was the full viewport—most importantly the `SelectionActionBar`, its selected count, and its batch actions. Because those were outside the capture, selection state had to be readable from the thumbnails alone.

So the initial in-image cues were:

- **Orange highlight**—ring/outline, orange border, and orange wash. This showed which thumbnails were selected and tied the timeline to the Shot Images Editor’s selection styling.
- **Per-thumbnail count badge**—made the selected count visible in the timeline crop when the action bar’s count was out of frame.
- **Per-thumbnail check mark**—gave an unambiguous, color-independent membership cue for exactly which items were selected.
- **“Tap timeline to place” hint**—tablet guidance explaining that the next tap places the selected item; this was separate from the multi-select count/check presentation and remained useful.

### Your example

| Item | Start frame | Selection order | Expected end frame |
|---|---:|---:|---:|
| `anchor` | 0 | not selected | 0 |
| `ibis` | 12 | second | 20 |
| `larch` | 42 | not selected | 42 |
| `nova` | 72 | first | 25 |

You selected **`nova` first, then `ibis`**, and the move target was **frame 20**. Even though tap order was `nova → ibis`, the bundle preserves **original timeline order**: `ibis` was before `nova` on the timeline, so they land at **20 and 25**—five frames apart—not `nova` at 20 and `ibis` at 25. The unselected `anchor` and `larch` stay at 0 and 42.

### How the review changed

Later, the export captured the **full viewport in color**, including the `SelectionActionBar` and its selected count. That removed the need for the duplicated per-thumbnail count badge and check mark. The cues that could change were therefore presentation-only:

- keep the orange highlight consistent with the Shot Images Editor
- remove the per-item count badge and check mark
- let the action bar carry the selected count
- retain the tablet “Tap timeline to place” hint

The interaction rules did **not** change: selecting toggles membership without moving items; multi-move bundles five frames apart; movement follows original timeline order, not tap order; frame 0 stays occupied; the maximum gap constraint still applies; single-item tap placement uses the exact target; batch actions and selection locking during drag remain in force.

### Expectations vs. implementation/verification

- **Example expectations:** the item names, starting frames, selection order (`nova` then `ibis`), target frame 20, and expected final positions came from your example. Those expectations were encoded into the tests.
- **Backed by implementation and pure tests:** selection toggling without movement, original-order bundling, five-frame gaps, non-contiguous compaction, frame-0 reassignment, the 81-frame max-gap rule, exact single-item tap placement, locked toggles, and the success-action lifecycle decisions.
- **Backed by device testing:** none of this was verified on an actual device or browser here. The automated tests exercise pure utilities and lifecycle helpers, not live pointer/touch events, DOM rendering, the drag lock in the running UI, navigation, or timers. The review images were static exports, so they could show selection state and placement, but not prove the live gesture behavior.
