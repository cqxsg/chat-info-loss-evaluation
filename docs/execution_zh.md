# 执行评测

简体中文 | [English](execution.md)

[评测输入](#评测输入) · [评测执行](#评测执行) · [导出评测数据](#导出评测数据) · [运行结果与评审](#运行结果与评审) · [接口参考](execution_api_zh.md)

每次运行对应[样本清单](cases_zh.md#评测样本)中的一道评测问题。同一问题的多份回答共用一组[评分依据](format_zh.md#评分依据)，可用于比较不同上下文处理方法的效果。

## 评测输入

[运行配置](execution_api_zh.md#配置约定)通过 `probe_id` 指定问题，通过 `input.kind` 选择执行器收到的材料。

| `input.kind` | 输入材料 | 典型用途 |
| --- | --- | --- |
| `history`（默认） | 题面和提问前的完整[对话历史](format_zh.md#对话历史) | 比较不同的历史筛选、压缩或索引策略 |
| `context` | 题面和[基准上下文](format_zh.md#基准上下文)中按顺序保留的历史消息 | 比较不同模型在相同可见信息下的回答 |
| `recorded` | 已有实验的[初始作答输入](format_zh.md#初始作答输入)，包括消息、工具声明、工具声明历史和模型设置 | 在已有请求的基础上更换模型或调整工具配置 |

`history` 和 `context` 直接取自样本，题面单独保存在 `probe.json` 中。`context` 保留已生效的摘要和裁剪结果，消息与历史事件的对应关系保存在数据集内。

`recorded` 模式通过 `input.condition` 选择已有作答，配置顶层的 `condition` 标识本次实验。所选作答的初始消息序列已包含题面。启用 `input.include_history` 后，运行器另附完整的提问前历史，初始消息序列保持不变。

## 评测执行

### 运行器与执行器

[运行器](../tools/run.mjs)按配置自动准备输入、调用执行器、执行检测并保存运行记录。执行器负责组织上下文和调用模型，并决定加载哪些插件和工具。

运行器支持两种接入方式。[`executor.command`](execution_api_zh.md#命令接口) 启动独立进程，执行器从标准输入读取执行上下文。[`executor.module`](execution_api_zh.md#模块接口) 在运行器进程内加载 JavaScript 模块，通过函数参数传递执行上下文。

本页命令均从数据集根目录执行，输出目录须位于数据集之外且尚未创建。随附的[文本问答配置](../examples/model-run.json)使用基准上下文，从环境变量 `RECALL_API_URL`、`RECALL_MODEL` 和 `RECALL_API_KEY` 读取 Chat Completions 请求地址、模型名称和密钥。

```sh
node tools/run.mjs . examples/model-run.json ../model-run
```

### 随附执行器

| 执行器 | 支持的输入 | 执行方式 |
| --- | --- | --- |
| [历史读取程序](../examples/history-reader.mjs) | `history` | 在事件正文中查找指定文本，返回事件总数和匹配的事件 ID。[示例配置](../examples/command-run.json)用于验证命令接口 |
| [文本问答执行器](../examples/model-executor.mjs) | 无附件的 `context` | 按原顺序将历史消息序列化为 JSON 文本，与题面合成一条用户消息发送给模型。历史工具调用以文本形式保留 |
| [DSH 执行适配器](../adapters/dsh/execution/README_zh.md) | `history`、`recorded` | 根据对应的 DSH 原生会话重建提问前的上下文，可加载插件并在代码工作区中调用工具 |

### 运行检测

运行配置中的 `checks` 可在执行前（`before_run`）和执行后（`after_run`）触发检测。历史读取程序的[输入检测](../examples/check-input.mjs)在执行前检查题面是否为空。

模块还可提供内部检查点。文本问答执行器和 DSH 执行适配器均支持在模型请求发出前（`before_request`）核对实际输入。DSH 还支持在会话启动后（`after_start`）检查已加载的工具。检测结果和失败处理见[检测接口](execution_api_zh.md#检测接口)。

## 导出评测数据

### 通用评测输入

独立程序可通过 [`tools/prepare-input.mjs`](../tools/prepare-input.mjs) 导出与运行器相同的[输入文件](execution_api_zh.md#评测输入)。每份输入包含 `probe.json` 和所选内容引用的附件。

```sh
node tools/prepare-input.mjs . swe-checkpoint-001-direct-v2 ../context-input --context
```

默认导出提问前的完整历史 `history.jsonl`。`--context` 将基准上下文中的消息写入 `context.json`。

`--recorded off` 或 `--recorded on` 将对应条件的初始作答输入写入 `recorded-input.json`。两种条件下均由 `--include-history` 控制是否另附 `history.jsonl`。

### 回想插件对照实验输入

[`tools/load.mjs`](../tools/load.mjs) 的命令行入口沿用 [dsh-recollection 对照实验](cases_zh.md#dsh-recollection)中的检索范围。关闭插件（`off`）和开启插件（`on`）两种条件均导出初始作答输入 `input.json`，仅 `on` 另附供检索的 `retrieval/history.jsonl`。

```sh
node tools/load.mjs . swe-scope-001-direct-v2 on ../scope-on-input
```

此处的 `probe.json` 记录版本、问题标识、实验条件和附件清单，题面位于 `input.json` 的消息序列中。

## 运行结果与评审

每次运行独立保存配置 `config.json`、输入 `input/` 和输出 `output/`。`run.json` 记录[运行状态](execution_api_zh.md#运行状态)和结果路径，`checks.jsonl` 记录检测结论，`logs/` 保存外部命令日志。

执行器将结果写入 `output/result.json`，字段由执行器定义。文本问答执行器将回答保存在 `answer` 字段中，并将请求和响应分别写入 `output/request.json` 和 `output/response.json`。

`reference.json` 按评分项列出回答应包含的事实，并通过事件 ID 关联历史证据。新回答的评审方法由实验设计决定。[快捷键冲突案例](scope_zh.md)展示了同一问题下两份回答的逐项判定和评价理由。

`node tools/scores.mjs` 按问题和实验条件汇总数据集已有的[评分结果](format_zh.md#评分结果)。
