# 评测环境

简体中文 | [English](README.md)

[评测环境组成](#评测环境组成) · [准备资源](#准备资源) · [恢复工作区](#恢复工作区) · [校验环境](#校验环境) · [第三方来源](THIRD_PARTY_zh.md)

## 评测环境组成

本项目基于 SWE-Together 的任务环境，为每个软件开发任务提供代码仓库、运行依赖和开发工具。编程助手在 Linux/amd64 容器中读写代码、构建项目并运行测试。每个任务使用固定版本的 Docker 镜像，工作区快照记录任务目录相对于初始版本的文件变化及 Git 状态。

构建新的多轮对话时，编程助手从任务基线开始工作。基于已有对话开展评测时，可以恢复提问前的工作区，沿用之前各轮交互产生的代码和配置。作答后的快照用于检查评测期间的文件变化。

[任务索引](../construction/recipes/index.json)通过 `history_id` 和 `task_id` 关联对话历史与任务环境。[cases.json](cases.json) 记录各任务的基线、镜像、构建配置及工作区快照。

仅分析对话历史、上下文变化或已有作答时，可直接使用[通用数据](../docs/format_zh.md)。

## 准备资源

恢复任务环境需要上游任务材料、镜像构建依赖和工作区快照。[acquisitions.json](acquisitions.json) 记录上游材料及构建依赖的下载来源、版本和校验信息。

工作区快照包 `recall-workspaces.zip` 通过对应数据集版本的 GitHub Release 分发。[resources.json](resources.json) 记录资源包及其成员文件的字节数和 SHA-256 校验值。

资源准备工具 [prepare.py](prepare.py) 下载所选任务的材料和构建依赖，校验文件、解压快照包，并在新的资源目录中生成任务配置。运行该工具需要 Python 3.10 或更高版本。恢复工作区和校验环境还需要支持 Linux/amd64 容器的 Docker。

以下命令均从数据集根目录执行。

```sh
python environments/prepare.py --bundle /path/to/recall-workspaces.zip --output ../recall-prepared
```

默认准备全部任务。重复指定 `--task` 可选择多个任务，共享快照包仍会完整校验和解压。离线准备时，`--offline` 与 `--cache` 配合使用，从已有资源目录读取下载材料。仅获取上游任务材料时，可使用 `--sources-only` 并省略 `--bundle`。

## 恢复工作区

### 工作区快照

工作区恢复工具 [portable_restore.py](portable_restore.py) 从资源目录读取任务配置，在容器中恢复指定阶段的文件和 Git 状态。`--purpose` 按 `cases.json` 中的 `bindings` 选择快照，也可用 `--source` 直接指定来源标识。

| `--purpose` | 工作区文件 | 默认 Git 状态 | 适用场景 |
| --- | --- | --- | --- |
| `baseline` | 任务初始文件 | 任务基线 | 构建新的多轮对话 |
| `history` | 主历史结束时的文件 | 快照记录 | 检查对话期间的实现结果 |
| `question-off`、`question-on` | 提问前的文件 | 固定为任务基线 | 基于提问前的工作区开展评测 |
| `result-off`、`result-on` | 对应条件下作答后的文件 | 快照记录 | 检查作答期间的代码变化 |

`off` 和 `on` 分别表示 [dsh-recollection 对照实验](../docs/cases_zh.md#dsh-recollection) 中关闭和开启回想插件的条件。同一任务的 `question-off` 和 `question-on` 使用相同的工作区快照。

以下命令恢复 `dataclaw-anonymizer-tests` 在主历史结束时的工作区。

```sh
python environments/portable_restore.py dataclaw-anonymizer-tests --root ../recall-prepared --purpose history
```

### Git 状态恢复

恢复主历史或作答后的工作区时，工具默认采用 `--task-git`，恢复快照记录的文件、Git 提交、索引和引用。指定 `--baseline-git` 时，工具只将文件变化应用到任务基线上，保留初始的 Git 状态。

提问前的工作区固定使用基线 Git。编程助手可以读取此前各轮修改的文件，`HEAD`、索引和引用保持在任务起点。

### 容器运行环境

恢复工具按摘要定位上游镜像，本地缺少时自动拉取。需要额外构建的任务使用随附的 Dockerfile 和已校验的依赖生成镜像。离线恢复（`--offline`）使用本地已有镜像，并在构建时禁用网络。

任务容器运行时禁用网络，不挂载宿主目录。快照覆盖任务工作目录，外部构建输入按任务配置单独校验。

独立运行时，恢复工具返回包含容器名称、工作目录、快照标识、镜像、Git 提交和内容摘要的 JSON 对象。使用结束后，用返回的 `container` 值执行 `docker rm -f CONTAINER_NAME` 清理容器。[DSH 执行适配器](../adapters/dsh/execution/README_zh.md#恢复代码工作区)和[构建适配器](../docs/construction_zh.md#使用-dsh-适配器)自动管理容器的创建与清理。

## 校验环境

恢复工具校验任务基线、文件增删与修改、权限、符号链接及 Git 数据。批量校验工具 [verify.py](verify.py) 在临时容器中分别按基线 Git 和快照 Git 恢复所选快照，复核 Git 提交、内容摘要及容器隔离设置。每个任务生成一份 JSON 校验记录，检查结束后自动删除临时容器。

```sh
python environments/verify.py --root ../recall-prepared --output ../recall-receipts
```

默认校验资源目录中的全部任务和快照。`--jobs` 可指定一个以任务 ID 为键、快照 ID 数组为值的 JSON 文件，限定校验范围。
