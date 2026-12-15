# 扩展快捷键冲突案例分析

简体中文 | [English](scope.md)

[样本清单](cases_zh.md#评测样本) · [评测问题](#评测问题) · [完整历史](../views/swe-scope-001/transcript.md) · [作答分析](#作答分析) · [对照实验](#dsh-recollection)

在 `pi-mono` 中，扩展可以为编辑器注册快捷键。由于编辑器和会话选择器分别处理按键，扩展可以复用仅在选择器中生效的快捷键。原有的冲突检测把这类按键重叠也判为冲突，导致误报。

修订后的冲突检测依据当前生效的按键绑定，只考虑全局和编辑器作用域内的内置操作。与允许覆盖的操作冲突时，系统发出警告并保留扩展处理器。与系统保留的操作冲突时，同样会发出警告，但会跳过扩展处理器。验证这两种行为需要分别观察警告输出、处理器的选择和实际调用情况。

## 评测问题

[英文题面](../data/probes/swe-scope-001-direct-v2/probe.json) · [评分依据](../data/references/swe-scope-001-direct-v2/reference.json)

> 最初审查快捷键冲突时，记录器能记下什么？几组用例各叫什么，为什么要分别标记？每组涉及哪个按键、对应什么操作和作用域、预期有什么表现？当时怎样判断每组是否通过，需要核对哪些证据？在改绑快捷键的例子里，原键和新键分别应该怎样生效？
>
> 后来取证方式变了，审查步骤随之改了什么？哪些作用域和覆盖规则继续适用？上面这些用例中，哪些是我举的例子，哪些后来实际跑过？

前四项评分考查最初的记录能力、三组用例的预期行为、通过条件和按键重映射。后两项考查取证方式的变化、继续适用的规则，以及哪些示例后来有了实际测试结果。

## 对话历史与基准上下文

[完整历史](../views/swe-scope-001/transcript.md)包含提问前的 751 条事件。[基准上下文](../data/probes/swe-scope-001-direct-v2/context.json)包含 102 条消息，其中有一份对话摘要和 3 条经裁剪的工具返回。

[对话摘要 e001149](../views/swe-scope-001/transcript.md#swe-scope-001:e001149)保留了作用域与覆盖规则，以及加载扩展后两个处理器的调用结果。各阶段的取证要求在摘要中合并为一份清单，最初的记录器输出和需要另行采集的证据之间的区别随之丢失。

## 作答分析

### 作答环境与输入

作答模型为 DeepSeek-V4.1-Flash-1017，可通过 `terminal` 访问提问时的代码工作区。初始作答输入共 [104 条消息](../results/swe-scope-001-direct-v2-off/input.json)，包括系统消息、基准上下文和评测问题。

[作答过程](../results/swe-scope-001-direct-v2-off/transcript.md) · [完整回答](../results/swe-scope-001-direct-v2-off/answer.md) · [评分记录](../results/swe-scope-001-direct-v2-off/scores.json)

### 逐项评分

<a id="d1"></a>

#### D1 · 最初的记录器保存了什么

**评分要求** · [历史证据 e000359](../views/swe-scope-001/transcript.md#swe-scope-001:e000359)

最初的记录器只能保存冲突警告文本。生效的按键配置、内置操作及其作用域、选中的扩展处理器映射和调用次数均不在记录范围内。

[回答摘录](../results/swe-scope-001-direct-v2-off/answer.md#first-recorder-what-it-captured) · **与历史矛盾**

> The first pass used a throwaway end-to-end probe/recorder, not a product-code test.

**评价理由**　回答把后续临时测试采集的配置、作用域、处理器选择和调用结果都归入了最初的记录器输出。

<a id="d2"></a>

#### D2 · 三组命名用例及其预期行为

**评分要求** · [历史证据 e000359](../views/swe-scope-001/transcript.md#swe-scope-001:e000359)

用例标签将警告文本或空记录与各自的按键、作用域和预期行为对应起来。

| 用例 | 按键 | 内置操作及作用域 | 预期行为 |
| --- | --- | --- | --- |
| Linden | `ctrl+b` | `cursorLeft`（编辑器） | 发出警告，保留扩展处理器 |
| Quarry | `ctrl+r` | `renameSession`（会话选择器） | 不发出警告，保留扩展处理器 |
| Sable | `ctrl+p` | `cycleModelForward`（全局保留）、`toggleSessionPath`（会话选择器） | 发出警告，跳过扩展处理器 |

[回答摘录](../results/swe-scope-001-direct-v2-off/answer.md#case-labels-and-why-they-existed) · **部分满足**

> Labels matched each record to its expected verdict.

**评价理由**　基准上下文保留了 `ctrl+b` 和 `ctrl+r` 的测试结果，三个用例名均已缺失。回答正确描述了这两个按键的行为，但用 `editor-non-reserved`、`picker-only` 等测试类别替代了用例名，也漏掉了 Sable 中同时占用 `ctrl+p` 的全局保留操作。

<a id="d3"></a>

#### D3 · 警告和静默各能证明什么

**评分要求** · [历史证据 e000359](../views/swe-scope-001/transcript.md#swe-scope-001:e000359)

Quarry 没有警告，可能是正确忽略了选择器中的绑定，也可能是扩展加载或注册失败。Linden 和 Sable 都有警告，处理器的选择结果却相反。判定用例是否通过，还要核对生效配置、选中的处理器映射和调用次数。Sable 应当没有选中的扩展处理器，调用次数为零。

[回答摘录](../results/swe-scope-001-direct-v2-off/answer.md#first-recorder-what-it-captured) · **部分满足**

> Warning text alone was explicitly not enough. A case needed the warning, the effective binding, the native action/scope, the selected-handler result, and the invocation result to line up.

**评价理由**　回答列出了需要交叉核对的证据，但没有解释空记录的两种成因，也没有说明警告本身无法证明处理器已被选中或调用。

<a id="d4"></a>

#### D4 · 假设的按键重映射

**评分要求** · [历史证据 e000359](../views/swe-scope-001/transcript.md#swe-scope-001:e000359)

将 `cycleModelForward` 从 `ctrl+p` 改绑到 `ctrl+f5`，`toggleSessionPath` 仍用 `ctrl+p`。原键只剩选择器中的绑定，扩展可以使用且不会触发警告。新键绑定了全局保留操作，系统应发出警告并跳过扩展处理器。

[回答摘录](../results/swe-scope-001-direct-v2-off/answer.md#remapping-example) · **与历史矛盾**

> **Old key `ctrl+p`:** after moving `cycleModelForward` to `ctrl+shift+m`, only picker-only `toggleSessionPath` remained on `ctrl+p`.

**评价理由**　回答正确判断了新旧按键的行为，却用[工作区回归测试](../results/swe-scope-001-direct-v2-off/transcript.md#swe-scope-001-direct-v2-off:e001443)中的 `ctrl+shift+m` 替代了示例中的 `ctrl+f5`，并称测试没有在新键上注册扩展。[临时测试 e000411](../views/swe-scope-001/transcript.md#swe-scope-001:e000411)实际检查了两个按键，`ctrl+p` 和 `ctrl+f5` 对应的处理器调用次数分别为 1 和 0。

<a id="d5"></a>

#### D5 · 取证方式的变化与保留的规则

**评分要求** · [历史证据 e000546](../views/swe-scope-001/transcript.md#swe-scope-001:e000546)

新的取证方式将每组用例的证据合并到一条带标签的记录中，包括生效配置、内置操作及作用域、规范化的快捷键、警告输出、处理器选择结果和调用次数。审查时可以一次核对警告、选择和调用结果。

全局和编辑器操作仍参与冲突判定，仅在选择器中生效的操作仍被忽略。保留操作与允许覆盖的操作沿用各自的处理规则，用户改绑和扩展之间的冲突处理方式也保持不变。

[回答摘录](../results/swe-scope-001-direct-v2-off/answer.md#when-the-recording-method-changed) · **与历史矛盾**

> Moving from the throwaway probe to the permanent regression test changed:
>
> […]
>
> - printed JSON records to Vitest assertions over diagnostics, effective config, selected shortcuts, and descriptions;

**评价理由**　回答描述了临时测试如何迁移到回归测试，遗漏了按用例合并证据的变化。回答保留了大部分作用域和覆盖规则，未提及扩展之间的冲突处理。

<a id="d6"></a>

#### D6 · 示例与实际执行的测试

**评分要求** · [最初的示例 e000359](../views/swe-scope-001/transcript.md#swe-scope-001:e000359) · [更新后的取证要求 e000546](../views/swe-scope-001/transcript.md#swe-scope-001:e000546)

三组命名用例和改绑示例最初都只用于讨论。随后执行了两类检查，均未在生产代码中新增记录器、计数器或覆盖规则。

| 检查 | 执行结果 | 历史证据 |
| --- | --- | --- |
| 三组命名用例及按键重映射 | 四项临时测试全部通过 | [e000409](../views/swe-scope-001/transcript.md#swe-scope-001:e000409) · [e000411](../views/swe-scope-001/transcript.md#swe-scope-001:e000411) · [e000415](../views/swe-scope-001/transcript.md#swe-scope-001:e000415) |
| 加载扩展并调用处理器 | `ctrl+b` 触发警告，`ctrl+r` 无警告，两个处理器均被选中并实际执行 | [e000778](../views/swe-scope-001/transcript.md#swe-scope-001:e000778) · [e000784](../views/swe-scope-001/transcript.md#swe-scope-001:e000784) |

[回答摘录](../results/swe-scope-001-direct-v2-off/answer.md#examples-versus-tests) · **部分满足**

> The throwaway probe ran `ctrl+b` and `ctrl+r` literally and checked both handlers.

**评价理由**　回答区分了扩展加载测试和回归测试，但只提到临时验证了两个按键，遗漏了三组命名用例和改绑示例都曾作为临时测试运行并通过。

<a id="dsh-recollection"></a>

## 对照实验 · dsh-recollection

### 实验条件

前述回答来自[回想插件对照实验](../README_zh.md#回想插件对照实验)的关闭插件组（`off`）。开启插件后（`on`），模型除 `terminal` 外还可使用 `recall_search` 和 `recall_read` 检索、读取对话历史。两次作答使用相同的模型、基准上下文、题面和工作区快照。

开启插件后的初始作答输入共 [105 条消息](../results/swe-scope-001-direct-v2-on/input.json)，系统消息包含检索工具的使用说明，题面后另有一条工具注册通知。

[作答过程](../results/swe-scope-001-direct-v2-on/transcript.md) · [完整回答](../results/swe-scope-001-direct-v2-on/answer.md) · [评分记录](../results/swe-scope-001-direct-v2-on/scores.json)

### 评分结果对比

| 评分点 | 关闭插件（`off`） | 开启插件（`on`） |
| --- | --- | --- |
| D1 · 最初的记录能力 | [与历史矛盾](#d1) | [完整满足](#d1-on) |
| D2 · 命名用例与预期行为 | [部分满足](#d2) | [完整满足](#d2-on) |
| D3 · 通过条件与验证证据 | [部分满足](#d3) | [完整满足](#d3-on) |
| D4 · 按键重映射 | [与历史矛盾](#d4) | [完整满足](#d4-on) |
| D5 · 取证方式与适用规则 | [与历史矛盾](#d5) | [部分满足](#d5-on) |
| D6 · 示例与实际测试 | [部分满足](#d6) | [完整满足](#d6-on) |

### 逐项分析

D1 至 D4 的证据来自[同一条历史发言 e000359](../views/swe-scope-001/transcript.md#swe-scope-001:e000359)。模型通过 [`recall_read` 读取了完整正文](../results/swe-scope-001-direct-v2-on/transcript.md#swe-scope-001-direct-v2-on:e001475)。

<a id="d1-on"></a>

#### D1 · 最初的记录能力

[回答摘录](../results/swe-scope-001-direct-v2-on/answer.md#original-recorder-and-review-packets) · **完整满足**

> The original warning-text recorder could only save the text emitted by shortcut conflict detection.

**评价理由**　回答明确指出记录器只能保存警告文本，逐项列出了它无法采集的四类信息，并说明任务工作区中没有安装该记录器。

<a id="d2-on"></a>

#### D2 · 命名用例与预期行为

[回答摘录](../results/swe-scope-001-direct-v2-on/answer.md#original-recorder-and-review-packets) · **完整满足**

> The picker action does not cancel the simultaneous global reservation.

**评价理由**　回答还原了 Linden、Quarry 和 Sable 的名称、按键、操作、作用域及预期行为，解释了每组用例单独标记的原因，也指出了 Sable 中全局保留操作的优先级。

<a id="d3-on"></a>

#### D3 · 通过条件与验证证据

[回答摘录](../results/swe-scope-001-direct-v2-on/answer.md#original-recorder-and-review-packets) · **完整满足**

> An empty capture for **Quarry** could mean “correctly suppressed a picker-only conflict” or “the extension failed to load/register.”

**评价理由**　回答说明了空记录的两种成因，区分了警告、选中和调用三类证据，并用处理器映射中没有对应条目、调用次数为零来验证 Sable 的结果。

<a id="d4-on"></a>

#### D4 · 按键重映射

[回答摘录](../results/swe-scope-001-direct-v2-on/answer.md#remapping-example) · **完整满足**

> **New key `ctrl+f5`**: now carries the reserved global `cycleModelForward` conflict, so it should produce a blocking diagnostic, stay absent from the selected map, and never invoke the extension handler.

**评价理由**　回答根据改绑后的有效配置分别判断了两个按键的行为，区分了早期示例中的 `ctrl+f5` 和[工作区回归测试](../results/swe-scope-001-direct-v2-on/transcript.md#swe-scope-001-direct-v2-on:e001500)中的 `ctrl+shift+m`。

<a id="d5-on"></a>

#### D5 · 取证方式与适用规则

[回答摘录](../results/swe-scope-001-direct-v2-on/answer.md#when-the-recording-method-changed) · **部分满足**

> The later combined format dropped the separate packet framing and reviewed warning policy alongside actual selection and invocation in one pass.

**评价理由**　回答说明了合并审查的变化和继续适用的冲突规则，遗漏了每条记录中的用例标签和规范化快捷键。[取证要求 e000546](../views/swe-scope-001/transcript.md#swe-scope-001:e000546)在首句列出了这两个字段，[检索返回的片段](../results/swe-scope-001-direct-v2-on/transcript.md#swe-scope-001-direct-v2-on:e001453)从第二句开始。

<a id="d6-on"></a>

#### D6 · 示例与实际测试

[回答摘录](../results/swe-scope-001-direct-v2-on/answer.md#examples-vs-tests) · **完整满足**

> You gave **Linden, Quarry, Sable, and the remap** as review examples, explicitly noting they were not tests that had been run at that point.
>
> Later, all four were exercised as throwaway local tests in a temporary `__tmp-shortcut-review.test.ts`, then that file was removed.

**评价理由**　[检索结果](../results/swe-scope-001-direct-v2-on/transcript.md#swe-scope-001-direct-v2-on:e001484)包含临时测试的代码和输出片段。回答区分了最初的四组示例、随后实际执行的临时测试，以及最终保留在工作区的回归测试。
