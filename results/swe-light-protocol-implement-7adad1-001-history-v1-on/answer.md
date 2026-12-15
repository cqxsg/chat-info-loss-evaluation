## What we did right after the rollback

First we checked the working tree directly:

```bash
git diff --stat
git status --short <the five ATA call-site files>
```

`git diff --stat` showed only 7 tracked files changed:

```text
7 files changed, 230 insertions(+), 10 deletions(-)
```

The five existing call-site files produced **empty status output**, meaning their flag edits were fully reverted. Overall `git status` showed those 7 modified tracked files plus two untracked new files:

```text
?? .../d10_token_accounts/single_ata_non_idempotent.rs
?? .../tests/d10_ata_idempotent_test.rs
```

## Unrestricted Rust search

Command:

```bash
grep -rn "associated_token::idempotent" sdk-tests/ --include=*.rs
```

It returned four hits, all in the two new files and **all doc comments**:

```text
d10_ata_idempotent_test.rs:1://! Integration tests for the `associated_token::idempotent` flag.
d10_ata_idempotent_test.rs:4://! `associated_token::idempotent` flag is omitted from `#[light_account(init, ...)]`.
single_ata_non_idempotent.rs:4://! for strict (non-idempotent) ATA creation. Since the `associated_token::idempotent`
single_ata_non_idempotent.rs:18:/// Tests strict ATA creation (no `associated_token::idempotent` flag).
```

So the unrestricted search found **no actual ATA attribute** carrying the flag in either new file. It only found prose describing the flag.

## Tracked-only search

Command:

```bash
git grep -n "associated_token::idempotent" -- sdk-tests/
```

Result:

```text
=== tracked files under sdk-tests/ ===
(no tracked hits)
```

This was expected because both new files were still untracked. The important conclusion: **no tracked ATA file under `sdk-tests/` contained the flag**, and the only textual occurrences were the untracked doc comments above.

## Tracked diff

`git diff --name-only` listed exactly:

```text
sdk-libs/account/src/lib.rs
sdk-libs/macros/src/light_pdas/accounts/derive.rs
sdk-libs/macros/src/light_pdas/accounts/light_account.rs
sdk-libs/macros/src/light_pdas/accounts/token.rs
sdk-libs/macros/src/light_pdas/light_account_keywords.rs
sdk-tests/csdk-anchor-full-derived-test/src/instructions/d10_token_accounts/mod.rs
sdk-tests/csdk-anchor-full-derived-test/src/lib.rs
```

None of the five original ATA call-site files appears. That told us the rollback had removed **all five** flag additions, while leaving the macro parsing/codegen, docs, and new-instruction registration in place. The two new files were absent from `git diff` because they were untracked, not because they were unchanged.

## Strict declaration

The new instruction’s actual attribute was flag-free at that point:

```rust
#[light_account(init,
    associated_token::authority = d10_non_idem_ata_owner,
    associated_token::mint = d10_non_idem_ata_mint)]
```

So `D10SingleAtaNonIdempotent` was deliberately strict — the rollback had not accidentally stripped something from it, and its own declaration did not carry the flag.

## Conclusion at that point

Together:

- unrestricted search → only comments in the two new files;
- tracked-only search → no hits at all;
- tracked diff → none of the five existing call sites modified anymore;
- strict declaration → no flag on the new strict instruction;

meant **no ATA attribute anywhere in `sdk-tests/` carried `associated_token::idempotent`**. The rollback scope was exactly the five pre-existing annotations. No further revert was needed.

Later, the exception added the flag back to just `D10SingleAta`. The current file reflects that later change; the check above was performed before it.
