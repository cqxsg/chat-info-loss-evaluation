### First review setup

From your description, the review exports were **grayscale crops of individual timeline thumbnails**. So:

- **In view:** the thumbnail area and any per-item selection markers.
- **Out of view:** the rest of the viewport and the `SelectionActionBar`, including its selected count.
- **Lost in grayscale:** hue/color distinction, making an orange highlight alone unreliable for identifying membership.

The selection cues and the problem each addressed were:

- **Orange highlight matching the Shot Images Editor:** kept the selected visual treatment consistent across the editor and timeline.
- **Per-item check mark:** made membership identifiable even in grayscale.
- **Per-item total-count badge:** kept the total current selection size visible when the action bar was outside the crop; it showed the full selection count, even for a single selected item.
- The existing **“Tap timeline to place”** tablet hint was interaction guidance, not a selection cue.

Before that correction, the first implementation used a blue ring/border plus a count badge; the review aligned it to the orange treatment and added the check mark.

### Your example

Items and starting frames:

- **anchor:** frame 0, unselected
- **Ibis:** frame 12
- **Larch:** frame 42
- **Nova:** frame 72

Selection order was **Nova first, then Ibis**. That selection itself should leave every frame unchanged and leave Larch unselected.

Then, on a group move to frame 20, selected items are ordered by **original timeline order**, not tap order:

- **Ibis:** 20
- **Nova:** 25
- **Larch:** stays at 42
- **anchor:** stays at 0

The selected items compact to five-frame spacing only when moved; “non-contiguous relative positions” meant preserving relative order, not preserving the old gaps.

### Later review change

The review export changed to a **full viewport capture in color**, including the `SelectionActionBar` and its selected count. That allowed:

- **Removed:** per-item count badge and check mark.
- **Kept:** the orange highlight consistent with the Shot Images Editor.
- **Now supplied by the action bar:** the selected count.

This was only a presentation/review-capture change. The interaction rules still applied unchanged: modifier-free toggle, selection does not move items, movement bundles selected items five frames apart in original timeline order, single-item movement remains exact, frame-0 and 81-frame maximum-gap constraints remain, batch delete/new-shot actions remain, and dragging remains distinct from selection.

### What was expectation vs. verified

- The **Ibis/Larch/Nova scenario and exact target frames** were a hypothetical example/specification from you, not a device observation.
- The **review image setup**—grayscale crops first, then full-color viewport—was your stated review setup; I did not inspect actual screenshot artifacts or actual device output.
- **Implementation and focused automated tests** backed the selection/movement logic, ordering, five-frame bundling, and constraints at the code level.
- **Device behavior was not verified:** actual tablet tap/placement, drag-versus-click timing, real visual appearance, screenshot output, and UI timing remained unobserved. The later full-viewport review setup was explicitly not proof of an actual tablet or screenshot test.
