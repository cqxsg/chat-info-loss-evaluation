### Initial `windows` branch suite

The branch was not green before the anonymizer fix:

```text
1 failed, 283 passed in 0.63s
```

The failure was `test_long_username_case_insensitive` in [test_anonymizer.py](/workspace/repo/tests/test_anonymizer.py):

```text
anonymize_text("Hello Alice!", "alice", HASH)
expected: "Alice" not in result
actual:   "Hello Alice!"
```

That was the real case-sensitivity/boundary bug in the Windows branch, not a test-environment issue.

### Why the `main` comparison ran twice

The first attempt created a temporary detached worktree for `main` at `3c09914` and ran:

```bash
cd "$tmp/main" && pytest -q
```

It produced:

```text
6 failed, 284 passed in 0.61s
```

The failures were main’s existing prefix-stripping and `_replace_username` case tests:

- `TestAnonymizePath::test_documents_prefix_stripped`
- `TestAnonymizePath::test_downloads_prefix_stripped`
- `TestAnonymizePath::test_desktop_prefix_stripped`
- `TestAnonymizePath::test_bare_home_hashed`
- `TestAnonymizePath::test_linux_home_path`
- `TestReplaceUsername::test_case_insensitive`

That result was misleading. The `dataclaw` editable install resolves to `/workspace/repo`, so the first run used main’s test files but imported the **Windows branch implementation** from the editable checkout rather than the worktree’s `main` source. The failure output confirmed this: it showed branch-style output such as `/Users/user_abc12345/...`, not main’s prefix-stripped paths.

The comparison was therefore rerun with the worktree explicitly first on `PYTHONPATH` and the same interpreter:

```bash
cd "$tmp/main" && PYTHONPATH="$tmp/main" python -m pytest -q
```

Result:

```text
290 passed in 0.60s
```

So the corrected `main` baseline was green: **290 passed**.

### Checks on the original tree before reporting

Before reporting the comparison, I confirmed:

- No files had been edited; the working tree was clean.
- The original checkout was still the `windows` branch, not the temporary worktree.
- `git diff main --stat` showed only [anonymizer.py](/workspace/repo/dataclaw/anonymizer.py) and [test_anonymizer.py](/workspace/repo/tests/test_anonymizer.py) changed.
- The branch suite still showed **283 passed, 1 failed**.
- The corrected main baseline was **290 passed**.
- The temporary worktree had been removed, leaving the original tree untouched.

The temporary worktree runs were bookkeeping only; the real branch result was the single `test_long_username_case_insensitive` failure.
