The first pre-fix capture was a **local serialization check only**. It was not a live Groq test.

## What the first quick matrix exercised

It covered three cases:

| Provider/model | Reasoning setting |
|---|---|
| `groq/qwen/qwen3-32b` | omitted / off |
| `groq/qwen/qwen3-32b` | `"medium"` |
| `groq/openai/gpt-oss-20b` | `"medium"` |

Captured results:

- Qwen off/omitted → no `reasoning_effort`, no `enable_thinking`
- Qwen medium → `reasoning_effort: "medium"`
- GPT-OSS medium → `reasoning_effort: "medium"`

A follow-up pre-fix sweep covered Qwen at `"minimal"`, `"low"`, `"medium"`, `"high"`, and `"xhigh"` in addition to off/omitted. That sweep observed the normal pass-through/clamp behavior:

```text
minimal -> "minimal"
low     -> "low"
medium  -> "medium"
high    -> "high"
xhigh   -> "high"
```

So the first quick matrix did not include `xhigh`; the broader follow-up did.

## How the bodies and responses were produced

The tests replaced the `openai` package with a local fake client:

```ts
vi.mock("openai", () => {
  class FakeOpenAI {
    chat = {
      completions: {
        create: async (params) => {
          // capture params
          return {
            async *[Symbol.asyncIterator]() {
              yield {
                choices: [{ delta: {}, finish_reason: "stop" }],
                usage: {
                  prompt_tokens: 1,
                  completion_tokens: 1,
                  prompt_tokens_details: { cached_tokens: 0 },
                  completion_tokens_details: { reasoning_tokens: 0 },
                },
              };
            },
          };
        },
      },
    };
  }
  return { default: FakeOpenAI };
});
```

`streamSimple()` still ran the real pi-ai path through `streamSimpleOpenAICompletions()` and `buildParams()`. The fake `create()` captured the final outgoing parameters and returned a synthetic async stream. No HTTP request reached Groq, and the successful stream was entirely local.

## What off vs. highest showed

The interesting comparison was between the two ends:

- **Omitted/off** produced no reasoning field at all under normal OpenAI-style formatting.
- **`xhigh`** was clamped to `"high"` and sent as `reasoning_effort: "high"`.

That showed pi-ai was not treating Qwen specially: it was using the same OpenAI-style pass-through as GPT-OSS, with no `"none"` or `"default"` behavior. The problem was therefore in the value being sent to the server, not in a missing field or a local exception.

## What it could not establish about Groq

It could **not** establish that Groq accepted or rejected any of those requests.

- There was no network call.
- The HTTP response was fabricated by the fake client.
- The successful test result only meant the local builder and stream consumer worked.
- It could not prove that Groq supports `"medium"`, rejects `"medium"`, or accepts only `"none"`/`"default"`.

The run established exactly one thing: **pi-ai was serializing Qwen’s selected effort as an ordinary granular `reasoning_effort` value**. The later authenticated Groq request is what established the server-side contract and the 400 rejection.
