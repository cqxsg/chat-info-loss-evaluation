**Before touching code**, you asked me to pause after the `/home/mise/.local/bin/entire` false positive and deliver a design comparison: what detection strategies were available, where each would fail, and a recommendation. The alternatives were, in substance, the short path-pattern heuristic, anchored data-directory/prefix matching, asking mise directly, recording the install method, and letting the user choose the update command. Only after you picked the first approach did I edit the matcher.

## Short component-pattern heuristic

For a pattern like `.../mise/installs/entire/...`—or worse, any path containing `mise`—it is wrong in both directions:

**False positives**

- The original case: `/home/mise/.local/bin/entire` is a user named `mise`, not a mise install.
- An arbitrary project, fixture, backup, or copied tree containing `mise/installs/entire/...`.
- A path where `mise` is a directory name but not mise’s data directory.
- Prefix matching without component boundaries, e.g. treating `installs/entire-other` as `installs/entire`.
- The same class of failure applies to Homebrew: a user or directory named `homebrew`, or a non-Homebrew `Cellar/entire` tree.

**False negatives**

- Custom data directories via `MISE_DATA_DIR` or `XDG_DATA_HOME` that do not contain a literal `mise` component.
- A shim or wrapper script rather than a symlink that resolves into `installs/entire/...`.
- A non-resolving symlink or a hardlink/copy outside the install layout.
- Platform-specific data directories, such as Windows locations.
- Future or alternate layouts that still mean “mise manages this binary.”

The appeal of this heuristic is that it is cheap, local, and has no subprocess or metadata lifecycle. The problem is that it is correlational: the path resembles an install layout, but does not prove mise owns the running executable.

## Asking mise itself

The direct check would be something like:

```text
mise which entire
```

or `mise where entire` to get the install root, followed by comparing the result with the running executable after `filepath.EvalSymlinks` and ideally `os.SameFile`.

I would use that only when constructing the update notification, and only after the cheap heuristic is inconclusive. It should also require that `mise` is actually on `PATH`, run with a short timeout, suppress output, and cache the result. If the command fails, mise is absent, or the returned path does not match the current executable, fall back to curl.

The important caveat is that `mise which entire` reflects mise’s current configuration/cwd and selected version. It can return a different mise-managed Entire than the one currently running. That is why the path-identity comparison matters; merely succeeding at `mise which` is not proof.

Tradeoffs: strong evidence for mise-managed installs, including custom data dirs, but it adds a subprocess to a lightweight version check, depends on `PATH`, can be slow or surprising, and still needs a fallback. It also does not solve the Homebrew side.

## Recording the install method

The installer or package integration could write metadata such as “installed by mise” or “installed by Homebrew.”

**Advantages**

- Exact, fast, and offline.
- No path guessing or subprocess.
- Handles custom directories cleanly.
- Easy for new installs.

**Costs**

- Existing installs have no metadata, so the heuristic/fallback is still needed.
- The method can change after reinstall, upgrade, move, or copy.
- Install directories may be read-only.
- Multiple installations of Entire make “the install method” ambiguous.
- Homebrew/mise/installer integrations would all need to write and preserve the metadata.
- Stale metadata can be worse than a conservative fallback.

## Letting the user choose

The user could configure an update command, choose from a prompt, or select from brew/mise/curl options.

**Advantages**

- Handles custom and private installations.
- Avoids guessing and subprocess detection.
- Gives the user an explicit escape hatch.

**Costs**

- Adds friction to a simple update notification.
- Users may not know how they installed it.
- Configuration can become stale after changing install methods.
- Non-interactive usage needs a default anyway.
- If an arbitrary configured command is executed automatically, it becomes a security-sensitive setting.

## Where it landed

The chosen approach was anchored data-directory/known-prefix matching first, with a conservative component-layout fallback and curl as the final fallback. It deliberately avoided invoking mise, persisting install metadata, or prompting the user in this change.

The residual risks are the ones we saw later: arbitrary-user `.linuxbrew/bin/entire` remains `HOME`/environment-dependent, and the conventional `.local/share/mise/installs/entire/...` fallback is still a pattern—not proof that mise owns the binary.
