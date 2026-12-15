Before touching code, you asked for a **review-only options analysis**:

> “Please don’t change anything yet—can you outline how you’d distinguish a real mise install from a home-directory path, and what other approaches we could use instead? I’m interested in the options and tradeoffs at this point.”

So the requested deliverable was not an implementation—it was an explanation of possible detection strategies and their tradeoffs. No code was changed at that point.

## Short component-pattern heuristic

The alternative was to require a sequence such as:

```text
/mise/installs/entire/<version>/...
```

That fixes `/home/mise/.local/bin/entire` because the component after `mise` is `.local`, not `installs`.

It can still be wrong in both directions:

- **False positive:** an unrelated tree such as `/home/mise/installs/entire/...`—for example, a user or project directory that happens to look like a mise install. The shape is evidence, not proof, of provenance.
- **False negative:** a real mise install using a custom `MISE_DATA_DIR` whose path does not contain a literal `mise` component, such as `/opt/tools/installs/entire/...`. The heuristic would miss it.

The recommended path-only approach was therefore stronger: anchor to the actual mise data directories and check `<data-dir>/installs/entire` using containment, with the component pattern only as a possible secondary signal.

## Asking mise itself

The approach was:

```bash
mise which entire
```

Compare the returned path with the running executable using canonical paths or `os.SameFile`.

**When:** only as an optional confirmation in ambiguous cases, not as the default notification path.

**Tradeoffs:**

- Requires spawning a subprocess during version checking.
- Needs timeout, error handling, and the same `PATH`/environment the user would have.
- Can be slow.
- Multiple installed versions or complex mise configuration may make the result ambiguous.
- `mise which` may resolve configuration in ways you do not want to trigger from a notification path.

It offers higher confidence than path guessing, but is too heavy and failure-prone to be the primary hot-path check.

## Recording the install method

The most reliable conceptual fix: persist provenance at install time—metadata, a marker, or installer cooperation—so the binary knows how it was installed rather than inferring it from its path.

**Tradeoffs:**

- Requires cooperation from the installer, package manager, or a wrapper.
- The same binary is distributed through Homebrew, mise, curl, Go, and manual copies, so provenance is not naturally compiled in.
- Adds state that can become stale if the binary is moved or copied.
- It is the right long-term answer when certainty is required, but not a small local fix.

## Letting the user choose

Options included:

- A neutral “update using the method you installed Entire with” message plus documentation.
- Listing all common update commands.
- Supporting an explicit override such as `ENTIRE_UPDATE_COMMAND`.
- Showing `mise upgrade entire` only after a high-confidence check.

**Tradeoffs:**

- Eliminates false positives and avoids making an incorrect claim.
- Less helpful than a tailored one-line command.
- A neutral fallback combined with the anchored data-directory check was considered a reasonable balance between accuracy and usefulness.
