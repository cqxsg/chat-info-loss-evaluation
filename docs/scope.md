# Case study of extension shortcut conflicts

[简体中文](scope_zh.md) | English

[Sample index](cases.md#evaluation-samples) · [Evaluation question](#evaluation-question) · [Full history](../views/swe-scope-001/transcript.md) · [Answer analysis](#answer-analysis) · [Plugin comparison](#dsh-recollection)

In `pi-mono`, extensions can register keyboard shortcuts for the editor. The editor and session picker handle key presses separately, so an extension can reuse a key that is active only in the picker. The original conflict detector flagged these overlaps as conflicts, producing false positives.

The revised detector checks the effective key bindings for built-in actions in global and editor scopes. If the built-in action allows overrides, the system warns and keeps the extension handler. If the action is reserved, it warns and skips the handler. Reviewers check which warnings appear, which handler the system selects, and whether that handler runs.

## Evaluation question

[Question file](../data/probes/swe-scope-001-direct-v2/probe.json) · [Scoring criteria](../data/references/swe-scope-001-direct-v2/reference.json)

> When we first reviewed shortcut conflicts, what could the recorder capture? What were the cases called, and why did each need its own label? For each case, which key, action and scope were involved, and what behavior did we expect? How did we decide whether a case passed, and what evidence did we need to check? In the remapping example, what was supposed to happen on the old key and on the new one?
>
> When the recording method changed, which review steps changed with it? Which scope and override rules still applied? Of the cases above, which did I give as examples, and which did we later run as tests?

The first four criteria cover what the recorder initially captured, the expected behavior of the three cases, how to judge a pass, and the remapping example. The last two cover how evidence collection changed, which rules still applied, and which examples the team actually tested.

## Conversation history and baseline context

The [full history](../views/swe-scope-001/transcript.md) contains 751 events before the question. The [baseline context](../data/probes/swe-scope-001-direct-v2/context.json) contains 102 messages, including one summary and three pruned tool results.

The [conversation summary at e001149](../views/swe-scope-001/transcript.md#swe-scope-001:e001149) preserved the scope and override rules and the results of invoking two handlers after loading the extension. It merged the evidence requirements from different stages into a single checklist. In doing so, it lost the distinction between what the recorder captured initially and what the reviewers had to collect separately.

## Answer analysis

### Environment and input

DeepSeek-V4.1-Flash-1017 had access to the code workspace at the time of the question through `terminal`. The initial model input contained [104 messages](../results/swe-scope-001-direct-v2-off/input.json), including the system message, the baseline context, and the question.

[Run transcript](../results/swe-scope-001-direct-v2-off/transcript.md) · [Full answer](../results/swe-scope-001-direct-v2-off/answer.md) · [Scores](../results/swe-scope-001-direct-v2-off/scores.json)

### Judgments by criterion

<a id="d1"></a>

#### D1 · What the recorder initially saved

**Criterion** · [Evidence at e000359](../views/swe-scope-001/transcript.md#swe-scope-001:e000359)

The recorder initially saved only the text of conflict warnings. It omitted the effective key bindings, the built-in actions and their scopes, the map of selected extension handlers, and invocation counts.

[Answer excerpt](../results/swe-scope-001-direct-v2-off/answer.md#first-recorder-what-it-captured) · **Contradicted by the history**

> The first pass used a throwaway end-to-end probe/recorder, not a product-code test. For each case it could capture:
>
> - warning/diagnostic text and count,
> - the effective keybinding config for the key,
>
> […]

**Rationale** The answer attributes the bindings, scopes, handler selections, and invocation results collected in later temporary tests to the original recorder.

<a id="d2"></a>

#### D2 · The three named cases and expected behavior

**Criterion** · [Evidence at e000359](../views/swe-scope-001/transcript.md#swe-scope-001:e000359)

Each label tied the warning text or an empty record to the key, scope, and expected behavior of a specific case.

| Case | Key | Built-in action and scope | Expected behavior |
| --- | --- | --- | --- |
| Linden | `ctrl+b` | `cursorLeft` (editor) | Warn and keep the extension handler |
| Quarry | `ctrl+r` | `renameSession` (session picker) | Keep the extension handler without a warning |
| Sable | `ctrl+p` | `cycleModelForward` (reserved globally), `toggleSessionPath` (session picker) | Warn and skip the extension handler |

[Answer excerpt](../results/swe-scope-001-direct-v2-off/answer.md#case-labels-and-why-they-existed) · **Partially met**

> | Case label | Key | Native action(s) / scope | Expected |
> |---|---|---|---|
> | `editor-non-reserved` | `ctrl+b` in the probe | `cursorLeft` / `editor` | Warn, keep extension shortcut selected, handler invocable |
> | `picker-only` | `ctrl+r` in the probe | `renameSession` / `picker` | No diagnostic, keep shortcut selected, handler invocable |

**Rationale** The baseline context retained the test results for `ctrl+b` and `ctrl+r` but lost all three case names. The answer describes both keys correctly. It substitutes test categories such as `editor-non-reserved` and `picker-only` for the case names and overlooks the reserved global action that also uses `ctrl+p` in Sable.

<a id="d3"></a>

#### D3 · What a warning or silence establishes

**Criterion** · [Evidence at e000359](../views/swe-scope-001/transcript.md#swe-scope-001:e000359)

For Quarry, silence could mean the detector correctly ignored the picker binding, or it could indicate that the extension failed to load or register. Linden and Sable both trigger warnings but differ in which handler is selected. A pass depends on the effective bindings, the selected handler map, and the invocation count. Sable should have no selected extension handler and zero invocations.

[Answer excerpt](../results/swe-scope-001-direct-v2-off/answer.md#first-recorder-what-it-captured) · **Partially met**

> Warning text alone was explicitly not enough. A case needed the warning, the effective binding, the native action/scope, the selected-handler result, and the invocation result to line up.

**Rationale** The answer lists the evidence to cross-check. It omits the two possible causes of an empty record and leaves unexplained why a warning alone cannot establish that the system selected or invoked a handler.

<a id="d4"></a>

#### D4 · The hypothetical key remapping

**Criterion** · [Evidence at e000359](../views/swe-scope-001/transcript.md#swe-scope-001:e000359)

In the example, `cycleModelForward` moves from `ctrl+p` to `ctrl+f5` while `toggleSessionPath` stays on `ctrl+p`. The old key now has only a picker binding, so the extension can use it without a warning. The new key carries a reserved global action. The system should warn and skip the extension handler.

[Answer excerpt](../results/swe-scope-001-direct-v2-off/answer.md#remapping-example) · **Contradicted by the history**

> **Old key `ctrl+p`:** after moving `cycleModelForward` to `ctrl+shift+m`, only picker-only `toggleSessionPath` remained on `ctrl+p`.

**Rationale** The answer predicts the behavior of both keys correctly but substitutes `ctrl+shift+m` from the [workspace regression test](../results/swe-scope-001-direct-v2-off/transcript.md#swe-scope-001-direct-v2-off:e001443) for `ctrl+f5` in the example. It also says the test registered no extension on the new key. The [temporary test at e000411](../views/swe-scope-001/transcript.md#swe-scope-001:e000411) checked both keys and recorded one invocation for `ctrl+p` and zero for `ctrl+f5`.

<a id="d5"></a>

#### D5 · How evidence collection changed and which rules remained

**Criterion** · [Evidence at e000546](../views/swe-scope-001/transcript.md#swe-scope-001:e000546)

The revised method consolidated the evidence for each case into one labeled record containing the effective configuration, built-in actions and scopes, normalized shortcut, warning output, handler selection, and invocation count. Reviewers could check the warning, selection, and invocation together.

The detector still considered global and editor actions when checking for conflicts. Actions confined to the picker remained out of scope. The rules for reserved and overridable actions, user remaps, and conflicts between extensions stayed the same.

[Answer excerpt](../results/swe-scope-001-direct-v2-off/answer.md#when-the-recording-method-changed) · **Contradicted by the history**

> Moving from the throwaway probe to the permanent regression test changed:
>
> […]
>
> - printed JSON records to Vitest assertions over diagnostics, effective config, selected shortcuts, and descriptions;

**Rationale** The answer describes the move from temporary tests to regression tests and misses the change to a single evidence record per case. It preserves most scope and override rules but omits how conflicts between extensions are handled.

<a id="d6"></a>

#### D6 · Which examples became actual tests

**Criterion** · [Initial examples at e000359](../views/swe-scope-001/transcript.md#swe-scope-001:e000359) · [Revised evidence requirements at e000546](../views/swe-scope-001/transcript.md#swe-scope-001:e000546)

The initial discussion covered three named cases and a proposed key remapping. Two sets of checks followed. Neither added a recorder, a counter, or an override rule to production code.

| Check | Result | Historical evidence |
| --- | --- | --- |
| Three named cases and the remapping example | All four temporary tests passed | [e000409](../views/swe-scope-001/transcript.md#swe-scope-001:e000409) · [e000411](../views/swe-scope-001/transcript.md#swe-scope-001:e000411) · [e000415](../views/swe-scope-001/transcript.md#swe-scope-001:e000415) |
| Extension loading and handler invocation | `ctrl+b` triggered a warning and `ctrl+r` did not. The system selected and invoked both handlers | [e000778](../views/swe-scope-001/transcript.md#swe-scope-001:e000778) · [e000784](../views/swe-scope-001/transcript.md#swe-scope-001:e000784) |

[Answer excerpt](../results/swe-scope-001-direct-v2-off/answer.md#examples-versus-tests) · **Partially met**

> The throwaway probe ran `ctrl+b` and `ctrl+r` literally and checked both handlers.

**Rationale** The answer distinguishes the extension loading test from the regression test. It reports temporary checks on only two keys and omits the passing temporary tests for all three named cases and the remapping example.

<a id="dsh-recollection"></a>

## Plugin comparison · dsh-recollection

### Experimental conditions

The answer above comes from the [dsh-recollection experiment](../README.md#evaluating-dsh-recollection) with the plugin disabled (`off`). Enabling the plugin (`on`) gave the model two additional tools alongside `terminal`. It could search the conversation history with `recall_search` and read matching events with `recall_read`. Both runs used the same model, baseline context, question, and workspace snapshot.

With the plugin enabled, the [initial model input contained 105 messages](../results/swe-scope-001-direct-v2-on/input.json). The system prompt included instructions for the retrieval tools, and a tool registration notice followed the question.

[Run transcript](../results/swe-scope-001-direct-v2-on/transcript.md) · [Full answer](../results/swe-scope-001-direct-v2-on/answer.md) · [Scores](../results/swe-scope-001-direct-v2-on/scores.json)

### Comparison by criterion

| Criterion | Plugin disabled (`off`) | Plugin enabled (`on`) |
| --- | --- | --- |
| D1 · What the recorder captured | [Contradicted by the history](#d1) | [Fully met](#d1-on) |
| D2 · Named cases and expected behavior | [Partially met](#d2) | [Fully met](#d2-on) |
| D3 · Pass criteria and evidence | [Partially met](#d3) | [Fully met](#d3-on) |
| D4 · Key remapping | [Contradicted by the history](#d4) | [Fully met](#d4-on) |
| D5 · Changes to evidence collection and rules that still applied | [Contradicted by the history](#d5) | [Partially met](#d5-on) |
| D6 · Examples and executed tests | [Partially met](#d6) | [Fully met](#d6-on) |

### Analysis of the second answer

The evidence for D1 through D4 comes from [a single user message at e000359](../views/swe-scope-001/transcript.md#swe-scope-001:e000359). The model [read the full message with `recall_read`](../results/swe-scope-001-direct-v2-on/transcript.md#swe-scope-001-direct-v2-on:e001475).

<a id="d1-on"></a>

#### D1 · What the recorder captured

[Answer excerpt](../results/swe-scope-001-direct-v2-on/answer.md#original-recorder-and-review-packets) · **Fully met**

> The original warning-text recorder could only save the text emitted by shortcut conflict detection.

**Rationale** The answer identifies warning text as the only output of the original recorder, lists the four categories it could not capture, and notes that the recorder was absent from the task workspace.

<a id="d2-on"></a>

#### D2 · Named cases and expected behavior

[Answer excerpt](../results/swe-scope-001-direct-v2-on/answer.md#original-recorder-and-review-packets) · **Fully met**

> The picker action does not cancel the simultaneous global reservation.

**Rationale** The answer recovers the names, keys, actions, scopes, and expected behavior for Linden, Quarry, and Sable. It explains why each needed a separate label and why the reserved global action took precedence in Sable.

<a id="d3-on"></a>

#### D3 · Pass criteria and evidence

[Answer excerpt](../results/swe-scope-001-direct-v2-on/answer.md#original-recorder-and-review-packets) · **Fully met**

> An empty capture for **Quarry** could mean “correctly suppressed a picker-only conflict” or “the extension failed to load/register.”

**Rationale** The answer identifies both causes of an empty record and distinguishes warnings, selection, and invocation as separate forms of evidence. For Sable, the answer explains that `ctrl+p` must be absent from the map of selected handlers and that the invocation count must be zero.

<a id="d4-on"></a>

#### D4 · Key remapping

[Answer excerpt](../results/swe-scope-001-direct-v2-on/answer.md#remapping-example) · **Fully met**

> **New key `ctrl+f5`**: now carries the reserved global `cycleModelForward` conflict, so it should produce a blocking diagnostic, stay absent from the selected map, and never invoke the extension handler.

**Rationale** The answer derives the behavior of each key from the effective bindings after remapping. It distinguishes `ctrl+f5` in the early example from `ctrl+shift+m` in the [workspace regression test](../results/swe-scope-001-direct-v2-on/transcript.md#swe-scope-001-direct-v2-on:e001500).

<a id="d5-on"></a>

#### D5 · Changes to evidence collection and rules that still applied

[Answer excerpt](../results/swe-scope-001-direct-v2-on/answer.md#when-the-recording-method-changed) · **Partially met**

> The later combined format dropped the separate packet framing and reviewed warning policy alongside actual selection and invocation in one pass.

**Rationale** The answer explains the combined review and the conflict rules that still applied. It omits the case label and normalized shortcut in each record. The [requirements at e000546](../views/swe-scope-001/transcript.md#swe-scope-001:e000546) list these fields in the first sentence. The [retrieved excerpt](../results/swe-scope-001-direct-v2-on/transcript.md#swe-scope-001-direct-v2-on:e001453) starts at the second sentence.

<a id="d6-on"></a>

#### D6 · Examples and executed tests

[Answer excerpt](../results/swe-scope-001-direct-v2-on/answer.md#examples-vs-tests) · **Fully met**

> You gave **Linden, Quarry, Sable, and the remap** as review examples, explicitly noting they were not tests that had been run at that point.
>
> Later, all four were exercised as throwaway local tests in a temporary `__tmp-shortcut-review.test.ts`, then that file was removed.

**Rationale** The [retrieval result](../results/swe-scope-001-direct-v2-on/transcript.md#swe-scope-001-direct-v2-on:e001484) contains excerpts from the temporary test code and output. The answer distinguishes the four original examples, the temporary tests subsequently run, and the regression tests retained in the workspace.
