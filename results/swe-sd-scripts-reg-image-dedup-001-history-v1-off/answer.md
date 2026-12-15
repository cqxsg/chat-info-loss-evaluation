The first generated-image comparison used a **2-main / 2-reg, one-repeat** setup, so the balanced starting point was `(2, 2)`.

With rebalancing **disabled**, filtering only removed entries and refreshed counts:

| Filtered out | Rebalance disabled | Rebalance enabled |
|---|---:|---:|
| One training image | `(1, 2)` | `(1, 1)` |
| One regularization image | `(2, 1)` | `(2, 2)` |
| All training images | `(0, 2)` | `(0, 2)` |
| All regularization images | `(2, 0)` | `(2, 0)` |

So rebalancing repaired the partial-loss cases by rebuilding the reg repeat total to match the surviving train repeat total. It did not restore particular files: in the training-loss case only one reg entry remained; in the reg-loss case the surviving reg entry was given two repeats.

### The unrepaired case

The case with no regularization source left was:

- **Available and initially registered:** two main images above the threshold and two reg images below it — concretely two 64×64 main images and two 32×32 reg images. All four were initially registered, with one repeat per reg image, giving the balanced `(2, 2)` start.
- **After filtering:** both 32×32 reg entries were deleted. The two 64×64 main entries survived. `image_data` and `image_to_subset` contained only those two main entries; the reg subset had `img_count == 0`.
- **Counts:** `num_train_images == 2`, `num_reg_images == 0`, i.e. `(2, 0)`.

Rebalancing could not repair this because it only sees registered reg entries. With `reg_infos == []`, the helper returns at [train_util.py:1970](/workspace/sd-scripts/library/train_util.py#L1970) before it can duplicate or re-register anything, so enabled and disabled both end at `(2, 0)`.

The opposite no-op is all-training-lost: both reg entries remain registered, `(0, 2)`, and the helper returns because `num_train_images <= 0`. It cannot decide to discard those orphan reg entries.

The original scratch fixture files were in `/tmp` and are no longer present, so I cannot quote their filenames; the counts and entry behavior above are what those checks established.
