# DSH 会话适配

简体中文 | [English](README.md)

[会话包格式](#会话包格式) · [内容映射](#内容映射) · [安装](#安装) · [导入与检查](#导入与检查) · [运行检查](#运行检查)

[数据索引](../../catalog.json)的 `native_sessions` 列出 90 份 DSH 原生会话包。每个[评测样本](../../docs/cases_zh.md#评测样本)对应一份提问前的主历史会话。[dsh-recollection 对照实验](../../docs/cases_zh.md#dsh-recollection)还为每个样本保存了关闭（`off`）和开启（`on`）插件时的两份完整作答会话。DSH 从会话包恢复交互记录，推导有效消息和工具声明历史。

导入作答会话时，DSH 恢复包括最终回答在内的完整事件序列。`input_boundary` 标记重建[初始作答输入](../../docs/format_zh.md#初始作答输入)所用的事件范围。该输入也可[独立导出](../../docs/execution_zh.md#导出评测数据)。

使用 DSH 开展新实验见[执行适配](execution/README_zh.md)，生成新历史见[数据集构建](../../docs/construction_zh.md#使用-dsh-适配器)。

## 会话包格式

主历史会话包以 `history_id` 为目录名，作答会话包以 `run_id` 为目录名。包内文件路径均相对于会话包目录。

| 文件 | 内容 |
| --- | --- |
| `session.v4.jsonl` | 采用 DSH 原生会话格式 v4，使用 UTF-8 编码。首行为会话头，后续各行按顺序记录事件 |
| `mapping.json` | 会话标识、历史边界、事件映射、加载结构及附件信息 |
| `attachments/<attachment_id>.bin` | 注册附件的原始字节 |
| `export.json` | 格式版本、会话 ID，以及其他包内文件的字节数和 SHA-256 |

`mapping.json` 记录会话边界、事件和附件的对应关系。

| 字段 | 含义 |
| --- | --- |
| `format_version`、`session_id`、`history_id`、`role` | 格式版本、会话标识、所属历史及会话类别 |
| `history_end_exclusive` | 主历史前缀的结束位置，不包含最终合成的加载结束标记 |
| `records` | 通用事件 `event_id` 与原生事件 `seq` 的对应关系 |
| `structural_records` | DSH 加载所需的结构事件，记录 `seq` 及其用途 |
| `input_boundary.end_exclusive` | 作答活动之前的前缀结束位置，包含提问及作答前的上下文变化 |
| `input_boundary.question_event_id` | 该次作答实际收到的问题事件 |
| `attachments` | 附件标识、包内路径、媒体类型、大小和摘要 |
| `attachment_occurrences` | 每次附件引用的 `seq`、`block_index`、`attachment_id` 及可选的 `alt` 文本 |

原生位置从 `0` 开始，不计 JSONL 首行的会话头。每个原生事件由 `records` 或 `structural_records` 覆盖一次。结构记录的用途包括 `tool_configuration`、`lifecycle`、`compaction_boundary` 和 `load_boundary`。

作答会话包含完整的父历史前缀。DSH 使用 `seq < input_boundary.end_exclusive` 的事件重建初始作答输入。`records` 通过 `event_id` 关联通用事件与原生事件的 `seq`。

每个 DSH 文件内容块都对应一条附件引用记录和一个注册资源。字段约束及引用规则见[数据格式定义](../../schemas/format.schema.json)。

## 内容映射

[`tools/native-export.mjs`](tools/native-export.mjs) 的 `buildNativeCase()` 将每组记录转换为三个原生会话包，沿用通用数据的内容选择和公开标识。导出时补齐轮次、步骤和压缩边界等结构事件，供 DSH 加载会话并恢复上下文。这些事件在 `structural_records` 中单独标记。

| 记录或字段 | 转换规则 |
| --- | --- |
| 会话头 | `id` 与会话包目录同名。导出时设置 `createdAt: 0`、`isSeeded: false`、`delegationDepth: 0`，省略来源工作目录和继承计数 |
| 消息与内容块 | 保留角色、正文、推理文本、工具调用与返回、错误标记及内容来源。消息、调用和压缩标识采用通用数据的公开映射。保留模型来源元数据 |
| 模型服务内部状态 | 不导出模型回放状态和推理签名。正文或工具参数中的同名字段按原始业务含义保留 |
| 附件内容块 | 保存原始字节，转换为 DSH `file` 引用，使用 `sha256:` 内容标识、公开文件名及字节数。引用位置和替代文本保存在映射中 |
| `assistant/message.stream` | 使用空数组，完整输出由消息内容保存 |
| `assistant/attempt` | 保留有效的部分输出，按顺序重编码为时间为零的 `chunk` 和 `block-end` 记录，包括未完成的工具参数。不触发工具执行，空尝试记录不导出 |
| 摘要与裁剪 | 保留实际摘要、选中的消息集合和替换关系。重映射 `shadowedSeqs`、`shadowedRange`、`surfaceOp` 及保留的 `sourceEventSeqs` |
| `request/header` | 保留工具声明及 `provider`、`model`、`maxTokens`、`reasoningEffort`。合并重复声明，同时保留序列重置及工具注册通知引用的请求头 |
| `turn/*`、`step/*` | 标记消息与工具交互所属的轮次和步骤。导出时生成的 `turn/end` 事件使用 `completed` 标记轮次结束 |
| `compaction/start`、`compaction/end` | 为保留的有效摘要生成配对边界 |
| `session/end-seed` | 生成确定的加载结束标记，恢复历史前缀时也补充该标记 |
| 时间戳与运行控制 | 事件及合成流的时间设为零。原始传输、用量、重试、权限、预算和运行遥测不进入会话包 |

事件记录保留空的系统、开发者和助手消息。DSH 推导有效消息时会过滤这些空消息。

## 安装

适配器需要 Node.js 24.14.0 或更高版本。DSH 和 Cordis 依赖版本见 [package.json](package.json) 和 [package-lock.json](package-lock.json)。以下命令从数据集根目录执行。

```sh
npm ci --prefix adapters/dsh --ignore-scripts --no-audit --no-fund
```

## 导入与检查

[session.mjs](tools/session.mjs) 的 `--import` 校验包内文件摘要、事件映射和 DSH 原生会话结构，将会话写入 JSONL 存储。`--check` 重新打开已导入的会话，核对元数据与事件，并推导有效消息。检查作答会话时还会恢复初始作答输入。两项操作均无需模型服务。

```powershell
node adapters/dsh/tools/session.mjs --export adapters/dsh/sessions/swe-checkpoint-001 --store C:/recall-store --cwd C:/recall-workspace --import
node adapters/dsh/tools/session.mjs --export adapters/dsh/sessions/swe-checkpoint-001 --store C:/recall-store --cwd C:/recall-workspace --check
```

`--export` 指向会话包目录。`--store` 和 `--cwd` 分别指定目标存储与会话工作目录的绝对路径，三个目录相互独立。`--cwd` 设置会话元数据并按需创建目录，原消息中的路径文本保持不变。恢复任务代码和依赖需使用[评测环境工具](../../environments/README_zh.md#恢复工作区)。

同一存储支持重复导入标识、元数据和内容均相同的会话。已有会话的内容或工作目录不同时，导入会被拒绝。更换工作目录时应使用新的存储。同一存储不支持并发导入。

### 附件恢复

导入时，注册附件复制到 `<store>/.recall-attachments/<session_id>/`，并核对字节数和 SHA-256。重新打开会话时会再次检查引用的附件。[native-runtime.mjs](tools/native-runtime.mjs) 的 `resolveStoredAttachment(store, sessionId, fileBlock.attachment)` 解析 DSH 文件引用，返回校验后的文件字节、媒体类型和本地路径。

## 运行检查

`node tools/check.mjs` 校验文件摘要、通用事件映射、父历史前缀及问题边界。`npm test --prefix adapters/dsh` 进一步检查 DSH 原生加载、有效消息和工具声明历史。

### 运行内核与插件检查

评测与构建共用 [DSH 运行内核](construction/runtime.mjs)。`createRuntime({ root, configure, prompt, signal })` 调用 `configure({ ctx, mount, signal })` 注册模型服务、工具与插件，返回 `{ ctx, close, configured }`，其中 `configured` 保存配置回调的返回值。

[smoke.mjs](construction/smoke.mjs) 使用预设响应检查工具调用、压缩后的历史检索、终端命令的成功与失败、超时清理、持久化及跨进程接续。该脚本在 Windows x64 上运行，依赖 Docker 和[推荐的回想插件](execution/README_zh.md#接入回想插件)。

脚本使用本地 Linux/amd64 镜像启动临时容器。镜像需包含 Bash、Python 3、`sleep` 和 `ps`，且未声明 Docker 数据卷。

```powershell
node adapters/dsh/construction/smoke.mjs --image $fixtureImage --output C:/recall-runtime-check
```

`$fixtureImage` 为本地镜像名，输出目录须为新目录。脚本通过 `DOCKER_HOST` 或当前 Docker context 连接 Docker。临时容器禁用网络和宿主目录挂载，根文件系统只读，临时目录可写。检查结束后删除容器，保留 `smoke.json`、日志和检查会话。
