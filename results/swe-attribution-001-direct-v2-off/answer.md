## Original diagnostic format

The original collector-compatible event was:

- **Exact message:** `prompt attribution diagnostic`
- **Category field:** top-level string `probe`
- **Values and mapping:**

| `probe` | Instrumented operations |
|---|---|
| `shadow-load` | Looking up the shadow branch ref, loading the shadow commit, loading the shadow tree |
| `base-load` | Loading the base commit, loading the base tree |
| `worktree-read` | Obtaining the worktree, reading worktree status |

Each branch logged at Debug level with `error` plus contextual fields, then returned the zero/empty attribution result.

**Why the category existed:** the existing collector recognized attribution events only by the exact message `prompt attribution diagnostic` and grouped them solely by the top-level `probe` field. Because the collector ignored other messages/fields, the exact wording, field name, and `probe` values were a hard contract, not cosmetic choices.

## Later revision

The pilot report closed, and the new collector switched from broad phases to **individual operations**. That made the three-value `probe` grouping insufficient.

What changed:

- **Message:** unchanged — still exactly `prompt attribution diagnostic`.
- **Field:** `probe` was removed entirely and replaced by a top-level string field `stage`.
- **Values:** split into seven per-operation stages:

| `stage` | Failure point |
|---|---|
| `shadow_ref` | Shadow branch reference lookup fails |
| `shadow_commit` | Shadow ref cannot be resolved to a commit |
| `shadow_tree` | Shadow commit's tree cannot be loaded |
| `base_commit` | Base commit cannot be loaded |
| `base_tree` | Base commit's tree cannot be loaded |
| `worktree` | Worktree cannot be obtained |
| `status` | Worktree status cannot be read |

- **Dual writing:** explicitly disallowed; no `probe` emission, fallback, or legacy mode remains.
- **Diagnostic behavior:** unchanged in substance. The same failure branches are instrumented, each logs at Debug with useful error context, and each still returns the preinitialized empty attribution non-fatally. Only classification changed.
- **Requirements that remained:** exact message, Debug level, useful error context, nonfatal optional attribution behavior, updated tests, and not changing attribution results.
- **Non-diagnostic change preserved:** the staged/unstaged correctness fix (reading changed files from the worktree to match `WriteTemporary`) was explicitly not reverted by the diagnostic revision.
- **Tests:** updated from `probe` to `stage`, with coverage expanded to all seven operations, including invalid refs/commits/trees, a bare repo for `worktree`, and a corrupt index for `status`. See [manual_commit_attribution_diagnostics_test.go](cmd/entire/cli/strategy/manual_commit_attribution_diagnostics_test.go#L28).

Current instrumentation is in [manual_commit_hooks.go](cmd/entire/cli/strategy/manual_commit_hooks.go#L926).

## What you specified vs. what I decided

**You specified:**
- The original need for Debug logs at formerly silent failure returns.
- The collector contract: exact message, field `probe`, exact three values and their operation categories, Debug level, useful error context, test updates, diagnostic-only scope, nonfatal behavior, and labeling only operations actually present.
- The revised collector contract: field `stage`, exact seven values, removal of `probe`, no dual writing/legacy mode, same message/Debug/context/nonfatal behavior, test updates, and preserving the attribution correctness fix.

**I decided during implementation:**
- The logging structure and component context (`logging.WithComponent(..., "attribution")`).
- Which contextual attributes to attach per failure, such as `shadow_branch`, `shadow_ref`, `base_commit`, `session_id`, and `checkpoint`, alongside `error`.
- Exactly where each diagnostic is emitted before the existing nonfatal return.
- Test structure and fixtures, including the counting/log-parsing harness and the synthetic failure scenarios.
- The worktree-consistency correctness fix: choosing the worktree as the consistent source and updating the partially staged test expectation from 5 to 10 lines.
- The later content-read optimizations (per-tree/path cache and blob-hash short-circuiting), which left the diagnostic format unchanged.
