When you showed me `C:\Users\example\.local\share\opencode\opencode.db`, I treated it as evidence that:

- `~/.local/share/opencode` is a **real Windows location** for at least your OpenCode installation/version, not merely a theoretical POSIX fallback.
- Removing that fallback or making `%LOCALAPPDATA%` the unconditional default could break an existing Windows setup.
- But it did **not** prove that this is the canonical or preferred location for other installations.

### Checks proposed before recommending a default

#### 1. Version and path resolver

- Run `opencode --version`.
- Inspect the source or documentation for that exact version.
- Determine whether Windows resolves data to:
  - `%LOCALAPPDATA%/opencode`
  - `%APPDATA%/opencode`
  - `~/.local/share/opencode`
  - some custom XDG-like path
- The observed home-store path suggested the existing assumption that Windows “commonly” uses `%LOCALAPPDATA%` might be wrong for your version.

#### 2. Override variables

- Verify that `OPENCODE_DATA_HOME` and `OPENCODE_HOME` are actually supported by the installed version. They may have been project-specific guesses rather than documented OpenCode variables.
- Check the precedence among those overrides, XDG, and the platform default.
- Confirm what happens if an override points to a missing directory, a file, or an invalid path.

#### 3. XDG behavior on Windows

Specifically test whether that OpenCode version honors `XDG_DATA_HOME` on Windows, and what it does when the variable is:

- unset
- set to a nonexistent path
- set to a relative path
- set to `C:\Users\example\.local\share`

Then compare that behavior with DataClaw’s current XDG-first ordering. If OpenCode ignores `XDG_DATA_HOME` on Windows, DataClaw could select a store OpenCode never uses.

#### 4. Controlled comparison of competing stores

- Create **synthetic** databases in both `%LOCALAPPDATA%/opencode` and `~/.local/share/opencode`.
- Do this in an isolated Windows profile, sandbox, or VM so no real OpenCode data is touched.
- Launch OpenCode and determine which database it actually opens and updates.
- Test both directions:
  - native store present, home store absent
  - home store present, native store absent
- Test both stores present, including an empty directory versus a populated database.

This was meant to establish precedence empirically, not infer it from Windows convention. The current code’s “first directory that exists” behavior was a known weakness: an empty `%LOCALAPPDATA%\opencode` could hide the populated home store.

#### 5. Migration and schema behavior

- Did OpenCode move storage locations between versions?
- Does it migrate the old database, copy it, or leave both behind?
- Are older and newer database schemas both parseable by DataClaw?
- If two stores contain different or disjoint sessions, selecting one silently loses data.

That last case matters because a clean precedence rule is unsafe if migration leaves multiple valid stores with different histories.

#### 6. What counts as an “active” store

A database file is stronger evidence than an empty directory, but mere existence still does not prove it is active. It could be:

- the current store for the installed version
- a leftover from an older version
- one of several stores created under different environments

I proposed checking whether `opencode.db-wal`, `opencode.db-shm`, or another storage directory should influence selection, and warned against using newest mtime alone unless OpenCode itself uses that rule. “Active” should mean OpenCode demonstrably opens or writes that store.

### Recommended sequence at that point

1. **Keep the home fallback.**
2. **Safe hardening:** prefer a candidate containing `opencode.db` over one that merely exists. This prevents an empty native directory from masking a populated home store.
3. **Do not choose a universal default yet.** Base the decision on the version-specific resolver and a controlled both-locations test.
4. If OpenCode’s path logic differs by release, either detect the version and choose accordingly, or scan all plausible stores and clearly surface which one DataClaw selected.

In short: your database proved the fallback was necessary, but not that it should be first, last, or the sole default for other installations.
