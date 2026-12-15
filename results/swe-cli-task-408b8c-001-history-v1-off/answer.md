The temporary benchmark file is gone, so I can’t quote its source verbatim. The setup it used was this checkout’s own local repository.

## Repository and commit selection

- One packfile: **2,458,981 bytes (2.61 MiB)**, **9,846 packed objects**, with the whole `.git` around 2.9 MiB.
- Commit chosen with `repo.Head()` → `head.Hash()`, not by walking history or picking an arbitrary commit. That was the checkout’s HEAD, `02c2e987ff4d671f6b9b70e712e17c75c823bce7`.
- The same HEAD hash was reused in both the reopen and shared-repository variants.

## What ran inside the reopen timer

The timed loop represented “fresh open, then read a commit”:

```go
for b.Loop() {
    repo, err := git.PlainOpenWithOptions(repoRoot, &git.PlainOpenOptions{
        EnableDotGitCommonDir: true,
    })
    head, err := repo.Head()
    commit, err := repo.CommitObject(head.Hash())
}
```

So the timer covered three things, not just opening:

1. `PlainOpenWithOptions` — filesystem/`.git` setup and the HEAD probe.
2. `repo.Head()` — resolve HEAD to the commit hash.
3. `repo.CommitObject(head.Hash())` — load the commit object, which forces the pack index/object path to warm up.

It did not walk trees, read blobs, or read multiple commits. The 2.62 ms figure was for this combined sequence.

## What the shared-repository variant did

Before `b.ResetTimer()`, it:

1. opened the repository once,
2. called `repo.Head()` and captured the same commit hash,
3. read that commit once with `CommitObject(hash)` so the pack index and object LRU cache were already warm.

Then the timed loop only did:

```go
for b.Loop() {
    commit, err := repo.CommitObject(hash)
}
```

No reopen, no `Head()` call, no tree/blob traversal, no different commits, no writes. It repeatedly read the exact same already-warm commit object, which is why it landed around 19 µs / 108 allocs.

## Invalid uses of the fast result

- **Treating it as the cost of “reading a commit” generally.** It is a hot-cache, same-object read. A different commit, a cold cache, a newly written object, or a multi-pack repository is a different measurement.
- **Comparing it directly against the fresh reopen result.** The 2.62 ms number includes open + HEAD + first commit load; the fast number includes none of the open and starts after the object cache was warmed. That is not an apples-to-apples delta.
- **Claiming it shows repository reopening is expensive because opening “must read the pack.”** It doesn’t. Opening is filesystem setup plus a HEAD/commondir probe; the expensive part in the fresh variant is the first object read and pack-index warm-up.
- **Using it to justify threading `*git.Repository` through every caller.** For path-only or ref-only callers, there is little object work to amortize. Passing the repository is worthwhile for code that repeatedly accesses commits, trees, or blobs, not merely because the warmed loop is fast.
- **Using the `OpenRepository` number as fresh-process cost without checking `paths.RepoRoot`.** If that cache is warm, the wrapper is cheap; if cwd changed and it spawns `git rev-parse`, the subprocess dominates and the fast number is misleading.
