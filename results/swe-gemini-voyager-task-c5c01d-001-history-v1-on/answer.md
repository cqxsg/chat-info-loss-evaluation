## First review

You said the particle parameters looked wrong:

- **Size:** `MAX_SIZE` at **6px** made the flakes read as **too large** on a typical viewport.
- **Full-screen density:** **100 particles felt sparse** across a full screen.

You asked for:

- smaller flakes overall;
- a **wider size spread**, including some genuinely very small flakes;
- a **moderately higher particle count**;
- but **not so dense that it becomes a snowstorm**.

You explicitly left the concrete tuning to me: *“Use your judgment on the exact numbers.”* That delegated the replacement maximum size, the size range/distribution, the particle count, and the density balance. You did not prescribe those replacement values in that review.

You also required the existing performance guarantees to remain intact:

- `pointer-events: none` overlay;
- visibility pause;
- DPR cap;
- particle recycling;
- interactions should not feel less smooth;
- tests should be updated if count or per-frame work changed.

## Second review

You said **the density was better**. What still bothered you was uniformity:

- **Size:** nothing read as a genuinely tiny flake.
- **Shapes:** every particle was the same plain circle.
- **Motion:** the **18–62 px/s** range made the flakes fall in a fairly mechanical band, and identical sine drift made the movement feel synchronized.

You asked to push variety further by adding:

- a layer of **very small near-dust specks**;
- a few **distinguishable flake styles**, not only circles;
- a **wider speed spread**;
- **slow per-flake variation**, rather than identical sine drift for every particle.

Your performance limits on that added variety were explicit:

- keep the per-frame budget tight;
- **no per-frame gradients, shadows, text, or extra DOM nodes**;
- **do not simply raise the particle count** to fake richness;
- pre-render extra styles **once** into small reusable sprites or offscreen canvases;
- update tests for any new count, size, style, or speed invariants;
- identify which visual checks cannot realistically be done in the offline environment.
