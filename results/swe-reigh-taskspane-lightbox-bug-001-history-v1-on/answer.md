### When the segment form flashed

The trace showed the deep-link effect firing while the shot data was still empty:

- `pairCount: 0`
- `segmentSlotsCount: 0`
- it bailed on the `"waiting for pairData"` line

Then the data settled.

On screen, the click had landed in the shot editor, but in between you briefly saw the empty, no-video [SegmentEditorModal](src/shared/components/MediaLightbox/components/SegmentEditorModal.tsx:1) — the prompt/settings form with no video and no chevrons. A moment later it swapped to the real [MediaLightbox](src/shared/components/MediaLightbox/MediaLightbox.tsx:1) with the video and segment navigation.

So the form was an intermediate render while pair/slot/video data was still arriving, not a genuine “this segment has no video” state.

### The viewer-switching failure

The sequence was:

1. Open a video that belongs to a shot → shot-context viewer.
2. Open a video with no position in the timeline → simple viewer, as expected.
3. Click the first, shot-attached video again while the simple viewer was still open → **nothing happened**; no shot-context lightbox appeared.
4. Close the simple viewer, then click the first video again → it opened correctly in shot context.

The click stopped working at step 3 because the still-mounted simple viewer kept ownership; the new segment-open request did not supersede it. Explicitly closing the simple viewer cleared that state, which is why the retry then worked. That was the ordering bug addressed by the single-owner viewer union.
