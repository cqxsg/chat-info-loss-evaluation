The key point was that your database proved **one installation had used** `C:\Users\example\.local\share\opencode\opencode.db`. It did **not** prove that this was OpenCode’s Windows default, nor which store OpenCode would choose for a clean install or when multiple stores exist. So I treated the current search order as a compatibility heuristic, not a validated default.

### 1. Version and overrides to verify

Before recommending a default, we needed to establish the behavior for:

- **The exact OpenCode version** that produced your database.
- **At least one clean installation of that same version** on Windows.
- **A current/newer release**, if the storage logic changed between versions.
- **The install method** — npm/Bun/standalone builds can resolve data directories differently.

For each version, verify which of these are actually honored by OpenCode itself, not just by DataClaw:

- `OPENCODE_DATA_HOME`
- `OPENCODE_HOME`
- `XDG_DATA_HOME`
- `%LOCALAPPDATA%`
- `%APPDATA%`
- `HOME` / `USERPROFILE` for the `~/.local/share/opencode` fallback

Specific questions:

- Does `OPENCODE_DATA_HOME` mean the data directory itself, or a parent/home directory?
- Is `OPENCODE_HOME` a real OpenCode variable, and if so, what does it point to?
- Which override wins when two are set?
- Are empty, relative, or trailing-separator values treated as unset or as valid paths?
- Does OpenCode honor `XDG_DATA_HOME` on Windows, or only on POSIX?
- Is `%LOCALAPPDATA%\opencode` the primary Windows location, or is it merely checked after the home store?
- Does `%APPDATA%\opencode` have any role, or was that only a defensive DataClaw candidate?

The verification must be done by launching OpenCode and observing where it **creates or updates** its database, not by reading documentation or inferring from an existing file.

### 2. Controlled comparison of competing stores

The useful test is a one-variable-at-a-time comparison on a disposable Windows profile, using copies or synthetic databases — never the real user store.

Proposed matrix:

1. **All candidate stores absent**  
   Start OpenCode, create one unique session, and record which path gets `opencode.db`. This establishes the clean-install default.

2. **Only one candidate populated**  
   Put a database with a unique sentinel session in `%LOCALAPPDATA%\opencode`, then repeat with only `%APPDATA%\opencode`, then only `~/.local/share/opencode`. See which database OpenCode reads or writes.

3. **Empty vs populated stores**  
   Test an empty `%LOCALAPPDATA%\opencode` alongside a populated home store. Then reverse it. This specifically checks whether an empty directory shadows real data.

4. **Both stores populated**  
   Give each store a distinct sentinel session ID. After launching OpenCode and creating another session, check which database gained the row. This resolves the case DataClaw currently handles only by candidate order.

The comparison should use the same OpenCode version, clean environment, same operation, and fresh processes. Record:

- Which database file is opened
- Which database is modified
- New session IDs and `time_updated` values
- Whether the other database is copied, migrated, or left untouched
- Whether `-wal` / `-shm` files appear in one store

### 3. XDG cases

We needed a matrix rather than assuming XDG behavior:

- Windows, `XDG_DATA_HOME` unset, `%LOCALAPPDATA%` and `%APPDATA%` set
- Windows, `XDG_DATA_HOME` set to an absolute path
- Windows, `XDG_DATA_HOME` set but the directory is absent
- Windows, `XDG_DATA_HOME` set and populated
- Windows, `XDG_DATA_HOME` set to an empty string
- Windows, `XDG_DATA_HOME` set to a relative path
- Windows, XDG store populated while `%LOCALAPPDATA%` is also populated
- POSIX, `XDG_DATA_HOME` unset → expected `~/.local/share/opencode`
- POSIX, `XDG_DATA_HOME` set → expected `$XDG_DATA_HOME/opencode`

The key unresolved question was whether XDG is genuinely honored on Windows and, if so, whether it outranks `%LOCALAPPDATA%`. The current DataClaw order puts XDG first; that order needed confirmation against OpenCode’s actual behavior.

### 4. How migration or activity can mislead

An existing database is not proof of the active default because:

- **Migration:** a newer OpenCode may copy or migrate the old home database to `%LOCALAPPDATA%`, leaving the old database behind. Both stores then look valid.
- **Copies and backups:** a populated home database may be a manual copy, restored backup, or artifact from an older install.
- **Multiple installations:** different OpenCode builds can maintain separate stores.
- **Reads vs writes:** launching an older version may read the home database without making it the current default.
- **Timestamps:** file `mtime` and session `time_updated` can change through migration, backup/restore, WAL checkpoints, antivirus, or simply opening the app. Recent timestamps do not prove recent user activity.
- **Partial migration:** a new store may contain only some sessions while the old store still holds history. Preferring the wrong populated store can silently omit recent sessions.

The strongest evidence is a **fresh sentinel-session test**: after establishing a clean environment, create one unique session and observe which database gains the corresponding row. That distinguishes “exists” and “was active at some point” from “is the current active store.”

### Recommendation threshold

A defensible default for other installations requires:

- A clean-profile test showing where a fresh install creates its database.
- A version-range check showing whether that changed.
- Verified override precedence.
- Verified XDG behavior on Windows.
- A documented answer for the two-populated-store case.

Until those checks are done, the safe position is: **search all known locations, prefer a store containing a database over an empty directory, and retain the home-store fallback for legacy installs** — but do not advertise `%LOCALAPPDATA%\opencode` as the universal Windows default merely because one Windows database exists elsewhere.
