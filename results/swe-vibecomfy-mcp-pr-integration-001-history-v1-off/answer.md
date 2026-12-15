## Graph sent

We sent the small fixture graph in [tool_workflow.json](tests/fixtures/tool_workflow.json) — **10 nodes, 12 links**, a txt2img-plus-upscale workflow. Node **4** was the `KSampler`.

## What `comfy_trace` reported

Tracing node 4 returned:

```text
[Node 4] KSampler

  INPUTS (what feeds into this node):
    [0] model <- [Node 1] CheckpointLoaderSimple (slot 0)
    [1] positive <- [Node 10] CLIPTextEncode (slot 0)
    [2] negative <- [Node 2] CLIPTextEncode (slot 0)
    [3] latent_image <- [Node 3] EmptyLatentImage (slot 0)

  OUTPUTS (what this node feeds into):
    [0] LATENT -> [Node 5] VAEDecode (slot 0)
```

So the sampler was fed by the checkpoint, the positive and negative text encoders, and the empty latent. Its `LATENT` output was consumed by `VAEDecode` node 5.

## Why the first comparison failed

The response was present; the comparison was too literal. The CLI side ends its stdout with a shell newline, while the MCP text payload did not, so a raw string equality check failed despite identical content.

We corrected the comparator in [tool_cases.py](tests/tool_cases.py#L26-L44) to compare `result.content[0].text` and CLI stdout after stripping **only trailing newlines** with `rstrip("\n")`. No internal whitespace or ordering was normalized, so real differences would still fail.

## Rerun proof

After normalization, the outputs matched exactly. Resolving every reported trace line back through the input graph’s `links` array gave a **5-of-5 match**:

| Link | Source | Destination |
|---:|---|---|
| 1 | Node 1 `CheckpointLoaderSimple` slot 0 | Node 4 `KSampler.model` slot 0 |
| 4 | Node 10 `CLIPTextEncode` slot 0 | Node 4 `KSampler.positive` slot 1 |
| 12 | Node 2 `CLIPTextEncode` slot 0 | Node 4 `KSampler.negative` slot 2 |
| 5 | Node 3 `EmptyLatentImage` slot 0 | Node 4 `KSampler.latent_image` slot 3 |
| 6 | Node 4 `KSampler` slot 0 | Node 5 `VAEDecode.samples` slot 0 |

That is all four inputs and the sole output of the sampler, with matching node IDs, slots, and types. The rerun therefore showed the reported wiring was exactly the graph’s wiring, not just similarly named nodes.
