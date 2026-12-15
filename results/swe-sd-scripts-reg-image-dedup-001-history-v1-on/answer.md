With the corrected `min_orig_resolution=48` threshold (exclusive), the generated-image run showed that enabling rebalancing repairs the **partial-loss** cases but, with zero surviving training images, it deletes all regularization entries.

| Scenario | Files available | Rebalance ON `(train, reg)` | Rebalance OFF `(train, reg)` |
|---|---|---:|---:|
| **A. Some training images lost** | Train: 2×64², 2×32²; Reg: 2×64² | `(2, 2)` — 2 reg entries, 2 repeats | `(2, 4)` — 2 reg entries, 4 repeats |
| **B. Some regularization images lost** | Train: 4×64²; Reg: 2×64², 2×32² | `(4, 4)` — 2 reg entries, 4 repeats | `(4, 2)` — 2 reg entries, 2 repeats |
| **C. All training images lost** | Train: 2×32²; Reg: 2×64² | `(0, 0)` — 0 reg entries | `(0, 2)` — 2 reg entries, 2 repeats |

So:

- **A:** OFF leaves reg repeats at the pre-filter level, so regs outnumber training `4:2`; ON reduces them to `2:2`.
- **B:** OFF leaves only `2` reg repeats against `4` training repeats; ON redistributes the surviving two reg images to `2` repeats each, giving `4:4`.
- **C:** OFF preserves the two reg images, but ON cannot balance against zero training repeats.

### The C case in detail

Available images:

- Training: `t0.png`, `t1.png`, both 32×32.
- Regularization: `r0.png`, `r1.png`, both 64×64.
- Filter: `(48, ∞]`, so both training images fail and both reg images pass.

Initial registration before filtering:

- `t0`, `t1`: 1 repeat each → 2 train images/repeats.
- `r0`, `r1`: initially balanced to 1 repeat each → 2 reg entries/repeats.

After filtering, **before rebalancing**:

- Both training images are deleted.
- Both reg entries survive: 2 entries, 1 repeat each.
- The base count refresh sees `(num_train_images, num_reg_images) = (0, 2)`.

Then rebalancing runs:

- It removes `r0` and `r1` from `image_data`.
- It computes zero training repeats.
- The registration helper returns without re-registering them.
- Final state: no image entries and counts `(0, 0)`.

So filtering itself left the two reg images intact; **rebalancing was what removed them** in the all-training-images-lost case. The earlier `min_orig_resolution=64` run was invalid because the minimum is exclusive, which also removed the 64×64 images and made every scenario `(0, 0)`.
