At that point the verification had to distinguish **actual annotations** from **doc-comment mentions**, and tracked files from untracked new files.

## 1. Unrestricted Rust search

We searched all Rust files, including untracked ones:

```bash
grep -rn "associated_token::idempotent" --include='*.rs' sdk-tests/
```

It found four lines, all in the two new files, and all comments:

- [d10_ata_idempotent_test.rs:1](sdk-tests/csdk-anchor-full-derived-test/tests/d10_ata_idempotent_test.rs:1) — module doc: “Integration tests for the `associated_token::idempotent` flag.”
- [d10_ata_idempotent_test.rs:4](sdk-tests/csdk-anchor-full-derived-test/tests/d10_ata_idempotent_test.rs:4) — doc: flag omitted from `#[light_account(init, ...)]`.
- [single_ata_non_idempotent.rs:4](sdk-tests/csdk-anchor-full-derived-test/src/instructions/d10_token_accounts/single_ata_non_idempotent.rs:4) — doc saying the flag is absent.
- [single_ata_non_idempotent.rs:18](sdk-tests/csdk-anchor-full-derived-test/src/instructions/d10_token_accounts/single_ata_non_idempotent.rs:18) — doc: “Tests strict ATA creation (no `associated_token::idempotent` flag).”

There were **no hits in any actual `#[light_account(...)]` annotation**, and at that point there was also no hit in `single_ata.rs` because its exception had not yet been approved/restored.

## 2. Tracked-only search

The tracked-only search:

```bash
git grep -n "associated_token::idempotent" -- 'sdk-tests/**/*.rs'
```

returned **no matches** — exit status `1`.

That was the important cross-check:

- The two files containing the phrase were **untracked** (`??` in `git status`), so `git grep` did not inspect them.
- All tracked ATA annotations had been rolled back, so none of them contained the flag.

In other words, the unrestricted search was seeing only new-file documentation; the tracked source was clean.

## 3. Tracked diff and strict declaration

The tracked diff under `sdk-tests/` contained no ATA-annotation flag additions. At that stage it only carried the wiring for the new instruction — registration in `mod.rs` and handler/import wiring in `lib.rs` — while the two new files remained untracked. The five original ATA call sites showed no flag changes.

Then we inspected the strict declaration directly. `D10SingleAtaNonIdempotent` had only:

```rust
#[light_account(init,
    associated_token::authority = d10_non_idem_ata_owner,
    associated_token::mint = d10_non_idem_ata_mint)]
pub d10_non_idem_ata: UncheckedAccount<'info>,
```

at [single_ata_non_idempotent.rs:33-35](sdk-tests/csdk-anchor-full-derived-test/src/instructions/d10_token_accounts/single_ata_non_idempotent.rs:33). No `associated_token::idempotent`.

## What this established

The rollback was **complete for tracked, pre-existing ATA annotations**: every original call site was clean, and the only remaining textual mentions were comments in the two new untracked files. The strict declaration confirmed that `D10SingleAtaNonIdempotent` was genuinely strict, so the comments at lines 4 and 18 were accurate rather than masking a leftover flag.

The later `D10SingleAta` change was a separate, explicitly approved exception, not a remnant of the rollback.
