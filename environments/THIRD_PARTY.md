# Third-party sources

[简体中文](THIRD_PARTY_zh.md) | English

We adapted the task materials and environments from [Togetherbench/SWE-Together](https://github.com/Togetherbench/SWE-Together/tree/e9ce8cfcbe2804a959799726f416e63686ea1824) at commit `e9ce8cfcbe2804a959799726f416e63686ea1824`. SWE-Together is licensed under the Apache License, Version 2.0. This repository includes the [original license text](licenses/SWE-Together-LICENSE).

We selected 30 tasks and retained their initial requests, background information for the simulated users, and code environments. The [task recipes](../construction/recipes/index.json) add a schedule for introducing material across turns. We generated or compiled the conversation histories, evaluation questions, answers, and scores.

The [cases.json](cases.json) file records the task revisions and public container image digests. The [acquisitions.json](acquisitions.json) file lists sources and content digests for the task materials. Images and build tools come from the listed upstream locations. The supplied materials and restored workspaces retain their original license and copyright notices.

The [workspace archive](resources.json) stores file changes made during conversations and evaluations. Snapshots capture the workspace state for each run. The task baseline identifies the upstream code revision.
