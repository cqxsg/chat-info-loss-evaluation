On the `windows` branch at `03e4e62`, the full suite reported:

```text
1 failed, 283 passed
```

The failure was `test_long_username_case_insensitive`; `anonymize_text("Hello Alice!", "alice", HASH)` left `"Alice"` intact. That was the branch’s case-insensitivity bug.

I had to run the main comparison twice because the first run was not actually testing main. DataClaw is installed editable and points at `/workspace/repo`, so the first invocation—using the bare `pytest` console entry point from the temporary main checkout—still imported the `windows` tree’s `dataclaw` package. That invalid run produced:

```text
6 failed, 284 passed
```

Those failures were main’s older tests running against the Windows-branch source, which exposed the import-path contamination.

The second invocation ran the main checkout with `python -m pytest` from that checkout, which puts the checkout ahead of the editable install on `sys.path` (I also verified the import path). That valid main run produced:

```text
290 passed
```

Before reporting the comparison, I checked the original `/workspace/repo` tree was still on `windows` at `03e4e62` and remained clean, so the temporary main checkout had not modified or moved the branch under review.
