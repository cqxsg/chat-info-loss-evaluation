# Dataset construction

[简体中文](construction_zh.md) | English

[Sample construction](#sample-construction) · [Question design and evidence annotation](#question-design-and-evidence-annotation) · [Baseline context extraction](#baseline-context-extraction) · [Running a construction job](#running-a-construction-job) · [DSH adapter](#using-the-dsh-adapter) · [Construction results](#construction-results) · [Resuming construction](#resuming-construction)

## Sample construction

We selected 30 software development tasks from [SWE-Together](https://github.com/Togetherbench/SWE-Together) and introduced requirements, constraints, and revisions at different stages of each conversation. The [conversation histories](cases.md#evaluation-samples) preserve user and assistant messages, tool calls and results, summaries, and pruning records in chronological order.

### Task sources and recipes

We used the initial requests, background information for the simulated users, and code environments from SWE-Together to plan what each conversation would cover and when to introduce each topic. The [task index](../construction/recipes/index.json) links each task to a history by `history_id` and a [code environment](../environments/cases.json) by `task_id`.

Each recipe collects the initial request, workspace baseline, target turn count, simulated user configuration, model settings, and budgets from the task and its run configuration. The `simulator.stages` array describes the topics for each stage, and `targetTurn` specifies when to introduce them. The bundled [simulated user prompt](../construction/simulator-prompt.md) supports generation of new histories.

### Generating multi-turn conversations

The construction program sends the initial request (`instruction`) to the coding assistant as the first user message. The assistant uses a terminal to read and modify code in the workspace. A turn consists of a user message and the assistant responses, tool calls, and results it triggers.

From the second turn onward, the simulated user draws on the task background, previous user messages, recent execution results, and earlier decisions to generate follow-up requests. At each scheduled turn, the construction program provides the relevant stage materials. The simulated user incorporates new constraints, reasons for decisions, or revisions to prior agreements into the conversation as the task progresses.

### Question design and evidence annotation

We designed each question from the recorded interaction, focusing on requirements, constraints, the rationale for decisions, and subsequent changes. We compared the full history, the retained context, and the task workspace to determine which facts remained available at the time of the question and where they came from.

Each history has one evaluation question with six scoring criteria. Each criterion lists the expected facts and the IDs of the historical events that support them. All answers to the same question share these [scoring criteria](format.md#scoring-criteria).

### Baseline context extraction

The preparation tool extracts the historical messages that precede the question in the initial model input. To trace each message to its source, the tool processes events in order and tracks which messages each compaction or pruning operation replaced.

For each question, we compared the historical messages retained in the two [comparison runs](cases.md#dsh-recollection), one with the plugin enabled and one with it disabled. The messages matched in content, order, and source, so the dataset stores one [baseline context](format.md#baseline-context) per question.

## Running a construction job

[`tools/construct.mjs`](../tools/construct.mjs) loads the recipe specified by `recipe` in the run configuration, verifies the `history_id`, and invokes the executor. The executor connects through the [command or module interface](execution_api.md#configuration). It manages the session, calls models and tools, generates follow-up user messages, and records the interaction.

The [example configuration](../examples/construct-run.json) runs [construct-command.mjs](../examples/construct-command.mjs) with scripted replies to check recipe loading, turn limits, and output. The command appears under [Generating new histories](../README.md#generating-new-histories).

## Using the DSH adapter

The runner loads the [DSH construction adapter](../adapters/dsh/construction/driver.mjs) through `executor.module`. The adapter runs the task in a single session. The default feedback strategy gathers information from the assistant's reply and tool results after each turn that requires a follow-up. If a workspace is enabled, it also captures code changes relative to the task baseline. The simulated user draws on this feedback to write the next message.

With the [adapter dependencies](../adapters/dsh/README.md#installation) installed, the initialization module specified by `executor.parameters.setup` registers models, tools, and compaction services. For the task model, the adapter first checks `executor.parameters.agent`, then the `agent` returned by the initialization module, and finally the recipe's `agent`. The `executor.parameters.simulator` and `executor.parameters.limits` objects override individual fields in the recipe's simulated user settings and run budgets.

When a [task workspace](../environments/README.md) is enabled, the adapter starts a container from the task baseline, registers the terminal tool, and saves the files and Git state when construction ends. See [Restoring the code workspace](../adapters/dsh/execution/README.md#restoring-the-code-workspace) for workspace and terminal settings.

### Custom feedback strategies

The initialization module can customize how the next user message is generated through `observe` and `createDecider`.

| Interface | Role |
| --- | --- |
| `observe(runtime)` | Extracts observations from the current turn's events, workspace state, or test results |
| `createDecider(runtime)` | Returns a function `decide(observation, controller)` that produces `{ action: "message", message }` from the observations and interaction history |
| `decide.onSent(message, turn)` | Optionally updates the strategy's state after a message is sent |

The [check interface](execution_api.md#check-interface) exposes `checkpoint.kind` before each request. The value distinguishes the task model (`agent`), context compaction (`compaction`), and the simulated user (`simulator`).

### Turns and budgets

`target_turns` sets the target length of the whole conversation. `limits.turns` sets the cumulative turn limit for the current run. A lower limit allows construction to stop at a turn boundary and resume in a later run.

The task model and context compaction have separate request limits and a shared token budget. DSH tracks the simulated user's requests and token usage separately. During a run, `output/budget-update.json` can raise request, token, or time limits. Each update has an increasing positive integer `revision`. The `reason` field records the rationale, and `main` and `simulator` specify budget changes. The turn limit can change only at startup or when resuming.

### Construction results

The runner writes the [run status](execution_api.md#run-status) to `run.json`. DSH saves the conversation and construction records in `output/`. Subsequent [question design and evidence annotation](#question-design-and-evidence-annotation) use the interactions that actually took place.

| File | Contents |
| --- | --- |
| `result.json` | User messages by turn, model requests, tool events, usage, budget changes, and the reason the run ended |
| `events.json`, `native.json` | Event sequence and native record including the session header |
| `simulator.json`, `simulator-stream-*.jsonl` | Observations and decisions under the default feedback strategy, model requests, and streamed responses |
| `workspace.json`, `workspace-state/` | Environment details, file snapshot, and Git state when a workspace is enabled |
| `resume-state.json`, `cleanup.json` | Resume conditions, completed turns, digests of required files, and resource cleanup results |

### Resuming construction

When a run ends, DSH writes `output/resume-state.json` to indicate whether construction can resume. The conversation must end with a completed turn, have fewer than `target_turns` turns, and have no pending user message. Resumption requires both `resumable` in that file and `cleanup.completed` in the parent run's `run.json` to be `true`. A run that reaches the turn limit ends with reason `turn_budget` and status `failed`. It can resume if those conditions hold.

To **restore the session**, the adapter reads the parent run directory specified by `resume` and uses the same `recipe`. The adapter verifies file digests, restores the native session and simulated user records, and writes results to a new run directory. It preserves the parent's workspace setting and restores the parent's snapshot if enabled. A custom strategy can save state in `output/custom-state/` and read it from `input/parent/custom-state/` when resuming.

**Turn counts, request counts, and token usage** accumulate across runs. The `wallMs` budget counts the time spent running across all segments and excludes the intervals between runs. The default simulated user keeps its model and response settings. Its request limit, token budget, and per-request timeout can increase when construction resumes.
