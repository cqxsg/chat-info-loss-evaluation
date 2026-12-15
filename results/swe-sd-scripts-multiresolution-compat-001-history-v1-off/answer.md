The temporary script was inline and wasn’t kept, so the literal fill constants aren’t in the retained notes. The structural cases were:

- **Valid bucket**: `bucket_reso = (W, H) = (128, 64)`, so the latent size was `(H/8, W/8) = (8, 16)`. We used a `(4, 8, 16)` latent tensor and the suffixed key `_8x16`.
- **Wrong bucket**: `(64, 128)`, whose expected latent size is `(16, 8)` and suffix `_16x8`. The same `(4, 8, 16)` legacy latent therefore had to be rejected.
- **Mixed-layout file**: contained both `latents` and `latents_8x16`, both shaped `(4, 8, 16)`. The two entries had different constant fill values—not random arrays—so the load equality check proved the suffixed entry was selected. The metadata and flipped-latent entries were written with the matching suffix too.

**Flip control:** we ran with `flip_aug=True` and a distinct `latents_flipped` array, so validation required the flipped key and the load path returned the flipped version.

**Alpha-mask assertion:** the first run treated the alpha mask like latent data and expected its last two dimensions to match `(8, 16)`. That was wrong: the mask is image-resolution, `(64, 128)`. The corrected run removed that latent-shape comparison; validation only required the alpha-mask key to exist, while the loaded mask kept the `(64, 128)` image shape.

**Array-data access check:** the temporary script temporarily replaced `np.lib.npyio.NpzFile.__getitem__` with a function that raised on any access, then ran `is_disk_cached_latents_expected`. Validation still produced the expected true/false results, showing it relied on `npz.files` and header inspection rather than fetching arrays. The later permanent test strengthened this with a `ZipExtFile` byte guard.

**Reports:**

- **Run 1:** stopped on the new-layout assertion. The fixture had created `_16x8` for bucket `(128, 64)`, but the helper correctly asked for `_8x16`; the new-suffix case therefore looked like a miss. Its alpha-mask expectation was still latent-sized.
- **Run 2:** passed the corrected fixture: valid legacy was accepted and loaded, wrong bucket was rejected, the mixed file selected and loaded the `_8x16` entry, flip and alpha handling worked, and the metadata-only check still passed.
