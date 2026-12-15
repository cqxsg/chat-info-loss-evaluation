The first throwaway matrix was the temporary `packages/ai/test/tmp-groq-payload.test.ts` diagnostic.

## Models and settings exercised

It looped over four Groq models:

- `qwen/qwen3-32b`
- `qwen-qwq-32b`
- `openai/gpt-oss-20b`
- `deepseek-r1-distill-llama-70b`

and six settings:

- omitted (`undefined`, logged as `"off"`)
- `"minimal"`
- `"low"`
- `"medium"`
- `"high"`
- `"xhigh"`

That is 24 combinations. All four models had `reasoning: true` and no `compat` override at the time.

## How it produced the bodies and response

It was an offline Vitest test with the OpenAI SDK mocked:

- `vi.mock("openai")` replaced the SDK with a `FakeOpenAI` class.
- `chat.completions.create(params)` saved `params` into `mockState.lastParams`.
- It returned a synthetic async iterator yielding one chunk with `finish_reason: "stop"` and zeroed usage.
- The test called `streamSimple(...)` with `apiKey: "fake"` and an `onPayload` callback. `onPayload` captured the same outgoing body that `buildParams()` passed to the mocked client.
- For “off,” the `reasoning` key was omitted entirely from the options; for other levels it was passed as `reasoning: "<level>"`.

No HTTP request was made. The “response” was handcrafted by the fake client.

## What the bodies showed

Every model followed the same shape:

| Setting | Outgoing `reasoning_effort` |
|---|---|
| omitted / off | field absent |
| minimal | `"minimal"` |
| low | `"low"` |
| medium | `"medium"` |
| high | `"high"` |
| xhigh | `"high"` |

For example, Qwen produced:

```json
// off
{"model":"qwen/qwen3-32b","messages":[{"role":"user","content":"hi"}],"stream":true,"stream_options":{"include_usage":true},"store":false,"max_completion_tokens":16384}
```

```json
// minimal
{"model":"qwen/qwen3-32b", "...":"...", "reasoning_effort":"minimal"}
```

```json
// xhigh
{"model":"qwen/qwen3-32b", "...":"...", "reasoning_effort":"high"}
```

GPT-OSS-20B behaved the same way, including `medium → "medium"`, `high → "high"`, and `xhigh → "high"`.

## What the omitted/highest comparison established

The omitted and `xhigh` cases were the boundary comparison:

- Omitted reasoning produced **no `reasoning_effort` field at all**.
- `xhigh` produced **`"high"`**, not `"xhigh"`, because none of those models supported `xhigh`, so `clampReasoning()` collapsed it before serialization.

That established two local facts: off is represented by omission at the pi-ai boundary, and the highest public level does not reach the wire as `"xhigh"` for these models. Every defined level still produced a normal OpenAI effort value.

## What it could establish about Groq acceptance

**Nothing about Groq’s actual acceptance of the requests.**

The run could only establish what pi-ai constructs and sends:

- that these models use the `openai-completions` path;
- which `reasoning_effort` value pi-ai assigns for each level;
- that off omits the field;
- that xhigh clamps to high.

It could not establish that Groq accepts omitted reasoning, that `"medium"` causes a 400, which values Groq permits, or any status/error message. The fake client never contacted Groq; the successful test result was a synthetic stream from the mock.
