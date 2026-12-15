# Execution API

[简体中文](execution_api_zh.md) | English

[Configuration](#configuration) · [Execution context](#execution-context) · [Input files](#input-files) · [Command interface](#command-interface) · [Module interface](#module-interface) · [Check interface](#check-interface) · [Run status](#run-status) · [Cancellation and cleanup](#cancellation-and-cleanup)

[Evaluation](execution.md) and [history construction](construction.md) share a runner. The task type determines the input files. Executors and checks share the same calling conventions and run record format.

## Configuration

Run configurations for both evaluation and construction are JSON objects.

| Applies to | Required fields | Optional fields |
| --- | --- | --- |
| Both | Format version `format_version: 1`, experiment name `condition` (a nonempty string), and `executor` | The `metadata` object describes the experiment. The `checks` array declares [runtime checks](#check-interface) |
| Evaluation | `probe_id` selects the question | The `input` object selects the [evaluation inputs](#evaluation-inputs). If omitted, it defaults to `{"kind": "history"}` |
| Construction | `history_id` identifies the history and `recipe` points to the [task materials](#construction-inputs) | `resume` points to a parent run directory |

The executor and each check specify exactly one of `command` and `module`. Each check also has an `id`, a `stage`, and an `on_failure` policy.

| Setting | Contract |
| --- | --- |
| `command` | Nonempty string array with the program first, followed by its arguments. The process inherits the current environment and uses PATH for program lookup. Commands that need a shell invoke it explicitly |
| `cwd` | Working directory for commands only. Defaults to the directory containing the configuration file |
| `module` | Accepts relative paths starting with `./` or `../`, absolute paths, file URLs, and package names |
| `parameters` | Optional JSON object passed unchanged to the executor or check |
| `timeout_ms` | Integer milliseconds up to `2147483647`. Executors default to `0` for no time limit. Checks default to `30000` with a minimum of `1` |

Relative paths in `cwd`, `module`, `recipe`, and `resume` resolve against the directory containing the configuration file. The runner creates a new output directory for each run, separate from the dataset and any parent run directory.

## Execution context

Commands receive a JSON object on standard input. Modules receive the same context as a function argument.

| Field | Contents |
| --- | --- |
| `format_version` | Context format version, currently `1` |
| `run_id`, `condition` | Run identifier and experiment name |
| `probe_id` | Question identifier for an evaluation |
| `history_id`, `kind` | History identifier and the fixed value `kind: "construction"` for construction |
| `metadata` | Experiment metadata from the run configuration |
| `parameters` | Custom parameters for the current executor or check |
| `input_dir`, `output_dir` | Absolute paths to the input directory and result subdirectory |
| `config_dir` | Absolute path to the directory containing the configuration file |
| `run` | Snapshot of the current run record, including input sources and file digests |

## Input files

### Evaluation inputs

`tools/run.mjs` and `tools/prepare-input.mjs` share the following input format.

| File | Contents |
| --- | --- |
| `probe.json` | `format_version`, `probe_id`, `history_id`, `question`, `history_end_exclusive`, `selection`, and `attachments` |
| `history.jsonl` | Events before the evaluation question, including messages, tool calls and results, summaries, and pruning records. Present in `history` mode or when the run includes a separate history |
| `context.json` | Present only in `context` mode. Its sole field, `messages`, lists the messages before the question in order. Each entry contains `role`, `origin`, `content`, and, where applicable, `tool_call_id` and `is_error`. The dataset's `source` mapping stays on the host |
| `recorded-input.json` | In `recorded` mode, the `messages`, `tools`, `tool_history`, and `model` fields from the [initial model input](format.md#initial-model-input) |
| `attachments/` | Files referenced by the selected material, with paths listed in `probe.json` |

The `selection` field in `probe.json` stores the normalized `input` configuration. In `history` and `context` modes, `input` contains only `kind`. The `question` field in `probe.json` supplies the question text. The `context` export includes only attachments referenced by the visible messages.

In `recorded` mode, `input.condition` selects the initial model input from an existing run. The `messages` array already contains the question. The `input.include_history` option defaults to `false`. Setting it to `true` adds the complete history before the question as `history.jsonl`.

The available runs come from the [dsh-recollection comparison](cases.md#dsh-recollection). The supported values of `input.condition` are `off` and `on`. The `tools/load.mjs` command has a separate [export format for the plugin comparison](execution.md#inputs-for-the-plugin-comparison).

### Construction inputs

| File | Contents |
| --- | --- |
| `construction.json` | Recipe selected by the run configuration, including the initial request, target turn count, and task materials used by the construction program |
| `resume.json` | Present when resuming. The `parent` field contains the absolute path to the parent run directory |
| `parent/` | Parent run records, workspace, and custom state copied by DSH during preparation for resumption |

A [task recipe](construction.md#task-sources-and-recipes) contains the format version `format_version: 1`, history identifier `history_id`, initial request `instruction`, and target turn count `target_turns`. The `history_id` matches the run configuration. The `instruction` is a nonempty string, and `target_turns` is a positive integer.

The optional `simulator.stages` array schedules new material for specific turns. Each `targetTurn` falls between `2` and `target_turns` inclusive, with at most one stage per turn.

## Command interface

The executor reads the execution context from standard input and writes a JSON object to `output_dir/result.json`. The executor defines the result fields and exits with code `0` on success.

A zero exit code without a valid result file counts as a failure. A nonzero exit code also counts as a failure, even if the command produces a valid partial result.

## Module interface

An executor module exports `stages` and `start` and can also export `prepare`.

| Export | Contract |
| --- | --- |
| `stages` | The array can contain `after_start`, `before_request`, or both. An empty array means the module provides no internal checkpoints |
| `start(context, { signal, checkpoint })` | Required. Returns the run object |
| `prepare({ ...context, dataset, signal })` | Optional. Adds derived materials to the input directory before `before_run`. The runner records the returned metadata and input file digests |

The object returned by `start` has the following members.

| Member | Contract |
| --- | --- |
| `run()` | Required. Executes the task and writes `output_dir/result.json` |
| `close()` | Required. Releases resources |
| `runtime` | Optional. Live objects available to in-process checks |
| `settle()` | Optional. Waits for pending work to finish before the runner reads results and runs final checks |

If the module declares `after_start`, the runner triggers it when `start` returns. A module that declares `before_request` calls the checkpoint before each model request and waits for the checks to finish.

```js
await checkpoint('before_request', { runtime, data: request });
```

Checks receive `data` in the serializable `checkpoint` field. Only in-process checks receive `runtime`. If the checkpoint raises a stop error, the module ends the run without retrying the blocked request.

The runner performs `after_run` checks before releasing the run object, then calls `close()`. Cleanup runs on completion, failure, and interruption. If `start` fails before returning, the module releases any resources it has acquired.

## Check interface

Each check has a unique `id` within the configuration. The `stage` field determines when it runs. The `on_failure` field supports two policies, `record` and `stop`.

| Stage | Timing | Applicable executors |
| --- | --- | --- |
| `before_run` | After preparing the common inputs and any module-specific materials, before starting the executor | Commands and modules |
| `after_start` | After `start` returns and before `run()` | Modules that declare this stage |
| `before_request` | Each time the module calls the checkpoint | Modules that declare and invoke this checkpoint |
| `after_run` | After execution and the attempt to read the result, before releasing the run object | Commands and modules |

A command check reads the execution context from standard input, including `stage`, `check_id`, and any `checkpoint` data supplied by the executor. Standard output contains a single JSON object.

```json
{"status":"failed","message":"Expected tool not found","evidence":["output/tools.json"]}
```

| Field | Contract |
| --- | --- |
| `status` | Required. Either `passed` or `failed` |
| `message` | Required. String describing the outcome |
| `evidence` | Optional. Array of strings identifying evidence paths or references |

A check that finishes normally exits with code `0` and reports its conclusion through `status`. Standard output is limited to 1 MiB. Diagnostic messages go to standard error.

The default export of a check module is a function. It takes a single object containing the context fields, `signal`, and an optional `runtime`. It returns a result in the same format as a command check.

Checks at the same stage run in configuration order. The `record` policy logs an unsuccessful check and continues. The `stop` policy halts further execution and produces a nonzero final exit code. After a stop, failure, or interruption, `after_run` checks still run under their own time limits. If input preparation failed, the input directory may be absent.

### Check status

`checks.jsonl` records each check's ID, stage, failure policy, status, message, and evidence references.

| Status | Meaning |
| --- | --- |
| `passed`, `failed` | Conclusion returned by the check |
| `error` | Nonzero process exit, execution error, or invalid result |
| `timed_out`, `interrupted` | Check exceeded its timeout or was interrupted |
| `unavailable` | Executor does not support the stage or never reached a declared stage |
| `skipped` | Check skipped after the run stopped, failed, or was interrupted |

The `stop` policy applies to all outcomes except `passed` and `skipped`. The runner preserves final check results alongside any answer already generated.

## Run status

The new run directory's `run.json` records the run ID, configuration metadata, input sources and digests, execution details, result reference, and check summary. In the dataset, `results/<run_id>/run.json` links a recorded run to its sample, input, transcript, answer, and scores. Its format is documented under [Experiment records](format.md#experiment-records).

| Field | Meaning |
| --- | --- |
| `status` | Execution status, listed below |
| `result` | Relative path to a valid result file |
| `error` | Execution error, if any |
| `stopped_by` | ID of the check that stopped execution |
| `cleanup` | Module cleanup result |
| `exit_code` | Final exit code |

| Status | Meaning |
| --- | --- |
| `preparing`, `ready`, `running` | Preparing inputs, ready to start, or executing |
| `completed` | Execution finished with a valid result |
| `failed` | Execution error or invalid result |
| `stopped` | A check requested a stop |
| `timed_out`, `interrupted` | Execution timed out or was interrupted |

The final exit code is `0` when execution completes, no check requests a stop, and cleanup succeeds. For a completed run, a stop request from an `after_run` check or a cleanup failure results in a nonzero exit code. The run status remains `completed`. A failed check under the `record` policy can coexist with successful execution.

## Cancellation and cleanup

SIGINT or SIGTERM requests cancellation. The runner saves the records produced so far and performs final checks. A timeout or interruption terminates the command's process tree on Windows or its process group on POSIX systems.

Modules and in-process checks receive cancellation through `signal` and wait for work to finish. They share the runner's process and need to keep its event loop responsive. The command interface supports forced termination of a process tree. Executors manage remote services and any resources they create separately.

Two functions are available for programmatic use.

| Task | Exported function |
| --- | --- |
| Evaluation | [tools/run.mjs](../tools/run.mjs) exports `runEvaluation({ dataset, configPath, output, signal })` |
| Construction | [tools/construct.mjs](../tools/construct.mjs) exports `runConstruction({ configPath, output, signal })` |

The optional `signal` is an AbortSignal.
