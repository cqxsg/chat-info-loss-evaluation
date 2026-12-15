# 长对话信息损失评测数据集

简体中文 | [English](README.md)

[样本清单](docs/cases_zh.md) · [数据索引](catalog.json) · [数据内容](#数据集提供什么) · [快速开始](#快速开始) · [工作方式](#工作方式) · [应用示例](#回想插件对照实验) · [技术文档](#技术文档)

`chat-info-loss-evaluation` 用于评测长对话中的信息损失。对照完整的交互历史与历次摘要、裁剪记录，可以分析对话各阶段保留了哪些信息，以及信息在何处丢失或失真。

本项目基于 [SWE-Together](https://github.com/Togetherbench/SWE-Together) 的 30 个软件开发任务构建多轮对话。每份历史配有一道评测问题和 6 项可追溯到原始事件的评分要求。这些材料可用于追踪需求、约束和决策依据的变化，也可用于比较不同模型和上下文管理方法对信息保留的影响。

## 数据集提供什么

| 材料 | 内容 | 入口 |
| --- | --- | --- |
| 对话历史 | 30 份提问前历史，共 23,798 条事件，含 290 条用户消息和 124 次摘要 | [样本清单](docs/cases_zh.md#评测样本) |
| 基准上下文 | 30 份题前可见消息序列，共 2,381 条消息，保留生效的摘要和裁剪结果 | [消息来源](docs/format_zh.md#基准上下文) |
| 问题与证据 | 30 道问题、180 项评分要求及对应的历史事件 | [评分依据](docs/format_zh.md#评分依据) |
| 已有实验记录 | 60 份初始作答输入、作答过程、最终回答及 360 项评审结果 | [dsh-recollection 对照实验](docs/cases_zh.md#dsh-recollection) |
| 历史构建材料 | 初始需求、模拟用户背景、分阶段引导及任务环境 | [任务索引](construction/recipes/index.json) |

对话历史和作答过程均提供 JSONL 记录和 Markdown 阅读版，两者通过事件 ID 对应。每份作答单独保存[初始作答输入](docs/format_zh.md#初始作答输入)，记录模型开始作答时收到的消息、工具声明和模型设置。

## 快速开始

### 读取已有数据

[样本清单](docs/cases_zh.md)可直接浏览，无需安装依赖。批量处理时，从 `catalog.json` 读取文件路径，路径均相对于数据集根目录。

随附的 Node.js 工具需要 24.14.0 或更高版本。以下命令从数据集根目录执行。新实验的输出目录须位于数据集之外，且尚未创建。

```sh
node tools/check.mjs
node tools/scores.mjs
```

两条命令分别校验数据及引用关系、汇总已有回答的评分。

### 使用已有历史评测

[命令执行器示例](examples/command-run.json)读取提问前的完整历史，返回匹配指定文本的事件 ID。该示例可验证输入和结果文件的读写，无需模型服务、DSH 或 Docker。

```sh
node tools/run.mjs . examples/command-run.json ../reader-run
```

[文本问答执行器](docs/execution_zh.md#随附执行器)使用 `context` 模式，将基准上下文和题面发送给模型，无需已有实验记录。随附配置从环境变量 `RECALL_API_URL`、`RECALL_MODEL` 和 `RECALL_API_KEY` 读取请求地址、模型名称和密钥。回答保存在 `../model-run/output/result.json`，评审方法由实验设计决定。

```sh
node tools/run.mjs . examples/model-run.json ../model-run
```

### 生成新的对话历史

[构建示例](examples/construct-run.json)使用固定回复生成多轮对话，结果保存在 `../new-history/output/result.json`。生成真实交互记录时，[构建执行器](docs/construction_zh.md#构建执行)负责调用模型，读写任务代码还需准备[代码工作区](environments/README_zh.md)。

```sh
node tools/construct.mjs examples/construct-run.json ../new-history
```

## 工作方式

**历史构建**沿用 SWE-Together 的多轮交互设计。编程助手根据初始需求执行任务，模拟用户结合工作进展，在不同轮次引入约定、决策依据及后续变更。

**信息损失分析**以原始发言和工具结果为依据。数据集通过事件 ID 记录每次压缩或裁剪涉及的消息。原始消息移出上下文后，其中的事实仍可能保留在摘要或后续发言中。对照这些记录，可以追踪同一事实在不同阶段的表述和保留情况。

**历史问答**提供了一种评测方式。使用同一份历史和题面，可以按不同策略组织模型输入，再依据原始证据逐项评审回答。回答遗漏某项事实时，还需核对模型实际收到的上下文，才能判断该信息是否已丢失。重新生成历史后，问题和评分依据也需按实际交互确定。

## 回想插件对照实验

我们使用本数据集评测 [dsh-recollection](https://github.com/cqxsg/dsh-recollection)，比较关闭和开启历史检索时的回答。每组实验使用相同的提问前历史、题面和代码工作区快照。作答模型为 DeepSeek-V4.1-Flash-1017。

| 条件 | 作答时可用的信息 |
| --- | --- |
| 关闭插件（`off`） | 当时保留的上下文，可通过 `terminal` 访问代码工作区 |
| 开启插件（`on`） | 在上述基础上，还可通过 `recall_search` 和 `recall_read` 查找、读取历史记录 |

本实验采用 LLM-as-a-Judge 策略，由智能体依据题目、评分要求、原始发言及工具结果逐项判定。工具调用记录用于核对模型实际找回的证据。

| 评定结果 | 关闭插件（`off`） | 开启插件（`on`） |
| --- | ---: | ---: |
| 完整满足 | 47（26.1%） | 158（87.8%） |
| 部分满足 | 52（28.9%） | 10（5.6%） |
| 与历史矛盾 | 75（41.7%） | 12（6.7%） |
| 缺失 | 6（3.3%） | 0（0.0%） |

每个条件包含 30 份回答，共 180 项判定。百分比按评分项计算，同一份回答的 6 项判定共享一段历史。[快捷键冲突案例](docs/scope_zh.md)分析了对话摘要中丢失的信息，并对比两份回答的评分与证据。全部输入、回答和评分见[对照实验记录](docs/cases_zh.md#dsh-recollection)。

复现实验时，推荐使用 DSH Recollection 0.1.2。插件配置和输入核对见 [DSH 执行适配](adapters/dsh/execution/README_zh.md#dsh-recollection)。

## 技术文档

| 主题 | 说明 |
| --- | --- |
| [数据格式](docs/format_zh.md) | 样本关系、事件标识、上下文变化与证据引用 |
| [执行评测](docs/execution_zh.md) · [执行接口](docs/execution_api_zh.md) | 输入选择与导出、自定义执行器、运行检测与结果 |
| [数据集构建](docs/construction_zh.md) | 多轮对话生成、评测问题设计、证据标注与构建接续 |
| [DSH 会话适配](adapters/dsh/README_zh.md) · [DSH 执行适配](adapters/dsh/execution/README_zh.md) | 导入和检查原生会话，在 DSH 中运行新实验 |
| [评测环境](environments/README_zh.md) | 资源准备、工作区快照与恢复 |

## 来源与许可

任务材料和代码环境基于 SWE-Together。本项目通过模拟交互生成长对话，并提供评测问题、对照实验中的回答及评分。评分衡量回答与历史证据的一致程度。SWE-Together 的任务完成度由其自身的评测流程判定。

本项目采用 [Apache-2.0](LICENSE)。上游版本、许可与归属见[第三方来源](environments/THIRD_PARTY_zh.md)。
