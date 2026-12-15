# Evaluation environments

[简体中文](README_zh.md) | English

[Environment components](#environment-components) · [Preparing resources](#preparing-resources) · [Restoring a workspace](#restoring-a-workspace) · [Verifying environments](#verifying-environments) · [Third-party sources](THIRD_PARTY.md)

## Environment components

Each software development task builds on a SWE-Together environment with a code repository, runtime dependencies, and development tools. The coding assistant reads and edits files, builds the project, and runs tests in a Linux/amd64 container. Each task uses a pinned Docker image. Workspace snapshots capture file changes relative to the task baseline and record the Git state.

When generating a new conversation, the assistant starts from the task baseline. An evaluation on an existing history can restore the workspace as it stood before the question, including the code and configuration produced in earlier turns. Snapshots taken after the answer show which files changed during the evaluation.

The [task index](../construction/recipes/index.json) links histories to task environments through `history_id` and `task_id`. The [cases.json](cases.json) file records each task's baseline, image, build settings, and workspace snapshots.

Conversation histories, context changes, and recorded answers can be analyzed directly from the [dataset](../docs/format.md) without setting up a task environment.

## Preparing resources

Restoration uses upstream task materials, image build dependencies, and workspace snapshots. The [acquisitions.json](acquisitions.json) file lists download sources, versions, and checksums for the upstream materials and build dependencies.

The workspace snapshot archive `recall-workspaces.zip` is distributed with the GitHub release for the corresponding dataset version. The [resources.json](resources.json) file lists the sizes in bytes and SHA-256 digests of the archive and its members.

The [preparation tool](prepare.py) downloads the selected task materials and build dependencies, verifies files, extracts the snapshot archive, and generates task configurations in a new resource directory. It requires Python 3.10 or later. Workspace restoration and verification also require Docker with support for Linux/amd64 containers.

All commands on this page run from the dataset root.

```sh
python environments/prepare.py --bundle /path/to/recall-workspaces.zip --output ../recall-prepared
```

The tool prepares all tasks by default. Repeating `--task` selects a subset. The tool verifies and extracts the entire shared snapshot archive in either case. For offline preparation, `--offline` and `--cache` reuse downloads from an existing resource directory. The `--sources-only` option fetches upstream materials without requiring `--bundle`.

## Restoring a workspace

### Workspace snapshots

The [restoration tool](portable_restore.py) reads a task configuration from the resource directory and restores files and Git state for the selected stage in a container. The `--purpose` option selects a snapshot through `bindings` in `cases.json`. The `--source` option selects a source ID directly.

| `--purpose` | Workspace files | Default Git state | Use |
| --- | --- | --- | --- |
| `baseline` | Initial task files | Task baseline | Generate a new multi-turn conversation |
| `history` | Files at the end of the main history | Recorded snapshot | Inspect the implementation produced during the conversation |
| `question-off`, `question-on` | Files before the question | Fixed at the task baseline | Run an evaluation from the workspace at question time |
| `result-off`, `result-on` | Files after the answer under the selected condition | Recorded snapshot | Inspect code changes made while answering |

In the [dsh-recollection comparison](../docs/cases.md#dsh-recollection), `off` and `on` indicate that the plugin was disabled or enabled, respectively. For each task, `question-off` and `question-on` use the same workspace snapshot.

The following command restores the workspace for `dataclaw-anonymizer-tests` at the end of its main history.

```sh
python environments/portable_restore.py dataclaw-anonymizer-tests --root ../recall-prepared --purpose history
```

### Restoring Git state

For a workspace at the end of the main history or after an answer, the default `--task-git` mode restores the files, Git commit, index, and refs recorded in the snapshot. The `--baseline-git` option applies file changes to the task baseline while retaining the initial Git state.

Workspaces restored to the point before the question always use the baseline Git state. The assistant can read files modified in earlier turns while `HEAD`, the index, and refs remain at the task's starting point.

### Container runtime

The restoration tool locates upstream images by digest and pulls missing images automatically. Tasks that require an additional build use the bundled Dockerfile and verified dependencies. Offline restoration (`--offline`) uses local images and disables networking during builds.

Task containers run with networking disabled and no host directory mounts. Snapshots cover the task working directory. External build inputs are verified separately against the task configuration.

When run independently, the restoration tool returns a JSON object with the container name, working directory, snapshot ID, image, Git commit, and content digests. After use, run `docker rm -f CONTAINER_NAME`, replacing `CONTAINER_NAME` with the value of `container` in the JSON output. The [DSH execution adapter](../adapters/dsh/execution/README.md#restoring-the-code-workspace) and [construction adapter](../docs/construction.md#using-the-dsh-adapter) manage container creation and cleanup automatically.

## Verifying environments

The restoration tool checks the task baseline, file additions, deletions and modifications, permissions, symbolic links, and Git data. The [batch verification tool](verify.py) restores selected snapshots in temporary containers using both baseline and recorded Git state. It checks commits, content digests, and container isolation settings. It writes one JSON report per task and removes the temporary containers after verification.

```sh
python environments/verify.py --root ../recall-prepared --output ../recall-receipts
```

By default, verification covers all tasks and snapshots in the resource directory. To verify a subset of snapshots, use `--jobs PATH`. The JSON file at `PATH` maps task IDs to arrays of snapshot IDs.
