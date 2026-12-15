The resolver constructed this path:

```text
/home/alice/.gemini/tmp/-home-alice-code-my-app/chats
```

That came from:

```text
HOME=/home/alice
repo=/home/alice/code/my-app
SanitizePathForGemini(repo)=-home-alice-code-my-app
```

So it was `<home>/.gemini/tmp/<sanitized-repo>/chats` — a flattened repo path, not a real Gemini `projectHash`.

## What the first “fallback” and “matched” lines actually showed

The first probe printed:

```text
fallback file: /home/alice/.gemini/tmp/-home-alice-code-my-app/chats/0544a0f5-46a6-41b3-a89c-e7804df731b8.json
matched file:  /home/alice/.gemini/tmp/-home-alice-code-my-app/chats/0544a0f5-46a6-41b3-a89c-e7804df731b8.json
```

Both lines were the **fallback path**. They were identical because the attempted Gemini-style file:

```text
session-2026-02-10T09-19-0544a0f5.json
```

was never actually created. The probe ignored the `MkdirAll`/`WriteFile` errors, so `filepath.Glob("session-*-0544a0f5.json")` found nothing and `ResolveSessionFile` returned its default:

```text
<sessionDir>/<full-agent-session-id>.json
```

The “matched” label was therefore false evidence. Seeing the same path twice did not prove a glob match; both calls took the fallback branch.

## What the file/glob diagnostic established

The follow-up diagnostic showed:

```text
ls: cannot access '/home/alice/.gemini/tmp/-home-alice-code-my-app/chats': No such file or directory
write err: open .../session-2026-02-10T09-19-0544a0f5.json: no such file or directory
matches: [] err: <nil>
resolve: .../0544a0f5-46a6-41b3-a89c-e7804df731b8.json
```

That established three things:

1. The directory did not exist, so the native-name file was never written.
2. The glob itself succeeded — `err: <nil>` — but matched zero files: `matches: []`.
3. The resolver still returned the fallback filename. That is exactly what a no-match fallback looks like, and it is indistinguishable from the earlier “matched” line.

## What the permissions check established

The separate check showed:

```text
uid=1001(agent) gid=1001(agent)
drwxr-xr-x 1 root root ... /home
mkdir: cannot create directory ‘/home/alice’: Permission denied
```

So `/home/alice` did not exist, `/home` was owned by root, and the test user could not create Alice’s home. The failed write was an environment/permissions problem, not a resolver or glob bug. The first probe had never set up the fixture it claimed to test.

## What changed for the rerun

The rerun kept the same fictional repo path — `/home/alice/code/my-app` — so the sanitized Gemini directory stayed `-home-alice-code-my-app`, but moved the home to a writable location:

```go
home := "/tmp/gemini-home-sample"
os.RemoveAll(home)
os.Setenv("HOME", home)
os.Unsetenv("ENTIRE_TEST_GEMINI_PROJECT_DIR")
```

It then created the session directory properly, checked the error, and wrote the native Gemini-style file:

```text
/tmp/gemini-home-sample/.gemini/tmp/-home-alice-code-my-app/chats/session-2026-02-10T09-19-0544a0f5.json
```

## The concrete match that demonstrated discovery

The rerun produced:

```text
session dir:   /tmp/gemini-home-sample/.gemini/tmp/-home-alice-code-my-app/chats
fallback:      /tmp/gemini-home-sample/.gemini/tmp/-home-alice-code-my-app/chats/session-2026-02-10T09-19-0544a0f5.json
matched:       /tmp/gemini-home-sample/.gemini/tmp/-home-alice-code-my-app/chats/session-2026-02-10T09-19-0544a0f5.json
expected glob: /tmp/gemini-home-sample/.gemini/tmp/-home-alice-code-my-app/chats/session-*-0544a0f5.json
sanitized:     -home-alice-code-my-app
```

The decisive fact is the returned **filename**:

```text
session-2026-02-10T09-19-0544a0f5.json
```

It is not the fallback:

```text
0544a0f5-46a6-41b3-a89c-e7804df731b8.json
```

That proves `session-*-0544a0f5.json` actually matched and `ResolveSessionFile` returned the discovered Gemini-native file. One caveat: in the rerun, the line labeled `fallback:` was also passed the already-populated directory, so it too returned the matched native name. The real proof was the native-name shape plus the earlier `matches: []` control, not the “fallback” label itself.
