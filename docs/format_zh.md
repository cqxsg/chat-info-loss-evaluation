# 数据格式

简体中文 | [English](format.md)

[样本清单](cases_zh.md) · [样本组织](#样本组织) · [对话历史](#对话历史) · [评测问题](#评测问题) · [基准上下文](#基准上下文) · [评分依据](#评分依据) · [实验记录](#实验记录) · [DSH 会话格式](#dsh-会话格式)

## 样本组织

每个评测样本由提问前的对话历史、评测问题、基准上下文和评分依据组成。问题通过 `history_id` 关联对话历史，基准上下文和评分依据通过 `probe_id` 关联问题。

[`catalog.json`](../catalog.json) 中的 `histories`、`probes` 和 `references` 分别列出历史、问题和评分依据的元数据路径。所有路径均相对于数据集根目录。`files` 记录各文件的字节数和 SHA-256 校验值。

| 样本材料 | 文件路径 | 内容 |
| --- | --- | --- |
| 对话历史 | `data/histories/<history_id>/history.json` | 历史标识、事件数、事件文件、阅读版及附件索引 |
| 评测问题 | `data/probes/<probe_id>/probe.json` | 题面、历史范围及基准上下文路径 |
| 基准上下文 | `data/probes/<probe_id>/context.json` | 模型开始作答时保留的历史消息及其来源 |
| 评分依据 | `data/references/<probe_id>/reference.json` | 各评分项的预期事实及对应的历史证据 |

评测样本可独立使用，也可通过 `probe_id` 关联多份[实验记录](#实验记录)。每次作答有独立的 `run_id`。

## 对话历史

`history.json` 的 `events` 指向提问前的事件序列 `events.jsonl`，`event_count` 记录事件总数。`transcript` 指向阅读版 `views/<history_id>/transcript.md`。阅读版按事件顺序展示消息、工具交互和上下文变化，使用 `event_id` 作为事件锚点。

### 交互事件

对话历史和作答过程采用相同的事件格式。`events.jsonl` 每行保存一条事件，按 `index` 排列。跨文件引用使用 `event_id`。

| 字段 | 含义 |
| --- | --- |
| `event_id` | 事件标识 |
| `history_id` | 所属对话历史的标识 |
| `stream_id` | 事件序列的标识，历史事件使用 `history_id`，作答事件使用 `run_id` |
| `index` | 事件在完整交互中的位置，从 0 开始 |
| `kind` | 事件类型 |
| `role` | 消息在模型接口中的角色 |
| `origin` | 内容来源，取值为 `user`、`assistant`、`tool`、`system`、`tool_registry`、`runtime` 或 `summary` |
| `message_id` | 消息标识，用于关联模型输入中的消息 |
| `content` | 有序内容块，包括正文、推理文本、工具调用、工具注册通知和附件 |
| `tool` | 工具调用的名称和参数，或工具返回的错误状态。`call_id` 关联调用与返回 |

用户发言对应 `kind = message` 且 `origin = user` 的事件。以 `user` 角色提交的摘要消息和运行时消息分别标记为 `origin = summary` 和 `origin = runtime`。

### 事件类型

| `kind` | 含义 |
| --- | --- |
| `message` | 消息记录 |
| `tool_call` | 工具调用 |
| `tool_result` | 工具返回 |
| `summary` | 上下文压缩生成的摘要 |
| `prune` | 上下文裁剪记录 |
| `attempt` | 助手未完成的输出，包括已生成的正文、推理文本或不完整的工具参数 |

### 上下文变化

摘要和裁剪通过替换消息改变后续请求中的可见内容，历史中保留替换前后的记录。

| 字段 | 关联关系 |
| --- | --- |
| `context.affected_event_ids` | `summary` 或 `prune` 事件选中的历史事件 |
| `summary_event_id` | 摘要消息对应的 `summary` 事件 |
| `replaces_event_ids` | 当前消息替换的事件 |

### 附件

`history.json` 的 `attachments` 数组保存附件元数据。消息中的附件内容块通过 `attachment_id` 引用对应文件。

| 字段 | 含义 |
| --- | --- |
| `attachment_id` | 附件标识 |
| `path` | 附件文件路径 |
| `media_type` | 媒体类型 |
| `bytes` | 文件字节数 |
| `sha256` | 文件的 SHA-256 校验值 |

## 评测问题

`probe.json` 将题面与一段历史及其基准上下文关联。该题使用的历史范围为 `0 ≤ index < history_end_exclusive`。

| 主要字段 | 含义 |
| --- | --- |
| `probe_id` | 评测问题标识 |
| `history_id` | 问题对应的对话历史标识 |
| `question` | 问题正文 |
| `history_end_exclusive` | 提问前历史的结束位置，不含该位置的事件 |
| `context` | 基准上下文文件路径 |

## 基准上下文

`context.json` 的 `messages` 按模型接收的顺序保存作答开始时仍然可见的历史消息。题面单独保存在 `probe.json` 的 `question` 字段中。

每条消息包含 `role`、`origin`、`content` 和 `source`。工具返回还可包含 `tool_call_id` 和 `is_error`。`source` 记录消息与提问前历史事件的对应关系。

| `source.kind` | 消息来源 | `source.event_ids` 对应的历史事件 |
| --- | --- | --- |
| `history` | 历史中直接保留的消息，包括已生效的摘要和裁剪后的工具返回 | 该消息所在的单条事件 |
| `summary` | 历史截止后、作答开始前生成的摘要消息 | 摘要替换的历史事件 |
| `prune` | 历史截止后、作答开始前裁剪的工具返回 | 被裁剪的工具返回事件 |

## 评分依据

`reference.json` 定义同一问题下各次作答共用的评分依据。`criteria` 数组中的每一项对应一条评分要求及其历史证据。

| 字段 | 含义 |
| --- | --- |
| `probe_id` | 评测问题标识 |
| `criteria[].criterion_id` | 评分项标识 |
| `criteria[].expected` | 回答应包含的事实 |
| `criteria[].evidence_event_ids` | 支持该项要求的历史事件标识 |

## 实验记录

`catalog.json` 的 `runs` 列出各次作答的 `results/<run_id>/run.json`。每份 `run.json` 通过 `history_id` 和 `probe_id` 关联样本，`condition` 标记实验条件。在随数据集提供的 [dsh-recollection 对照实验](cases_zh.md#dsh-recollection)中，`off` 和 `on` 分别表示关闭和开启回想插件。

| `run.json` 字段 | 作答目录中的文件 | 内容 |
| --- | --- | --- |
| `input` | `input.json` | 初始作答输入 |
| `events` | `events.jsonl` | 接续对话历史的事件序列，含作答前的上下文变化、提问和作答过程 |
| `transcript` | `transcript.md` | 作答过程的阅读版，事件锚点与 `event_id` 对应 |
| `answer` | `answer.md` | 最终回答原文，`answer_event_id` 指向产生该回答的事件 |
| `scores` | `scores.json` | 该次作答的逐项评分和汇总 |

### 初始作答输入

`input.json` 的 `messages` 按请求顺序记录模型开始作答时可见的消息，包括系统消息、保留的历史消息、评测问题和运行时消息。

| 字段 | 含义 |
| --- | --- |
| `probe_id` | 评测问题标识 |
| `condition` | 本次作答的实验条件 |
| `messages` | 模型开始作答时收到的消息序列 |
| `tools` | 模型开始作答时收到的工具声明 |
| `tool_history` | 工具声明历史 |
| `model` | 模型服务、模型名称及请求参数 |
| `question_event_id` | 评测问题对应的事件标识 |
| `context_events` | 提问前历史结束后、模型开始作答前的事件，包含评测问题及生效的上下文变化 |
| `answer_start_index` | 模型开始作答时的事件位置 |

作答事件的 `index` 从 `run.json` 的 `parent_event_count` 开始，该值等于问题指定的 `history_end_exclusive`。`context_events` 对应作答事件序列的开头，模型开始作答的位置为 `answer_start_index = parent_event_count + context_events.length`。

### 评分结果

`scores.json` 通过 `run_id` 关联作答。各项判定通过 `criterion_id` 与该题的[评分依据](#评分依据)对应。

| 字段 | 含义 |
| --- | --- |
| `run_id` | 被评分的作答标识 |
| `criteria[].criterion_id` | 对应 `reference.json` 中的评分项标识 |
| `criteria[].evidence_event_ids` | 该评分项引用的历史事件标识 |
| `criteria[].label` | 评定结果 |
| `criteria[].explanation` | 评价理由 |
| `criteria[].answer_quotes` | 引用的回答原文，可选 |
| `counts.labels` | 按评定结果汇总的评分项数 |

| `label` | 含义 |
| --- | --- |
| `supported` | 完整满足该项要求 |
| `partial` | 部分满足该项要求 |
| `contradicted` | 回答与历史证据矛盾 |
| `missing` | 回答缺少该项内容 |

### 检索引用

`run.json` 的 `retrieval_references` 数组记录检索标识、历史来源和标识在作答过程中出现的位置。检索工具返回的正文保存在对应的 `tool_result` 事件中。

| 字段 | 含义 |
| --- | --- |
| `handle` | 数据集内的检索标识 |
| `status` | 检索标识的来源映射状态 |
| `event_ids` | 对应的历史事件 ID |
| `occurrence_event_ids` | 作答过程中出现该检索标识的事件 ID |

| `status` | 含义 |
| --- | --- |
| `source-linked` | 已关联到历史中的来源事件 |
| `pagination-token` | 分页游标 |
| `recorded-token` | 已记录、未确认历史来源的标识 |

## DSH 会话格式

`catalog.json` 的 `native_sessions` 列出各个 DSH 原生会话包的 `export.json` 路径。会话包中的 `mapping.json` 记录通用事件标识 `event_id` 与 DSH 原生事件位置 `seq` 的对应关系。文件组织与字段定义见 [DSH 会话包格式](../adapters/dsh/README_zh.md#会话包格式)。

## 格式参考

- [格式定义](../schemas/format.schema.json)列出通用数据和原生会话包的字段约束。
- [校验工具](../tools/check.mjs)检查数据内容、事件顺序、引用关系及文件摘要。
- [评测输入](execution_api_zh.md#评测输入)说明执行器接收的输入文件及其字段。
