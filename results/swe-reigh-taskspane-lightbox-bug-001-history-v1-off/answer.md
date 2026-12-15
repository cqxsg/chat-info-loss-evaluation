Your trace showed the deep-link effect accepting a slot before the segment’s child row had arrived:

- `pairSlotType: "placeholder"`
- `pairSlotChildId: null` / `segmentVideoId: null`
- `expectedChildGenerationId: null`
- `isSlotReady: true` because a parent was already selected

It then logged the slot as opened, built `segmentSlotModeData` with `segmentVideoId: null`, and rendered `component: "SegmentEditorModal"`. Once the child query landed, the same trace flipped to `pairSlotType: "child"`, a real `segmentVideoId`, and `component: "MediaLightbox"`.

On screen, that meant you briefly saw the segment editor form for the pair — the no-video form — and then it was replaced by the video lightbox.

Later, for the viewer-switching problem, you tested both directions:

1. **Generic video first, then an attached segment task.** The segment click did not replace what was on screen; the generic player stayed mounted over the segment portal. Closing the generic viewer and clicking the same segment task again is what surfaced the segment in shot context.
2. **Segment in shot context first, then a generic video.** The reverse happened: the segment stayed on top and the generic click appeared dead. Closing the segment viewer and clicking the generic video again opened it.

That was the ordering bug: the two viewers had independent state, so neither opening path explicitly displaced the other.
