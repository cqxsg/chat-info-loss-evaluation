# Running evaluations

[简体中文](execution_zh.md) | English

[Evaluation inputs](#evaluation-inputs) · [Running an evaluation](#running-an-evaluation) · [Exporting evaluation data](#exporting-evaluation-data) · [Results and review](#results-and-review) · [API reference](execution_api.md)

Each run addresses one question from the [sample index](cases.md#evaluation-samples). All answers to a question share the same [scoring criteria](format.md#scoring-criteria), allowing comparisons across context management strategies.

## Evaluation inputs

The [run configuration](execution_api.md#configuration) selects the question by `probe_id` and the materials passed to the executor by `input.kind`.

| `input.kind` | Materials | Typical use |
| --- | --- | --- |
| `history` (default) | Question and complete [conversation history](format.md#conversation-history) up to the question | Compare ways to filter, compress, or index a history |
| `context` | Question and ordered historical messages from the [baseline context](format.md#baseline-context) | Compare models given the same visible information |
| `recorded` | [Initial model input](format.md#initial-model-input) from a recorded run, including messages, tool declarations, declaration history, and model settings | Change the model or tool configuration using a recorded request as the starting point |

`history` and `context` draw directly from the sample. Both store the question separately in `probe.json`. The `context` input preserves active summaries and the results of pruning. The mapping from messages to historical events stays in the dataset.

In `recorded` mode, `input.condition` selects the recorded run. The top-level `condition` names the new experiment. The recorded message sequence already includes the question. Enabling `input.include_history` provides the complete history before the question as a separate file and leaves that sequence unchanged.

## Running an evaluation

### Runner and executors

The [runner](../tools/run.mjs) prepares inputs automatically, invokes the executor, runs the configured checks, and saves the run record. The executor decides how to use the input. It can search the history directly or assemble the context, load tools and plugins, and call a model.

The runner supports two interfaces. With [`executor.command`](execution_api.md#command-interface), it launches a separate process that reads the execution context from standard input. With [`executor.module`](execution_api.md#module-interface), it loads a JavaScript module into the runner process and passes the context as a function argument.

The commands on this page run from the dataset root. Both runs and exports require an output path outside the dataset. Each command creates its output directory and fails if the path already exists.

The [text QA configuration](../examples/model-run.json) uses the baseline context. It reads the full Chat Completions endpoint, model name, and API key from `RECALL_API_URL`, `RECALL_MODEL`, and `RECALL_API_KEY`.

```sh
node tools/run.mjs . examples/model-run.json ../model-run
```

### Bundled executors

| Executor | Supported input | Behavior |
| --- | --- | --- |
| [History reader](../examples/history-reader.mjs) | `history` | Searches event text for a specified string and returns the event count and matching event IDs. The [example configuration](../examples/command-run.json) exercises the command interface |
| [Text QA executor](../examples/model-executor.mjs) | `context` without attachments | Serializes the historical messages as JSON text in their original order and combines them with the question in a single user message. Historical tool calls appear as text |
| [DSH execution adapter](../adapters/dsh/execution/README.md) | `history`, `recorded` | Reconstructs the context before the question from the corresponding native DSH session. It can load plugins and use tools in a code workspace |

### Runtime checks

The `checks` array can schedule checks before execution (`before_run`) and after execution (`after_run`). The history reader example uses a [`before_run` check](../examples/check-input.mjs) to verify that the question contains text.

Modules can also expose internal checkpoints. The text QA executor and DSH adapter both support inspecting the actual input before each model request (`before_request`). DSH also supports inspecting registered tools after the session starts (`after_start`). The [check interface](execution_api.md#check-interface) defines result records and failure policies.

## Exporting evaluation data

### General evaluation inputs

Standalone programs can use [`tools/prepare-input.mjs`](../tools/prepare-input.mjs) to export the same [input files](execution_api.md#evaluation-inputs) the runner prepares. Each export includes `probe.json` and the attachments referenced by the selected material.

```sh
node tools/prepare-input.mjs . swe-checkpoint-001-direct-v2 ../context-input --context
```

The default export includes the complete history before the question in `history.jsonl`. The `--context` option writes the baseline messages to `context.json`.

The `--recorded off` and `--recorded on` options write the initial model input for the selected condition to `recorded-input.json`. In either case, `--include-history` controls whether the export also includes `history.jsonl`.

### Inputs for the plugin comparison

The [`tools/load.mjs`](../tools/load.mjs) command preserves the retrieval scope of the [dsh-recollection comparison](cases.md#dsh-recollection). For both `off` and `on`, the command writes the initial model input to `input.json`. For `on`, it also exports `retrieval/history.jsonl`.

```sh
node tools/load.mjs . swe-scope-001-direct-v2 on ../scope-on-input
```

In this export, `probe.json` contains the format version, question ID, condition, and attachment list. The message sequence in `input.json` includes the question.

## Results and review

Each run has its own `config.json`, `input/`, and `output/`. The `run.json` file records the [run status](execution_api.md#run-status) and result path. The `checks.jsonl` file holds check outcomes, and `logs/` contains logs from external commands.

The executor defines the fields in `output/result.json`. The text QA executor stores the answer in `answer` and writes the request and response to `output/request.json` and `output/response.json`.

Each criterion in `reference.json` lists the expected facts and links to supporting events by ID. The experiment design determines how to assess new answers. The [shortcut conflict case study](scope.md) gives judgments and rationales for two answers to the same question.

`node tools/scores.mjs` summarizes the dataset's [recorded scores](format.md#scoring-results) by question and condition.
