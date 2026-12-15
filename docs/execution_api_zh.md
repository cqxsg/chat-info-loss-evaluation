# 执行接口

简体中文 | [English](execution_api.md)

[配置约定](#配置约定) · [执行上下文](#执行上下文) · [输入文件](#输入文件) · [命令接口](#命令接口) · [模块接口](#模块接口) · [检测接口](#检测接口) · [运行状态](#运行状态) · [中断与清理](#中断与清理)

[执行评测](execution_zh.md)与[构建对话历史](construction_zh.md)共用同一套运行器。输入由任务类型决定，执行器与检测脚本共享调用约定和运行记录格式。

## 配置约定

评测与构建的运行配置均为 JSON 对象。

| 适用范围 | 必填字段 | 可选字段 |
| --- | --- | --- |
| 通用 | 格式版本 `format_version: 1`、实验名称 `condition`（非空字符串）、执行器 `executor` | `metadata` 对象记录实验信息，`checks` 数组声明[运行检测](#检测接口) |
| 评测 | `probe_id` 指定评测问题 | `input` 选择[评测输入](#评测输入)，默认为 `history` |
| 构建 | `history_id` 标识对话历史，`recipe` 指向[任务材料](#构建输入) | `resume` 指向父运行目录 |

执行器 `executor` 和 `checks` 中的各项检测分别选择 `command` 或 `module`，两者互斥。每项检测还包含 `id`、`stage` 和 `on_failure`。

| 配置 | 约定 |
| --- | --- |
| `command` | 非空字符串数组，首项是程序，其余项是参数。进程继承当前环境，按 PATH 查找程序，需要 shell 时显式调用 |
| `cwd` | 仅用于命令，默认为配置文件所在目录 |
| `module` | 支持以 `./` 或 `../` 开头的相对路径、绝对路径、文件 URL 和包名 |
| `parameters` | 可选的 JSON 对象，原样传给当前执行器或检测脚本 |
| `timeout_ms` | 以毫秒为单位的整数，最大值为 `2147483647`。执行器默认为 `0`，表示不限时。检测默认为 `30000`，最小值为 `1` |

`cwd`、`module`、`recipe` 和 `resume` 中的相对路径以配置文件所在目录为基准。运行器为每次运行新建输出目录，该目录与数据集目录及接续时的父运行目录相互独立。

## 执行上下文

命令通过标准输入接收一个 JSON 对象，模块通过函数参数接收相同的上下文。

| 字段 | 内容 |
|---|---|
| `format_version` | 上下文格式版本，当前为 `1` |
| `run_id`、`condition` | 运行标识与实验名称 |
| `probe_id` | 评测上下文中的问题标识 |
| `history_id`、`kind` | 构建上下文中的历史标识与固定值 `kind: "construction"` |
| `metadata` | 运行配置中的实验说明 |
| `parameters` | 当前执行器或检测脚本的自定义参数 |
| `input_dir`、`output_dir` | 输入目录和结果子目录的绝对路径 |
| `config_dir` | 配置文件所在目录的绝对路径 |
| `run` | 当前运行记录快照，包含输入来源和文件摘要 |

## 输入文件

### 评测输入

`tools/run.mjs` 与 `tools/prepare-input.mjs` 共用以下输入格式。

| 文件 | 内容 |
|---|---|
| `probe.json` | `format_version`、`probe_id`、`history_id`、`question`、`history_end_exclusive`、`selection` 和 `attachments` |
| `history.jsonl` | 评测提问前的执行历史，包括消息、工具调用及结果、摘要和裁剪记录。`history` 模式或附加历史时提供 |
| `context.json` | 仅 `context` 模式提供。唯一字段 `messages` 为题前有序消息，每条含 `role`、`origin`、`content` 及适用的 `tool_call_id` 和 `is_error`。数据集内的 `source` 留在宿主端 |
| `recorded-input.json` | `recorded` 模式提供[初始作答输入](format_zh.md#初始作答输入)中的 `messages`、`tools`、`tool_history` 和 `model` |
| `attachments/` | 所选内容引用的附件，路径记录在 `probe.json` 中 |

`probe.json` 中的 `selection` 保存规范化后的 `input`。`history` 和 `context` 模式的 `input` 仅含 `kind`，题面由 `probe.json` 的 `question` 字段提供。`context` 仅导出消息中引用的附件。

`recorded` 模式通过 `input.condition` 选择已有实验的初始作答输入，`messages` 中已包含题面。`input.include_history` 默认为 `false`，设为 `true` 时另附提问前的完整历史 `history.jsonl`。

当前可选的作答记录来自 [dsh-recollection 对照实验](cases_zh.md#dsh-recollection)，对应的 `input.condition` 取值为 `off` 和 `on`。`tools/load.mjs` 的独立导出格式见[回想插件对照实验输入](execution_zh.md#回想插件对照实验输入)。

### 构建输入

| 文件 | 内容 |
|---|---|
| `construction.json` | 运行配置选定的 recipe，包含初始需求、目标轮次及所选构建程序使用的任务材料 |
| `resume.json` | 接续时提供，`parent` 字段为父运行目录的绝对路径 |
| `parent/` | DSH 接续准备阶段复制的父运行记录、工作区及自定义状态 |

[任务材料](construction_zh.md#任务来源与构建材料)包含格式版本 `format_version: 1`、历史标识 `history_id`、初始需求 `instruction` 和目标轮次 `target_turns`。`history_id` 与运行配置中的历史标识一致，`instruction` 为非空字符串，`target_turns` 为正整数。

可选的 `simulator.stages` 指定各阶段的引入轮次。`targetTurn` 的取值范围为 `2` 至 `target_turns`，每轮最多安排一个阶段。

## 命令接口

执行器通过标准输入接收执行上下文，将结果以 JSON 对象写入 `output_dir/result.json`。结果字段由执行器定义，执行成功时退出码为 `0`。

命令成功退出但缺少有效结果文件时，执行记为失败。非零退出时即使产生了有效的部分结果，也保留失败状态。

## 模块接口

执行模块导出 `stages` 和 `start`，可选导出 `prepare`。

| 导出项 | 约定 |
|---|---|
| `stages` | 内部检测阶段数组，可包含 `after_start`、`before_request`，也可为空 |
| `start(context, { signal, checkpoint })` | 必需，返回运行对象 |
| `prepare({ ...context, dataset, signal })` | 可选，在 `before_run` 前向输入目录补充派生材料。返回的元数据及输入文件摘要写入运行记录 |

`start` 返回的运行对象包含以下成员。

| 成员 | 约定 |
|---|---|
| `run()` | 必需，执行任务并写入 `output_dir/result.json` |
| `close()` | 必需，释放运行资源 |
| `runtime` | 可选，供进程内检测访问的实时对象 |
| `settle()` | 可选，在读取结果和执行结束检查前等待未完成工作收尾 |

声明 `after_start` 后，运行器在 `start` 返回时触发该阶段。声明 `before_request` 的模块在每次模型请求前调用检查点，并等待检测结束。

```js
await checkpoint('before_request', { runtime, data: request });
```

`data` 作为可序列化的 `checkpoint` 字段传给检测，`runtime` 只传给进程内检测。若检查点抛出停止错误，模块结束运行，不重试被阻止的请求。

`after_run` 在运行对象释放前执行，随后调用 `close()`。正常结束、失败和中断均进入收尾与清理流程。`start` 在返回前失败时，由模块释放已获取的资源。

## 检测接口

每项检测的 `id` 在同一份配置中唯一。`stage` 指定触发阶段，`on_failure` 支持 `record` 和 `stop` 两种失败处理策略。

| 阶段 | 触发时机 | 适用执行器 |
| --- | --- | --- |
| `before_run` | 通用输入与模块的派生材料准备完成后，执行器启动前 | 命令和模块 |
| `after_start` | `start` 已返回，`run()` 尚未调用 | 声明该阶段的模块 |
| `before_request` | 每次调用相应检查点时 | 声明并调用该检查点的模块 |
| `after_run` | 执行结束并尝试读取结果后，释放资源前 | 命令和模块 |

命令式检测从标准输入读取执行上下文，并接收 `stage`、`check_id` 以及执行器提供的 `checkpoint` 数据。标准输出仅返回一个 JSON 对象。

```json
{"status":"failed","message":"未找到预期工具","evidence":["output/tools.json"]}
```

| 字段 | 约定 |
|---|---|
| `status` | 必填，`passed` 或 `failed` |
| `message` | 必填，检测结论字符串 |
| `evidence` | 可选，证据路径或引用的字符串数组 |

检测程序正常执行完毕时，以退出码 `0` 结束，用 `status` 表达结论。标准输出上限为 1 MiB，调试信息写入标准错误。

模块式检测默认导出一个函数，接收上述上下文，以及 `signal` 和可选的 `runtime`，返回相同格式的结果。

同一阶段按配置顺序执行。`record` 记录未通过的检查并继续，`stop` 停止后续执行并使最终退出码非零。运行停止、失败或中断后，`after_run` 仍按各自时限执行。输入准备失败时，输入目录可能尚未生成。

### 检测状态

`checks.jsonl` 保存检测标识、阶段、失败策略、状态、结论及证据引用。

| 状态 | 含义 |
|---|---|
| `passed`、`failed` | 脚本返回的检测结论 |
| `error` | 程序非零退出、启动异常或返回格式无效 |
| `timed_out`、`interrupted` | 检测超时或被中断 |
| `unavailable` | 执行器不支持该阶段，或执行完成后仍未到达所声明的阶段 |
| `skipped` | 运行停止、失败或中断后未执行的检查 |

`stop` 策略作用于除 `passed` 和 `skipped` 外的状态。结束检查的结论与已经生成的回答一同保留。

## 运行状态

新运行目录的 `run.json` 保存运行标识、配置元数据、输入来源与摘要、执行记录、结果引用和检测汇总。数据集内的 `results/<run_id>/run.json` 记录已有作答关联的样本、输入、过程、回答和评分，格式见[实验记录](format_zh.md#实验记录)。

| 字段 | 含义 |
|---|---|
| `status` | 执行状态，见下表 |
| `result` | 有效结果文件的相对路径 |
| `error` | 运行错误信息（发生错误时） |
| `stopped_by` | 要求停止的检测标识 |
| `cleanup` | 模块清理结果 |
| `exit_code` | 最终退出码 |

| 状态 | 含义 |
|---|---|
| `preparing`、`ready`、`running` | 输入准备中、已准备就绪、正在执行 |
| `completed` | 执行完成并生成有效结果 |
| `failed` | 执行异常或结果无效 |
| `stopped` | 检测要求停止执行 |
| `timed_out`、`interrupted` | 执行超时或被中断 |

执行完成、没有检测要求停止且清理未失败时，最终退出码为 `0`。结束检查要求停止或清理失败时，已完成的执行仍保留 `completed` 状态，最终退出码为非零。`record` 策略下的检测失败可以与执行成功同时存在。

## 中断与清理

SIGINT 或 SIGTERM 请求中断运行，保存已有记录并执行结束检查。命令超时或中断时，Windows 上终止所启动的进程树，POSIX 上终止对应进程组。

模块和进程内检测通过 `signal` 响应取消，并等待工作结束。它们与运行器共享进程，应避免阻塞事件循环。需要强制终止进程树时，使用命令方式。远程服务或独立创建的资源由执行器管理。

程序可直接调用以下两个入口。

| 用途 | 导出函数 |
|---|---|
| 评测 | [tools/run.mjs](../tools/run.mjs) 的 `runEvaluation({ dataset, configPath, output, signal })` |
| 构建 | [tools/construct.mjs](../tools/construct.mjs) 的 `runConstruction({ configPath, output, signal })` |

`signal` 是可选的 AbortSignal。
