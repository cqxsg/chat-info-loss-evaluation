# Data format

[简体中文](format_zh.md) | English

[Sample index](cases.md) · [Sample structure](#sample-structure) · [Conversation history](#conversation-history) · [Evaluation question](#evaluation-question) · [Baseline context](#baseline-context) · [Scoring criteria](#scoring-criteria) · [Experiment records](#experiment-records) · [DSH session format](#dsh-session-format)

## Sample structure

Each evaluation sample consists of the conversation history before the question, the question itself, a baseline context, and scoring criteria. The question identifies the history by `history_id`. The baseline context and scoring criteria reference the question by `probe_id`.

In [`catalog.json`](../catalog.json), `histories`, `probes`, and `references` list the metadata files for histories, questions, and scoring criteria. Paths are relative to the dataset root. The `files` array records the size in bytes and SHA-256 digest of each file.

| Material | Path | Contents |
| --- | --- | --- |
| Conversation history | `data/histories/<history_id>/history.json` | History ID, event count, event file, transcript, and attachment index |
| Evaluation question | `data/probes/<probe_id>/probe.json` | Question text, history boundary, and path to the baseline context |
| Baseline context | `data/probes/<probe_id>/context.json` | Historical messages available when the model began answering, with their sources |
| Scoring criteria | `data/references/<probe_id>/reference.json` | Expected facts and supporting events for each criterion |

A sample can be used independently or linked to multiple [experiment records](#experiment-records) by `probe_id`. Each run has its own `run_id`.

## Conversation history

The `events` field in `history.json` points to `events.jsonl`, the sequence of events before the question. `event_count` gives the number of events. The `transcript` field points to `views/<history_id>/transcript.md`. This Markdown transcript presents messages, tool interactions, and context changes in event order, with `event_id` as the anchor for each event.

### Interaction events

Conversation histories and recorded runs use the same event format. Each line of `events.jsonl` holds one event, ordered by `index`. Cross-file references use `event_id`.

| Field | Meaning |
| --- | --- |
| `event_id` | Event identifier |
| `history_id` | Conversation history to which the event belongs |
| `stream_id` | The stream ID is `history_id` for a history and `run_id` for a recorded run |
| `index` | Zero-based position in the complete interaction |
| `kind` | Event type |
| `role` | Message role in the model interface |
| `origin` | Content source, one of `user`, `assistant`, `tool`, `system`, `tool_registry`, `runtime`, or `summary` |
| `message_id` | Identifier linking the event to a message in the model input |
| `content` | Ordered blocks of text, reasoning, tool calls, tool registration notices, or attachments |
| `tool` | Tool name and arguments for a call, or error status for a result. The `call_id` field pairs the call with its result |

Messages written by the user have `kind = message` and `origin = user`. Summaries and runtime messages submitted under the `user` role carry `origin = summary` and `origin = runtime`, respectively.

### Event types

| `kind` | Meaning |
| --- | --- |
| `message` | Message |
| `tool_call` | Tool invocation |
| `tool_result` | Tool result |
| `summary` | Summary produced by context compaction |
| `prune` | Context pruning operation |
| `attempt` | Incomplete assistant output, including partial text, reasoning, or tool arguments |

### Context changes

Summarization and pruning replace messages, changing what subsequent requests contain. The history preserves both the original events and their replacements.

| Field | Relationship |
| --- | --- |
| `context.affected_event_ids` | Historical events selected by a `summary` or `prune` event |
| `summary_event_id` | The `summary` event that produced a summary message |
| `replaces_event_ids` | Events replaced by the current message |

### Attachments

The `attachments` array in `history.json` stores attachment metadata. Attachment blocks in messages reference files by `attachment_id`.

| Field | Meaning |
| --- | --- |
| `attachment_id` | Attachment identifier |
| `path` | File path |
| `media_type` | Media type |
| `bytes` | File size in bytes |
| `sha256` | SHA-256 digest |

## Evaluation question

`probe.json` links the question text to a history and its baseline context. The history for this question includes all events with `0 ≤ index < history_end_exclusive`.

| Main field | Meaning |
| --- | --- |
| `probe_id` | Evaluation question identifier |
| `history_id` | Identifier of the associated conversation history |
| `question` | Question text |
| `history_end_exclusive` | First event position outside the history used for this question |
| `context` | Path to the baseline context |

## Baseline context

The `messages` array in `context.json` contains the historical messages still visible when the model began answering, in the order the model received them. The `question` field in `probe.json` stores the question separately.

Each message contains `role`, `origin`, `content`, and `source`. Tool results may also include `tool_call_id` and `is_error`. The `source` field maps a message to the events in the history before the question.

| `source.kind` | Message source | Historical events in `source.event_ids` |
| --- | --- | --- |
| `history` | A message retained directly from the history, including an active summary or a previously pruned tool result | The single event containing the message |
| `summary` | A summary generated after the history boundary and before the model began answering | Events the summary replaced |
| `prune` | A tool result pruned after the history boundary and before the model began answering | The original tool result event |

## Scoring criteria

`reference.json` defines the criteria shared by all answers to a question. Each entry in `criteria` lists the facts the answer should include and the IDs of the events that support them.

| Field | Meaning |
| --- | --- |
| `probe_id` | Evaluation question identifier |
| `criteria[].criterion_id` | Criterion identifier |
| `criteria[].expected` | Facts expected in the answer |
| `criteria[].evidence_event_ids` | IDs of the historical events supporting the criterion |

## Experiment records

The `runs` array in `catalog.json` lists the `results/<run_id>/run.json` files. Each `run.json` links a run to its sample through `history_id` and `probe_id`. The `condition` field identifies the experimental condition. In the bundled [dsh-recollection comparison](cases.md#dsh-recollection), `off` and `on` denote runs with the plugin disabled and enabled, respectively.

| Field in `run.json` | File in the run directory | Contents |
| --- | --- | --- |
| `input` | `input.json` | Initial model input |
| `events` | `events.jsonl` | Continuation of the history, including context changes before the answer, the question, and the events leading to the answer |
| `transcript` | `transcript.md` | Markdown transcript of the run, with anchors matching `event_id` |
| `answer` | `answer.md` | Verbatim final answer. The `answer_event_id` field points to the event that produced it |
| `scores` | `scores.json` | Judgments by criterion and totals for the run |

### Initial model input

The `messages` array in `input.json` records the messages visible when the model began answering, in request order. These include system messages, retained history, the evaluation question, and runtime messages.

| Field | Meaning |
| --- | --- |
| `probe_id` | Evaluation question identifier |
| `condition` | Experimental condition for this run |
| `messages` | Ordered messages the model received at the start of the run |
| `tools` | Tool declarations the model received at the start of the run |
| `tool_history` | History of tool declarations |
| `model` | Provider, model name, and request parameters |
| `question_event_id` | ID of the event containing the evaluation question |
| `context_events` | Events between the end of the history and the start of the answer, including the question and context changes that took effect |
| `answer_start_index` | Event position where the model began answering |

The first event in a run has an `index` equal to `parent_event_count` in `run.json`. This count matches the question's `history_end_exclusive`. The `context_events` array is the initial segment of this event stream, so `answer_start_index = parent_event_count + context_events.length`.

### Scoring results

`scores.json` identifies the run by `run_id`. The `criterion_id` field links each judgment to the question's [scoring criteria](#scoring-criteria).

| Field | Meaning |
| --- | --- |
| `run_id` | Identifier of the scored run |
| `criteria[].criterion_id` | Identifier of the corresponding criterion in `reference.json` |
| `criteria[].evidence_event_ids` | IDs of the historical events cited for this criterion |
| `criteria[].label` | Judgment |
| `criteria[].explanation` | Rationale for the judgment |
| `criteria[].answer_quotes` | Verbatim excerpts from the answer, when available |
| `counts.labels` | Number of criteria assigned each label |

| `label` | Meaning |
| --- | --- |
| `supported` | The answer fully meets the criterion |
| `partial` | The answer partially meets the criterion |
| `contradicted` | The answer contradicts the historical evidence |
| `missing` | The answer omits the required information |

### Retrieval references

The `retrieval_references` array in `run.json` records retrieval handles, their historical sources, and where they appear in the run. The corresponding `tool_result` events store the text returned by retrieval tools.

| Field | Meaning |
| --- | --- |
| `handle` | Retrieval handle within the dataset |
| `status` | Status of the mapping to a historical source |
| `event_ids` | IDs of the corresponding historical events |
| `occurrence_event_ids` | IDs of events in the run where the handle appears |

| `status` | Meaning |
| --- | --- |
| `source-linked` | Handle linked to a source event in the history |
| `pagination-token` | Pagination cursor |
| `recorded-token` | Recorded handle with an unconfirmed historical source |

## DSH session format

The `native_sessions` array in `catalog.json` lists the `export.json` files for DSH native session bundles. Each bundle's `mapping.json` associates generic `event_id` values with native sequence numbers (`seq`). The [DSH session bundle format](../adapters/dsh/README.md#session-bundle-format) describes the files and fields.

## Format reference

- The [schema](../schemas/format.schema.json) defines field constraints for the generic data and native session bundles.
- The [validation tool](../tools/check.mjs) checks file contents, event order, cross-references, and file digests.
- The [evaluation input reference](execution_api.md#evaluation-inputs) describes the files and fields passed to executors.
