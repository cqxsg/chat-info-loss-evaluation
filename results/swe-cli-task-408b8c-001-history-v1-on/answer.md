## The repository used

The benchmark ran against the workspace checkout (`paths.RepoRoot()`), not a synthetic repo. The historical `git count-objects` output was:

```text
total 2.7M
-r--r--r-- 1 agent agent 271K ... pack-c4ed6de603348dbce5cab69016eb284cb6bdecb7.idx
-r--r--r-- 1 agent agent 2.4M ... pack-c4ed6de603348dbce5cab69016eb284cb6bdecb7.pack
-r--r--r-- 1 agent agent  39K ... pack-c4ed6de603348dbce5cab69016eb284cb6bdecb7.rev
count: 0
size: 0 bytes
in-pack: 9846
packs: 1
size-pack: 2671
```

So: one pack, 9,846 packed objects, no loose objects, `size-pack: 2671` KiB (≈2.61 MiB), with a 2.4 MB `.pack` file.

## How the commit was chosen

`benchHead` simply opened the repo and took whatever HEAD resolved to:

```go
r, err := OpenRepository()
head, err := r.Head()
return head.Hash()
```

That hash was computed before the timed loop and reused. It was not selected by walking history, choosing the oldest/newest commit, or reading an arbitrary object — it was the commit at HEAD.

## What the reopen benchmark timed

For `BenchmarkProbeReopenAndReadCommit`:

1. Before `ResetTimer`: `benchHead` opened the repository once, resolved `HEAD`, and saved `head.Hash()`. This also warmed `paths.RepoRoot`.
2. Inside the timed loop, each iteration did:
   - `OpenRepository()` — therefore `paths.RepoRoot` was a cache hit, then a fresh `git.PlainOpenWithOptions(root, EnableDotGitCommonDir)` created fresh storage/cache state.
   - `r.CommitObject(h)` — read the saved HEAD commit through that fresh repository.
   - assign the result to `probeCommitSink`.

So the reopen timer measured **fresh go-git open + first object access on that fresh storage** for the same commit. Because storage was fresh every iteration, each object access had to establish the pack-index state again.

## What the shared-repository benchmark timed

For `BenchmarkProbeSharedRepoReadCommit`:

1. Before `ResetTimer`:
   - resolved the same HEAD hash via `benchHead`
   - opened one `*git.Repository`
   - explicitly read `r.CommitObject(h)` once, with the comment that this warms the shared object cache/index “like a repository passed down across helpers would be after its first use”
2. Inside the timed loop, each iteration only did:
   - `r.CommitObject(h)`
   - assign to `probeCommitSink`

There was no reopen in the timed loop. It repeatedly read the **same commit hash** from the **same repository**, after its pack index and object cache had already been warmed by the pre-timer read.

## What would be an invalid use of the fast result

- Treating it as the cost of `OpenRepository`/`PlainOpenWithOptions`. It contains no reopen at all.
- Using it to claim reopening is cheap, or subtracting it from the reopen benchmark to derive “open cost.” The two benchmarks do different work.
- Generalizing it to arbitrary commit reads. It is a warm, repeated read of one object; a different commit, a cold first read, or a range walk would not have the same cache state.
- Using it to conclude that passing a `*git.Repository` down is unnecessary. It actually supports the opposite only in the narrow case of repeated object access on the same repository: it shows the value of amortizing warm storage/index/cache state. It says little about path-only or one-shot callers.
- Using it as evidence that `PlainOpenWithOptions` eagerly reads objects or uses mmap. The open path itself is still filesystem setup plus a HEAD/commondir probe; the fast result comes from the warmed read loop, not from open behavior.

Bottom line: the fast number is a **warm same-object reread** result. It is valid for “is sharing a repository worthwhile when repeatedly touching objects?” It is invalid as a general open-cost or cold-read measurement.
