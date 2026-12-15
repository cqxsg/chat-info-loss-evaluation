# DSH 执行适配

简体中文 | [English](README.md)

[会话恢复](#会话恢复) · [运行配置](#运行配置) · [恢复代码工作区](#恢复代码工作区) · [运行检测与结果](#运行检测与结果) · [dsh-recollection 对照实验](#dsh-recollection)

[DSH 执行器](driver.mjs)从选定的历史或初始作答输入建立新的评测会话，记录本次运行的模型请求、工具交互和回答。

## 会话恢复

DSH 支持有对应[原生会话](../README_zh.md#会话包格式)的 `history` 和 `recorded` 输入。[输入准备模块](input.mjs)核对提问边界，将会话事件、题面和运行时上下文写入 `input/dsh-input.json`。

| 输入选择 | 会话来源 | 恢复内容 |
| --- | --- | --- |
| `history` | 主历史会话 | 提问前的完整原生事件 |
| `recorded`，`include_history: false`（默认） | 指定条件下的作答会话 | [初始作答输入](../../../docs/format_zh.md#初始作答输入)中保留的题前消息 |
| `recorded`，`include_history: true` | 指定条件下的作答会话 | 评测问题之前的完整原生事件 |

恢复完整原生事件时，DSH 根据摘要、裁剪和消息替换记录推导有效上下文。会话恢复完成后，执行器将评测问题作为新的用户消息发送给编程助手。

## 运行配置

运行器通过 [`executor.module`](../../../docs/execution_api_zh.md#模块接口) 加载 [driver.mjs](driver.mjs)。`executor.parameters.setup` 指向自定义的 JavaScript 初始化模块。两者的相对路径均以运行配置所在目录为基准。

初始化模块默认导出一个函数，接收 `{ ctx, mount, signal, parameters, context }`。模块通过 `ctx` 注册模型服务、凭据、工具和上下文策略，通过 `mount(plugin, config)` 加载插件。

执行器依次从 `executor.parameters.agent`、初始化模块返回的 `agent` 和原生会话中选取模型配置。`executor.parameters` 中的 `tools` 限定可用工具，`max_requests` 设置模型请求次数上限。

评测与历史构建共用 [DSH 运行内核](../construction/runtime.mjs)。DSH 根据 `executor.parameters.prompt` 和插件注册的内容生成系统提示，`personaPrefix` 默认为空。当前系统提示为空时，已有会话的系统消息保留在存档中，不进入新的模型请求。

[无插件示例](../examples/no-plugin.json)使用[预设响应](../examples/scripted-provider.mjs)验证会话恢复、请求发送和结果保存。[安装适配器依赖](../README_zh.md#安装)后，可从数据集根目录运行。

```sh
node tools/run.mjs . adapters/dsh/examples/no-plugin.json ../dsh-demo
```

## 恢复代码工作区

评测工作区恢复提问前的任务文件，Git 的 `HEAD`、索引和引用保持在任务基线。同一任务的不同实验条件共用一份[工作区快照](../../../environments/README_zh.md#工作区快照)。

`executor.parameters.workspace.root` 指向[已准备的任务环境目录](../../../environments/README_zh.md#准备资源)，相对路径以运行配置所在目录为基准。适配器按 `history_id` 定位任务。`history` 使用 `question-off`，`recorded` 按 `input.condition` 选择 `question-off` 或 `question-on`。[历史构建](../../../docs/construction_zh.md#使用-dsh-适配器)从任务基线开始，接续时恢复父运行保存的工作区。

适配器在容器中恢复工作区，注册 `terminal` 工具，并在运行结束后清理容器。以下配置位于 `executor.parameters` 中。

| 配置 | 运行约定 |
| --- | --- |
| `workspace` | `python` 指定恢复脚本使用的解释器，默认为 `python`。恢复时限 `timeout_ms` 默认为 600,000 毫秒。启用 `offline` 时使用本地镜像和构建缓存 |
| `terminal` | `cwd` 默认为任务目录。命令时限 `defaultTimeout` 默认为 300 秒，最长时限 `maxTimeout` 为 900 秒 |

终端每次调用都从 `cwd` 启动独立的 shell。文件改动在调用间保留，变量和目录切换仅在当前命令中生效。

## 运行检测与结果

DSH 在[通用检测阶段](../../../docs/execution_api_zh.md#检测接口)的基础上提供两个内部检查点。`after_start` 可检查会话和已注册的工具，`before_request` 可核对待发送的模型请求。

进程内检测通过 `runtime` 访问 `ctx`、`agent`、`input`、`events`、`requests` 和 `workspace`。在 `before_request` 阶段，进程内检测还可读取 `runtime.request`，命令式检测通过 `checkpoint` 接收请求记录。

`recorded` 模式可在 `before_request` 阶段启用 [check-retained-input.mjs](check-retained-input.mjs)。模型开始作答时，该脚本将本次请求与所选作答记录中的任务消息逐条对照，核对角色、内容、工具调用 ID 和错误标记。比对范围不含系统消息和工具注册通知。

| 路径 | 内容 |
| --- | --- |
| `output/result.json` | 回答内容块、请求总数、放行请求数及日志路径 |
| `output/requests.jsonl` | 模型请求内容、放行状态、结束原因、用量及错误 |
| `output/events.jsonl` | 恢复的会话事件与本次评测产生的事件，包括工具调用及结果 |
| `output/dsh/` | 本次运行的 DSH 原生存储 |
| `output/workspace.json` | 启用代码工作区时的环境与恢复信息 |
| `output/workspace-restore.stdout.log`、`output/workspace-restore.stderr.log` | 工作区恢复日志 |
| `output/cleanup.json` | 运行资源的释放结果 |

通用运行状态与检测记录见[运行结果与评审](../../../docs/execution_zh.md#运行结果与评审)。

<a id="dsh-recollection"></a>

## 应用示例 · dsh-recollection 对照实验

### 实验输入

两份示例配置均使用 `recorded` 输入，复用 [dsh-recollection 对照实验](../../../docs/cases_zh.md#dsh-recollection)中同一道问题的初始作答输入。`input.condition` 选择作答记录，`input.include_history` 决定会话恢复范围，本次运行加载的插件由初始化模块指定。

| 示例配置 | `input.condition` | `input.include_history` | 加载的插件 |
| --- | --- | --- | --- |
| [no-plugin.json](../examples/no-plugin.json) | `off` | `false`（默认） | 无 |
| [recollection/run.json](../examples/recollection/run.json) | `on` | `true` | DSH Recollection |

### 接入回想插件

推荐使用 DSH Recollection 0.1.2。

示例的[初始化模块](../examples/recollection/demo-setup.mjs)调用 [setup.mjs](../examples/recollection/setup.mjs) 加载插件，并注册提供预设响应的模型服务。预设响应依次触发 `recall_search` 和 `recall_read`。运行配置在会话启动后[检查工具注册](../examples/recollection/check-enabled.mjs)，在模型开始作答前核对任务消息。

```sh
npm ci --prefix adapters/dsh/examples/recollection --ignore-scripts --no-audit --no-fund
node tools/run.mjs . adapters/dsh/examples/recollection/run.json ../dsh-recollection-demo
```
