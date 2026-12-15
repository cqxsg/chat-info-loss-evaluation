**Release constraint**

The first version was deliberately constrained by the release process: the maintenance release candidate had already been handed off to downstream validation. Changing `WriteCommittedOptions` would have required repeating that sign-off. So at that point I had to keep the existing writer API and on-disk metadata format unchanged, avoid directly rewriting Git metadata, and instead exercise timestamp ordering through the real restore path using the existing writer. The maintenance backport was separate work.

**How timestamps were generated**

- **Used:** real checkpoint writes through the existing writer, allowing `time.Now().UTC()` to populate `CreatedAt`, with waiting only to ensure consecutive fixture timestamps were separated.
- **Ruled out then:** adding a writer timestamp option or clock injection — it would have changed the writer options and invalidated the maintenance RC sign-off.
- **Ruled out:** directly rewriting metadata JSON or Git timestamps — explicitly disallowed and would have bypassed the real writer.
- **Ruled out:** synthetic timestamps in a sort-helper test — the earlier test did not exercise the actual restore path. The replacement test used `resumeMultipleCheckpoints` with real checkpoint metadata.

**Persisted precision**

I checked the writer and serialization rather than assuming: `CommittedMetadata.CreatedAt` is a `time.Time` marshaled through standard JSON (`encoding/json`), which uses `RFC3339Nano`. The persisted value therefore has **nanosecond precision**, up to nine fractional digits — not whole seconds or milliseconds. The tests verified that the timestamp read back from the metadata tree matched the timestamp recorded by the writer.

**The wait**

The wait’s purpose was to ensure the wall clock had advanced strictly past the previously persisted `CreatedAt`, so the next real writer call would necessarily record a later timestamp at the stored resolution. I no longer have the removed temporary helper’s exact polling interval and maximum deadline reliably in context, so I don’t want to invent those constants. Those waits were temporary scaffolding for that first version.

**What the user specified vs. what I chose/verified**

You specified:

- the maintenance-RC/sign-off constraint;
- keeping the existing writer options;
- using the real restore path rather than a helper sort test;
- using existing-writer checkpoints plus waits at the actual persisted precision;
- checking the precision instead of assuming a small sleep sufficed;
- not rewriting Git metadata;
- keeping public restore interfaces and on-disk metadata unchanged.

I chose/verified:

- the real-writer fixture strategy and where waits were inserted;
- that `WriteCommitted` used `time.Now().UTC()` and that persistence was JSON/RFC3339Nano, hence nanosecond precision;
- the restore-path coverage and assertion that the newest transcript wins.

**What changed later**

The release plan for `main` changed: its candidate was going to be rebuilt and revalidated, so the earlier restriction on changing writer options no longer applied on `main`.

The tests then changed to:

- add an optional `CreatedAt time.Time` to `WriteCommittedOptions`, with zero preserving the existing `time.Now().UTC()` behavior;
- write fixtures with fixed `olderCreatedAt` and `newerCreatedAt` values through the real writer;
- verify those timestamps round-trip through metadata;
- remove the wall-clock waits that existed only to separate fixture times.

What still had to hold:

- `resumeMultipleCheckpoints` restores checkpoints oldest-first so the newest session data wins on disk;
- both chronological and reverse-chronological trailer orders produce the same newest transcript;
- equal timestamps remain order-independent with deterministic checkpoint-ID tie-breaking;
- session deduplication behavior is preserved;
- the public restore interfaces and on-disk metadata format remain unchanged;
- the work stays on `main`, with the maintenance backport remaining separate.
