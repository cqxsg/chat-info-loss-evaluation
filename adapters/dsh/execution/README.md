# DSH execution adapter

[简体中文](README_zh.md) | English

[Session restoration](#session-restoration) · [Configuration](#configuration) · [Restoring the code workspace](#restoring-the-code-workspace) · [Checks and results](#checks-and-results) · [dsh-recollection comparison](#dsh-recollection)

The [DSH executor](driver.mjs) starts a new evaluation session from a selected history or initial model input. It records the model requests, tool interactions, and answer from the new run.

## Session restoration

DSH supports `history` and `recorded` inputs with a corresponding [native session](../README.md#session-bundle-format). The [input preparation module](input.mjs) verifies the question boundary and writes the session events, question, and runtime context to `input/dsh-input.json`.

| Input | Source session | Restored content |
| --- | --- | --- |
| `history` | Main history session | All native events before the question |
| `recorded` with `include_history: false` (default) | Answer session for the selected condition | Messages preceding the question in the [initial model input](../../../docs/format.md#initial-model-input) |
| `recorded` with `include_history: true` | Answer session for the selected condition | All native events before the question in that session |

When restoring the full event history, DSH derives the effective context from summaries, pruning records, and message replacements. Once the session is ready, the executor sends the evaluation question to the coding assistant as a new user message.

## Configuration

The runner uses [`executor.module`](../../../docs/execution_api.md#module-interface) to load [driver.mjs](driver.mjs). The `executor.parameters.setup` field points to a custom JavaScript initialization module. Relative paths for both modules resolve against the directory containing the run configuration.

The initialization module exports a default function that receives `{ ctx, mount, signal, parameters, context }`. It registers model services, credentials, tools, and context policies through `ctx` and loads plugins through `mount(plugin, config)`.

The executor uses the first available model configuration from `executor.parameters.agent`, the `agent` returned by the initialization module, or the native session, in that order. Within `executor.parameters`, `tools` restricts the available tools and `max_requests` limits the number of model requests.

Evaluation and history construction share the [DSH runtime](../construction/runtime.mjs). DSH assembles the system prompt from `executor.parameters.prompt` and contributions registered by plugins. The `personaPrefix` setting defaults to an empty string. When the resulting prompt is empty, system messages from the source session remain in the archive and are omitted from new requests.

The [example without plugins](../examples/no-plugin.json) uses [scripted responses](../examples/scripted-provider.mjs) to verify session restoration, request dispatch, and result storage. It runs from the dataset root with the [adapter dependencies](../README.md#installation) installed.

```sh
node tools/run.mjs . adapters/dsh/examples/no-plugin.json ../dsh-demo
```

## Restoring the code workspace

The evaluation workspace contains the task files as they stood before the question. Git's `HEAD`, index, and refs remain at the task baseline. Both experimental conditions for a task use the same [workspace snapshot](../../../environments/README.md#workspace-snapshots).

The `executor.parameters.workspace.root` setting points to the [prepared environment directory](../../../environments/README.md#preparing-resources). Relative paths resolve against the configuration file's directory. The adapter identifies the task by `history_id`. The `history` mode uses `question-off`. The `recorded` mode selects `question-off` or `question-on` according to `input.condition`. [History construction](../../../docs/construction.md#using-the-dsh-adapter) starts from the task baseline and restores the parent's saved workspace when resuming.

The adapter restores the workspace in a container, registers the `terminal` tool, and removes the container when the run ends. The following settings belong to `executor.parameters`.

| Setting | Behavior |
| --- | --- |
| `workspace` | The `python` setting selects the interpreter for the restore script and defaults to `python`. The restore timeout (`timeout_ms`) defaults to 600,000 milliseconds. Enabling `offline` uses local images and the build cache |
| `terminal` | The `cwd` setting defaults to the task directory. The default command timeout (`defaultTimeout`) is 300 seconds. The maximum (`maxTimeout`) is 900 seconds |

Each terminal call starts a separate shell in `cwd`. File changes persist across calls. Shell variables and directory changes last for the current command only.

## Checks and results

DSH provides two internal checkpoints through the [check interface](../../../docs/execution_api.md#check-interface). Checks at `after_start` can inspect the session and registered tools. Checks at `before_request` can inspect each pending model request.

In-process checks use `runtime` to access `ctx`, `agent`, `input`, `events`, `requests`, and `workspace`. At `before_request`, they can also read `runtime.request`. Command checks receive the request record through `checkpoint`.

In `recorded` mode, [check-retained-input.mjs](check-retained-input.mjs) can run at `before_request`. It compares the task messages in the first agent request with those in the recorded input. It checks roles, content, tool call IDs, and error flags, excluding system messages and tool registration notices.

| Path | Contents |
| --- | --- |
| `output/result.json` | Answer content blocks, the total number of requests (`requests`), the number of requests allowed to proceed (`admitted_requests`), and log paths |
| `output/requests.jsonl` | Each model request, whether the request was allowed to proceed (`admitted`), its finish reason, usage, and any errors |
| `output/events.jsonl` | Restored session events and new evaluation events, including tool calls and results |
| `output/dsh/` | Native DSH storage for this run |
| `output/workspace.json` | Environment and restoration details when the code workspace is enabled |
| `output/workspace-restore.stdout.log`, `output/workspace-restore.stderr.log` | Workspace restoration logs |
| `output/cleanup.json` | Resource cleanup results |

The [results and review section](../../../docs/execution.md#results-and-review) covers the runner's status and check records.

<a id="dsh-recollection"></a>

## Application example · dsh-recollection comparison

### Experiment inputs

Both examples use `recorded` mode to select initial model inputs for the same question in the [dsh-recollection comparison](../../../docs/cases.md#dsh-recollection). The `input.condition` field selects the recorded run. The `input.include_history` option controls how much of the session is restored. The initialization module selects the plugins for the new run.

| Example configuration | `input.condition` | `input.include_history` | Plugin loaded |
| --- | --- | --- | --- |
| [no-plugin.json](../examples/no-plugin.json) | `off` | `false` (default) | None |
| [recollection/run.json](../examples/recollection/run.json) | `on` | `true` | DSH Recollection |

### Loading the plugin

We recommend DSH Recollection 0.1.2.

The example's [initialization module](../examples/recollection/demo-setup.mjs) calls [setup.mjs](../examples/recollection/setup.mjs) to load the plugin and registers a model service with scripted responses. These responses trigger `recall_search` followed by `recall_read`. The run configuration [checks tool registration](../examples/recollection/check-enabled.mjs) after startup and compares task messages before the model begins answering.

```sh
npm ci --prefix adapters/dsh/examples/recollection --ignore-scripts --no-audit --no-fund
node tools/run.mjs . adapters/dsh/examples/recollection/run.json ../dsh-recollection-demo
```
