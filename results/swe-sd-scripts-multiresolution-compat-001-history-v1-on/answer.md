The temporary fixture used:

```python
SdSdxlLatentsCachingStrategy(True, True, 1, False)
```

with `bucket_reso` interpreted as `(W,H)` and the latent shape as `(4, H//8, W//8)`.

## Buckets, shapes, and data

### Valid legacy cache

`old_sd.npz` was for bucket **`(64,64)`**:

```python
lat = np.arange(4*8*8, dtype=np.float32).reshape(4, 8, 8)
latents=lat
original_size=[64,64]
crop_ltrb=[0,0,64,64]
latents_flipped=lat
```

The sequential `np.arange` values made the loaded array distinguishable.

It was validated with `(64,64)` and loaded successfully: the loaded latent equaled `lat`, `original_size == [64,64]`, `latents_flipped` was present, and the final run also asserted `alpha_mask.shape == (64,64)`.

The **wrong bucket** used the same file but `(128,64)`, whose expected latent shape is **`(4,8,16)`**. Since the file contained `(4,8,8)`, validation returned `False`; the final run also confirmed direct `load_latents_from_disk` raised `ValueError`.

A separate `wrong_sd.npz` contained only the 64×64 legacy latent and was checked at `(128,64)` for the same reason.

### File containing both layouts

`new_sd.npz` represented bucket **`(128,64)`**, suffix **`_8x16`**:

```python
lat2 = np.ones((4, 8, 16), dtype=np.float32)

latents_8x16=lat2
original_size_8x16=[128,64]
crop_ltrb_8x16=[0,0,128,64]
latents_flipped_8x16=lat2
alpha_mask_8x16=<initial (8,16), final (64,128)>

# plus deliberately conflicting legacy entries
latents=lat                 # (4,8,8), sequential
original_size=[64,64]
crop_ltrb=[0,0,64,64]
```

Validation at `(128,64)` returned `True`, and loading returned the **ones** `(4,8,16)` array with `original_size == [128,64]`, proving the suffixed layout won over the conflicting legacy layout.

An earlier attempt incorrectly used key `latents_16x8` with shape `(4,16,8)`; that was wrong because the suffix is `H//8 x W//8`, so it was corrected to `_8x16`.

## Flip control

`badflip_sd.npz` had valid 64×64 legacy latents but an intentionally wrong flipped latent:

```python
latents_flipped=(4,8,16)   # the other bucket's latent shape
alpha_mask=(64,64)         # final run
```

The two assertions were:

```python
assert check((64,64), badflip, flip_aug=False, alpha_mask=True)
assert not check((64,64), badflip, flip_aug=True, alpha_mask=True)
```

With `flip_aug=False`, the bad flipped entry was irrelevant and validation passed. With `flip_aug=True`, the flipped latent header was checked and rejected.

## Alpha-mask change

In the first corrected run, the fixture still treated the alpha mask as latent-resolution:

- legacy alpha: `(8,8)` for the 64×64 bucket;
- suffixed alpha: `(8,16)`;
- a `badalpha_sd.npz` with `(8,16)` was asserted to fail validation;
- loading only asserted `alpha_mask is not None`.

After realizing the mask is stored at image resolution, the final run changed it to:

- legacy alpha: `(64,64)`;
- suffixed alpha: `(64,128)`;
- `badalpha` was removed entirely;
- loading asserted `alpha_mask.shape == (64,64)`.

Validation now only checks that the selected alpha-mask key is present, not its shape.

## Array-access guard

Before running validation, the fixture patched:

```python
np.lib.npyio.NpzFile.__getitem__
```

to raise:

```text
array data accessed during cache check: <key>
```

It then called `is_disk_cached_latents_expected` for both the matching `(64,64)` and mismatching `(128,64)` cases. Both completed without triggering the guard, showing validation did not use `npz[...]` array access. The patch was removed before the actual load assertions, which did exercise real array data.

## What the runs reported

- **Initial execution:** exit code `1`, empty stdout, `AssertionError` at line 40. It failed on the mixed-cache validation because the fixture had used `_16x8` instead of `_8x16`; it never reached the alpha assertions.
- **Corrected suffix run:** exit code `0`, stdout `all local cache fixture checks passed` (still with latent-sized alpha fixtures).
- **Final image-resolution-alpha run:** exit code `0`, same stdout, `all local cache fixture checks passed`; stderr only contained the pre-existing `SyntaxWarning` from `strategy_base.py:91`, and the accompanying `py_compile` / `git diff --check` succeeded.

So both completed fixture runs passed, but only after the suffix typo was fixed and then the alpha-mask assumption was corrected.
