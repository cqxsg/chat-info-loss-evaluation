# DSH session adapter

[简体中文](README_zh.md) | English

[Session bundle format](#session-bundle-format) · [Content mapping](#content-mapping) · [Installation](#installation) · [Import and inspection](#import-and-inspection) · [Runtime checks](#runtime-checks)

The `native_sessions` array in the [data catalog](../../catalog.json) lists 90 native DSH session bundles. Each [evaluation sample](../../docs/cases.md#evaluation-samples) has one main session containing its history before the question. The [dsh-recollection comparison](../../docs/cases.md#dsh-recollection) adds two complete answer sessions per sample, one with the plugin disabled (`off`) and one with it enabled (`on`). DSH uses the events in each bundle to reconstruct the messages visible to the model and the history of tool declarations.

Importing an answer session restores the entire event sequence, including the final answer. The `input_boundary` field identifies the events used to reconstruct the [initial model input](../../docs/format.md#initial-model-input). This input can also be [exported separately](../../docs/execution.md#exporting-evaluation-data).

The [execution adapter](execution/README.md) runs new experiments in DSH. [Dataset construction](../../docs/construction.md#using-the-dsh-adapter) covers generating new histories.

## Session bundle format

The main session directory is named after the `history_id`. Answer session directories use the `run_id`. Paths inside a bundle are relative to its directory.

| File | Contents |
| --- | --- |
| `session.v4.jsonl` | UTF-8 file in DSH native session format v4. The first line contains the session header. Each subsequent line contains one event, in sequence order |
| `mapping.json` | Session identifiers, history boundaries, event mappings, structural records needed for loading, and attachment details |
| `attachments/<attachment_id>.bin` | Original bytes of a registered attachment |
| `export.json` | Format version, session ID, and the size in bytes and SHA-256 digest of every other file in the bundle |

The `mapping.json` file links session boundaries, events, and attachments.

| Field | Meaning |
| --- | --- |
| `format_version`, `session_id`, `history_id`, `role` | Format version, session ID, associated history, and session type |
| `history_end_exclusive` | End of the main history prefix, excluding the final synthetic marker used when loading |
| `records` | Mapping between generic event IDs (`event_id`) and native sequence numbers (`seq`) |
| `structural_records` | Structural events needed by the DSH loader, with their `seq` values and purposes |
| `input_boundary.end_exclusive` | End of the event prefix that includes the question and all context changes before the model begins answering |
| `input_boundary.question_event_id` | ID of the question event received in that run |
| `attachments` | Attachment identifiers, paths within the bundle, media types, sizes, and digests |
| `attachment_occurrences` | Native `seq`, `block_index`, `attachment_id`, and optional `alt` text for each attachment reference |

Native positions start at `0` and exclude the session header on the first line. Each native event appears exactly once in either `records` or `structural_records`. Structural purposes include `tool_configuration`, `lifecycle`, `compaction_boundary`, and `load_boundary`.

An answer session includes the complete parent history as a prefix. DSH reconstructs the initial model input from events with `seq < input_boundary.end_exclusive`. The `records` array links each generic `event_id` to the corresponding native `seq`.

Each DSH file block has one attachment reference and a registered resource. The [data schema](../../schemas/format.schema.json) specifies field constraints and reference rules.

## Content mapping

The `buildNativeCase()` function in [`tools/native-export.mjs`](tools/native-export.mjs) converts each sample and its two recorded runs into three native bundles. It uses the same content and public identifiers as the generic records. The export adds turn, step, and compaction boundaries so DSH can load the session and reconstruct the context. These structural events appear separately in `structural_records`.

| Record or field | Conversion |
| --- | --- |
| Session header | The `id` matches the bundle directory name. The export sets `createdAt: 0`, `isSeeded: false`, and `delegationDepth: 0`. It omits the source working directory and inherited event count |
| Messages and content blocks | Preserves roles, text, reasoning, tool calls and results, error flags, content sources, and model metadata. Message, call, and compaction identifiers use the public mappings |
| Internal provider state | Omits model replay state and reasoning signatures. Fields with the same names in message text or tool arguments retain their task-specific meaning |
| Attachments | Stores original bytes and converts references to DSH `file` blocks with a `sha256:` identifier, public filename, and size in bytes. The mapping retains reference positions and alternative text |
| `assistant/message.stream` | Empty array. The message content holds the complete output |
| `assistant/attempt` | Re-encodes valid partial output as ordered `chunk` and `block-end` records with timestamps set to zero. This includes incomplete tool arguments. Empty attempts are omitted and tools are never invoked during conversion |
| Summarization and pruning | Preserves summaries, selected message sets, and replacements. Remaps `shadowedSeqs`, `shadowedRange`, `surfaceOp`, and retained `sourceEventSeqs` |
| `request/header` | Preserves tool declarations, `provider`, `model`, `maxTokens`, and `reasoningEffort`. Consolidates duplicate declarations while retaining sequence resets and headers referenced by tool registration notices |
| `turn/*`, `step/*` | Identifies the turn and step for each message and tool interaction. Generated `turn/end` events use the reason `completed` |
| `compaction/start`, `compaction/end` | Paired boundaries for each active summary |
| `session/end-seed` | Deterministic end marker for loading, also added when restoring a history prefix |
| Timestamps and runtime controls | Events and synthetic streams use zero timestamps. The bundle omits raw transport data, usage, retries, permissions, budgets, and runtime telemetry |

The event records preserve empty system, developer, and assistant messages. DSH filters these empty messages when deriving the effective message sequence.

## Installation

The adapter requires Node.js 24.14.0 or later. [package.json](package.json) and [package-lock.json](package-lock.json) specify the DSH and Cordis dependencies. Run this command from the dataset root.

```sh
npm ci --prefix adapters/dsh --ignore-scripts --no-audit --no-fund
```

## Import and inspection

The `--import` mode of [session.mjs](tools/session.mjs) verifies file digests, event mappings, and native DSH session structure before writing the session to JSONL storage. The `--check` mode reopens the imported session, verifies metadata and events, and derives the effective messages. For answer sessions, it also reconstructs the initial model input. Both operations run without a model service.

```powershell
node adapters/dsh/tools/session.mjs --export adapters/dsh/sessions/swe-checkpoint-001 --store C:/recall-store --cwd C:/recall-workspace --import
node adapters/dsh/tools/session.mjs --export adapters/dsh/sessions/swe-checkpoint-001 --store C:/recall-store --cwd C:/recall-workspace --check
```

The `--export` argument points to the bundle directory. The `--store` and `--cwd` arguments give absolute paths to the destination store and session working directory. Use separate directories for the bundle, the store, and the session workspace. DSH records `--cwd` in the session metadata and creates the directory if needed. Paths in the original message text stay unchanged. The [environment tools](../../environments/README.md#restoring-a-workspace) restore task code and dependencies.

A store accepts repeated imports with identical session IDs, metadata, and contents. An import fails if an existing session with the same ID has different contents or a different working directory. Changing the working directory requires a new store. Run only one import at a time per store.

### Attachment restoration

Import copies registered attachments to `<store>/.recall-attachments/<session_id>/` and verifies their sizes and SHA-256 digests. Reopening a session rechecks the references. In [native-runtime.mjs](tools/native-runtime.mjs), `resolveStoredAttachment(store, sessionId, fileBlock.attachment)` resolves a DSH file reference and returns the verified bytes, media type, and local path.

## Runtime checks

`node tools/check.mjs` checks file digests, generic event mappings, parent history prefixes, and question boundaries. The `npm test --prefix adapters/dsh` suite also checks native DSH loading, effective messages, and the history of tool declarations.

### Runtime and plugin checks

Evaluation and construction share the [DSH runtime](construction/runtime.mjs). The `createRuntime({ root, configure, prompt, signal })` function calls `configure({ ctx, mount, signal })` to register model services, tools, and plugins. It returns `{ ctx, close, configured }`, where `configured` holds the value returned by the configuration callback.

The [smoke test](construction/smoke.mjs) uses scripted responses to check tool calls, retrieval after compaction, successful and failed terminal commands, timeout cleanup, persistence, and resumption in a new process. It runs on Windows x64 with Docker and the [recommended plugin](execution/README.md#loading-the-plugin).

The script starts a temporary container from a local Linux/amd64 image. The image needs Bash, Python 3, `sleep`, and `ps`, and must have no declared Docker volumes.

```powershell
node adapters/dsh/construction/smoke.mjs --image $fixtureImage --output C:/recall-runtime-check
```

The `$fixtureImage` variable holds the local image name. The script creates a new output directory and connects to Docker through `DOCKER_HOST` or the current Docker context. The container has networking and host directory mounts disabled, a read-only root filesystem, and a writable temporary directory. The script removes the container after the checks and retains `smoke.json`, logs, and test sessions.
