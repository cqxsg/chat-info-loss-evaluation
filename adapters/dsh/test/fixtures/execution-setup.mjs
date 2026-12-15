import assert from 'node:assert/strict';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LlmAdapter } from '@deepseek-ai/dsh-llm';
import { setTimeout } from 'node:timers/promises';
import { channel } from 'node:diagnostics_channel';

function* emit(block) {
  yield { type: 'block-start', index: 0, blockType: block.type };
  yield block.type === 'text' ? { type: 'text-delta', index: 0, text: block.text }
    : { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments };
  yield { type: 'block-end', index: 0, block };
  yield { type: 'finish', reason: { kind: block.type === 'text' ? 'stop' : 'tool-calls' } };
}

// Only model responses are scripted. The evaluator dispatches actual DSH tools.
export default async function setup({ ctx, mount, signal, parameters, context }) {
  if (parameters.recollection) {
    const { default: configure } = await import('../../examples/recollection/setup.mjs');
    await configure({ ctx, mount, signal });
  }
  if (parameters.custom_plugin) await mount(scope => scope.provide('userSelectedPlugin', { version: 'user-defined' }));
  let index = 0;
  class Fixture extends LlmAdapter {
    async resolveModel(provider, id) { return { provider, id, name: id, context: { contextWindow: 1048576 }, systemPromptUpdate: 'in-history', toolUpdate: 'addition-only' }; }
    async *stream(request) {
      await appendFile(join(context.output_dir, 'provider.jsonl'), JSON.stringify({ index, tools: request.tools.map(t => t.name) }) + '\n');
      channel('recall-evaluation/test/provider').publish({ run_id: context.run_id, mode: parameters.mode });
      if (parameters.mode === 'failure') throw new Error('Fixture provider failed');
      if (parameters.mode === 'hang') await setTimeout(60000, null, { signal: request.signal });
      const action = parameters.actions?.[index++];
      const previous = request.messages.findLast(m => m.role === 'tool');
      if (action?.name === 'recall_read' && !action.args) {
        const result = JSON.parse(previous.content.filter(b => b.type === 'text').map(b => b.text).join('\n'));
        const args = action.next ? { action: 'next', cursor: result.nextCursor } : { action: 'read', ref: result.items?.[0]?.ref };
        assert.ok(args.cursor || args.ref, 'Expected a reference or cursor from the previous tool result');
        yield* emit({ type: 'tool-call', id: `fixture-${index}`, name: action.name, arguments: JSON.stringify(args) });
      } else if (action) yield* emit({ type: 'tool-call', id: `fixture-${index}`, name: action.name, arguments: JSON.stringify(action.args) });
      else yield* emit({ type: 'text', text: 'Deterministic DSH execution completed.' });
    }
  }
  ctx.llm.registerAdapter(['execution-fixture'], new Fixture());
  return { agent: { provider: 'execution-fixture', model: 'scripted' } };
}
