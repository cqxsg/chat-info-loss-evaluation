# 第三方来源

简体中文 | [English](THIRD_PARTY.md)

任务材料与运行环境基于 [Togetherbench/SWE-Together](https://github.com/Togetherbench/SWE-Together/tree/e9ce8cfcbe2804a959799726f416e63686ea1824)，使用的提交为 `e9ce8cfcbe2804a959799726f416e63686ea1824`，采用 Apache-2.0 许可证。仓库保留了其[许可证原文](licenses/SWE-Together-LICENSE)。

本项目选取其中 30 个任务，沿用初始需求、模拟用户背景和代码环境，并在[构建材料](../construction/recipes/index.json)中加入分阶段的交互安排。对话历史、评测问题、作答与评分由本项目生成或整理。

[cases.json](cases.json) 记录任务版本和公开容器镜像的摘要，[acquisitions.json](acquisitions.json) 记录材料来源及内容摘要。镜像和构建工具从所记录的上游地址获取，任务材料与恢复后的工作区保留原有的许可证和版权声明。

[工作区资源包](resources.json)保存对话和评测过程中产生的文件变化。快照反映各次实验的工作区状态，上游项目的代码版本以任务基线为准。
