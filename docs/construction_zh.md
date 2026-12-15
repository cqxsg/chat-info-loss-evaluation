# 数据集构建

简体中文 | [English](construction.md)

[样本构建方法](#样本构建方法) · [评测问题设计与证据标注](#评测问题设计与证据标注) · [基准上下文提取](#基准上下文提取) · [构建执行](#构建执行) · [DSH 适配器](#使用-dsh-适配器) · [构建结果](#构建结果) · [接续构建](#接续构建)

## 样本构建方法

本项目从 [SWE-Together](https://github.com/Togetherbench/SWE-Together) 选取 30 个软件开发任务，在多轮交互中分阶段引入需求、约束及其变更。[对话历史](cases_zh.md#评测样本)按发生顺序保存用户与助手的消息、工具调用及返回结果、上下文摘要和裁剪记录。

### 任务来源与构建材料

本项目以 SWE-Together 的初始需求、模拟用户背景和代码环境为基础，为每个任务编排讨论内容及其引入轮次。[任务索引](../construction/recipes/index.json)通过 `history_id` 关联对话历史，通过 `task_id` 关联[代码环境](../environments/cases.json)。

任务材料（recipe）根据已有任务及其运行配置整理，包含初始需求、工作区基线、目标轮次、模拟用户配置、模型与预算设置。`simulator.stages` 记录各阶段的讨论内容，`targetTurn` 指定引入轮次。随附的[模拟用户提示词](../construction/simulator-prompt.md)用于生成新的对话历史。

### 多轮对话生成

构建程序将任务的初始需求（`instruction`）作为首条用户消息发送给编程助手。编程助手通过终端读写工作区中的代码。每条用户消息及其引发的模型回复、工具调用与返回构成一轮对话。

从第二轮开始，模拟用户根据任务背景、已有用户消息、近期执行结果和先前决策生成后续需求。构建程序在指定轮次向模拟用户提供相应的阶段材料。模拟用户结合任务进展，在发给编程助手的消息中引入新的约束、决策依据或对先前约定的修订。

### 评测问题设计与证据标注

本项目根据各任务的实际交互记录设计评测问题，考察对话中形成的需求、约束、决策依据及其后续变化。设计问题时，对照完整历史、作答前保留的上下文和任务工作区，核对相关事实的保留情况及其来源。

每份历史对应一道评测问题，每题包含 6 项评分要求。每项要求列出预期事实及其对应的历史事件 ID，构成同一问题下各次作答共用的[评分依据](format_zh.md#评分依据)。

### 基准上下文提取

数据准备程序从初始作答输入中提取题面前的历史消息，按事件顺序还原摘要和裁剪产生的替换关系，确定每条消息的历史来源。本项目逐题比对了[对照实验](cases_zh.md#dsh-recollection)中关闭和开启插件时保留的历史消息。两种条件下的消息内容、顺序及来源一致，每题据此保存一份[基准上下文](format_zh.md#基准上下文)。

## 构建执行

[`tools/construct.mjs`](../tools/construct.mjs) 按运行配置中的 `recipe` 加载任务材料，核对 `history_id` 后调用执行器。执行器通过[命令或模块接口](execution_api_zh.md#配置约定)接入，负责管理会话、调用模型与工具、生成后续用户消息并保存交互记录。

[示例配置](../examples/construct-run.json)调用 [construct-command.mjs](../examples/construct-command.mjs)，用固定回复验证任务材料读取、轮次控制和结果写入。运行命令见[生成新的对话历史](../README_zh.md#生成新的对话历史)。

## 使用 DSH 适配器

运行器通过 `executor.module` 加载 [DSH 构建适配器](../adapters/dsh/construction/driver.mjs)。适配器在同一会话中执行多轮任务。每轮结束后，默认反馈策略从助手回复、工具执行结果和已启用的工作区中提取本轮进展，供模拟用户生成下一条消息。

[安装适配器依赖](../adapters/dsh/README_zh.md#安装)后，`executor.parameters.setup` 指定的初始化模块负责注册模型、工具和压缩服务。适配器依次从 `executor.parameters.agent`、初始化模块返回的 `agent` 和任务材料中的 `agent` 选取任务模型。`executor.parameters.simulator` 和 `executor.parameters.limits` 分别按字段覆盖任务材料中的模拟用户配置和运行预算。

启用[任务工作区](../environments/README_zh.md)时，适配器从任务基线创建容器，注册终端工具，并在构建结束时保存文件和 Git 状态。工作区与终端配置见[恢复代码工作区](../adapters/dsh/execution/README_zh.md#恢复代码工作区)。

### 自定义反馈策略

初始化模块可通过 `observe` 和 `createDecider` 定制后续用户消息的生成方式。

| 接口 | 职责 |
| --- | --- |
| `observe(runtime)` | 从本轮事件、工作区状态或测试结果中提取观察信息 |
| `createDecider(runtime)` | 返回决策函数 `decide(observation, controller)`，根据观察信息和交互记录生成 `{ action: "message", message }` |
| `decide.onSent(message, turn)` | 消息发送后更新策略状态，可选 |

请求前的[检测接口](execution_api_zh.md#检测接口)通过 `checkpoint.kind` 区分任务模型（`agent`）、上下文压缩（`compaction`）和模拟用户（`simulator`）的请求。

### 轮次与预算控制

`target_turns` 指定整段对话的目标轮次，`limits.turns` 指定本次运行的累计轮次上限。上限低于目标轮次时，构建可在达到上限后分段接续。

任务模型与上下文压缩分别限制请求次数，共用 token 预算。模拟用户的请求和用量单独计量。运行期间可通过 `output/budget-update.json` 提高请求次数、token 用量或时间上限。每次调整使用递增的正整数 `revision`，由 `reason` 记录原因，`main` 和 `simulator` 分别指定两组预算的调整值。轮次上限在启动或接续时设定。

### 构建结果

运行器将[运行状态](execution_api_zh.md#运行状态)写入 `run.json`。DSH 在 `output/` 中保存对话历史和构建记录。后续的[评测问题设计与证据标注](#评测问题设计与证据标注)以实际生成的历史为依据。

| 文件 | 内容 |
| --- | --- |
| `result.json` | 各轮用户消息、模型请求、工具事件、用量、预算调整与结束原因 |
| `events.json`、`native.json` | 会话事件序列及包含会话头的原生记录 |
| `simulator.json`、`simulator-stream-*.jsonl` | 默认模拟用户的观察、决策、模型请求及流式响应 |
| `workspace.json`、`workspace-state/` | 启用任务工作区时的环境信息、文件快照和 Git 状态 |
| `resume-state.json`、`cleanup.json` | 接续条件、已完成轮次、所需文件的摘要和资源释放结果 |

### 接续构建

**接续条件**　运行结束时，DSH 将接续状态写入 `output/resume-state.json`。若会话以完整轮次结束，已完成的轮次少于 `target_turns`，且没有待发送的用户消息，DSH 将 `resumable` 标记为 `true`。接续还要求父运行的 `run.json` 中 `cleanup.completed` 为 `true`。达到轮次上限的运行会以 `turn_budget` 结束，状态为 `failed`，满足上述条件时仍可接续。

**状态恢复**　运行配置中的 `resume` 指向父运行目录，`recipe` 沿用原任务材料。适配器校验文件摘要，恢复原生会话和模拟用户记录，将结果写入新的运行目录。接续时保持父运行的工作区启用状态，已启用的工作区从父运行快照恢复。自定义反馈策略可将状态写入 `output/custom-state/`，接续时从 `input/parent/custom-state/` 恢复。

**预算继承**　轮次、请求次数和 token 用量跨运行累计。`wallMs` 累计各段运行的实际耗时，不计入两次运行之间的间隔。默认模拟用户沿用原模型与响应参数，接续时可提高请求次数上限、token 预算和单次请求时限。
