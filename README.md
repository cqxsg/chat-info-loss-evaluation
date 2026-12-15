# A dataset for evaluating information loss in long conversations

[简体中文](README_zh.md) | English

[Sample index](docs/cases.md) · [Data catalog](catalog.json) · [Dataset contents](#dataset-contents) · [Quick start](#quick-start) · [How it works](#how-it-works) · [Application example](#evaluating-dsh-recollection) · [Technical documentation](#technical-documentation)

`chat-info-loss-evaluation` is a dataset for evaluating information loss in long conversations. Comparing the full conversation history with successive summaries and pruning records reveals which details are preserved, lost, or distorted at each stage.

We generated multi-turn conversations for 30 software development tasks from [SWE-Together](https://github.com/Togetherbench/SWE-Together). Each conversation has one evaluation question and six scoring criteria linked to supporting events. Researchers can trace how requirements and constraints evolved, why decisions were made, and how those decisions were later revised. They can also compare how well different models and context management strategies preserve information.

## Dataset contents

| Material | Contents | Entry point |
| --- | --- | --- |
| Conversation histories | 30 histories with 23,798 events before the questions, including 290 user messages and 124 summaries | [Sample index](docs/cases.md#evaluation-samples) |
| Baseline contexts | 30 ordered sequences totaling 2,381 messages visible before the questions, including active summaries and pruned tool results | [Message sources](docs/format.md#baseline-context) |
| Questions and evidence | 30 questions, 180 scoring criteria, and the historical events supporting each criterion | [Scoring criteria](docs/format.md#scoring-criteria) |
| Experiment records | 60 runs with initial model inputs, transcripts, final answers, and 360 judgments | [dsh-recollection comparison](docs/cases.md#dsh-recollection) |
| Materials for building histories | Initial requests, background information for the simulated users, instructions for each stage, and task environments | [Task index](construction/recipes/index.json) |

We provide JSONL records and Markdown transcripts for both conversation histories and recorded runs. Event IDs link the two formats. Each run also stores the [initial model input](docs/format.md#initial-model-input) separately, including the messages, tool declarations, and model settings in effect when the model began answering.

## Quick start

### Reading the dataset

The [sample index](docs/cases.md) is browsable without installing dependencies. For batch processing, `catalog.json` lists file paths relative to the dataset root.

The bundled tools require Node.js 24.14.0 or later. The commands below run from the dataset root. The runner creates a new output directory outside the dataset for each experiment.

```sh
node tools/check.mjs
node tools/scores.mjs
```

The first command validates the data and cross-references. The second summarizes scores for recorded answers.

### Evaluating existing histories

The [command executor example](examples/command-run.json) reads the full history before the question and returns the IDs of events that match a text string. It tests the input and output interfaces without a model service, DSH, or Docker.

```sh
node tools/run.mjs . examples/command-run.json ../reader-run
```

The [text QA executor](docs/execution.md#bundled-executors) uses `context` mode to send the baseline context and question to a model. It works independently of recorded runs. The bundled configuration reads the endpoint, model name, and API key from `RECALL_API_URL`, `RECALL_MODEL`, and `RECALL_API_KEY`. It saves the answer in `../model-run/output/result.json`. The experiment design determines how to assess the answer.

```sh
node tools/run.mjs . examples/model-run.json ../model-run
```

### Generating new histories

The [construction example](examples/construct-run.json) uses scripted responses to generate a multi-turn conversation and writes the result to `../new-history/output/result.json`. For model-generated conversations, the [construction executor](docs/construction.md#running-a-construction-job) calls the models. Tasks that read or modify code also require a [code workspace](environments/README.md).

```sh
node tools/construct.mjs examples/construct-run.json ../new-history
```

## How it works

**History construction** follows the multi-turn design of SWE-Together. A coding assistant works on the initial request. As the task progresses, a simulated user introduces decisions, their rationale, and subsequent revisions across multiple turns.

**Information loss analysis** uses the original messages and tool results as evidence. Event IDs identify the messages affected by each compaction or pruning operation. A detail can survive in a summary or a later message after the original leaves the context. The linked events show how the wording and availability of that detail change over time.

**Question answering** is one way to evaluate retention. Experiments can assemble different inputs from the same history and question, then assess each answer against the same evidence. A fact may remain available for retrieval from the conversation history without reaching the model during the evaluation run. The initial model input shows what the model received when it began answering. Subsequent tool results show what additional information it received during the run. A newly generated history needs a question and criteria based on the interactions it contains.

## Evaluating dsh-recollection

We compared answers to the same questions with [DSH Recollection](https://github.com/cqxsg/dsh-recollection) enabled and disabled. The plugin lets the model search and read the conversation history. Each pair used the same conversation history, question, and workspace snapshot. DeepSeek-V4.1-Flash-1017 generated the answers.

| Condition | Information available to the model |
| --- | --- |
| Plugin disabled (`off`) | Retained context and access to the code workspace through `terminal` |
| Plugin enabled (`on`) | The same sources plus `recall_search` and `recall_read` to search and read the conversation history |

We used an LLM-as-a-Judge approach. An agent evaluated each answer against the six criteria for its question, using the original messages and tool results as evidence. We examined the tool call logs to identify which evidence the model retrieved.

| Judgment | Plugin disabled (`off`) | Plugin enabled (`on`) |
| --- | ---: | ---: |
| Fully met | 47 (26.1%) | 158 (87.8%) |
| Partially met | 52 (28.9%) | 10 (5.6%) |
| Contradicted by the history | 75 (41.7%) | 12 (6.7%) |
| Missing | 6 (3.3%) | 0 (0.0%) |

Percentages are based on 180 judgments per condition (30 answers × 6 criteria). The six judgments for each answer refer to the same conversation history. The [shortcut conflict case study](docs/scope.md) examines details lost in a conversation summary and compares the two answers criterion by criterion. The [experiment records](docs/cases.md#dsh-recollection) include all inputs, answers, and scores.

We recommend DSH Recollection 0.1.2 for reproducing this comparison. The [DSH execution adapter](adapters/dsh/execution/README.md#dsh-recollection) documents plugin configuration and input checks.

## Technical documentation

| Topic | Coverage |
| --- | --- |
| [Data format](docs/format.md) | Sample structure, event IDs, context changes, and evidence references |
| [Running evaluations](docs/execution.md) · [Execution API](docs/execution_api.md) | Input selection and export, custom executors, runtime checks, and results |
| [Dataset construction](docs/construction.md) | Multi-turn conversations, question design, evidence annotation, and resuming construction |
| [DSH session adapter](adapters/dsh/README.md) · [DSH execution adapter](adapters/dsh/execution/README.md) | Importing and inspecting native sessions and running new experiments in DSH |
| [Evaluation environments](environments/README.md) | Resource preparation, workspace snapshots, and restoration |

## Sources and license

The task materials and code environments come from SWE-Together. We generated the conversations through simulated interactions and provide the evaluation questions, answers from the comparison runs, and scores. The scores measure agreement between answers and historical evidence. SWE-Together assesses task completion separately.

This project uses the [Apache 2.0 license](LICENSE). The [third-party sources page](environments/THIRD_PARTY.md) lists the upstream revision, license, and attribution.
