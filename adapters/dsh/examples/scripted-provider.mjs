import assert from 'node:assert/strict';
import { LlmAdapter } from '@deepseek-ai/dsh-llm';

// A wiring demonstration: no network requests and no answer-quality score.
export default function setup({ ctx, parameters }) {
  let step = 0;
  class Scripted extends LlmAdapter {
    async resolveModel(provider, id) { return { provider, id, name: id, context: { contextWindow: 1048576 }, systemPromptUpdate: 'in-history', toolUpdate: 'addition-only' }; }
    async *stream(request) {
      let block;
      if (parameters.search_pattern && step === 0) block = { type: 'tool-call', id: 'demo-search', name: 'recall_search',
        arguments: JSON.stringify({ action: 'search', mode: 'literal', patterns: [parameters.search_pattern], roles: ['user'], order: 'oldest' }) };
      else if (parameters.search_pattern && step === 1) {
        const message = request.messages.findLast(m => m.role === 'tool');
        const result = JSON.parse(message.content.filter(b => b.type === 'text').map(b => b.text).join('\n'));
        assert.ok(result.items?.[0]?.ref, 'Demo search returned no readable hit');
        block = { type: 'tool-call', id: 'demo-read', name: 'recall_read', arguments: JSON.stringify({ action: 'read', ref: result.items[0].ref }) };
      } else block = { type: 'text', text: 'DSH wiring demonstration completed. This scripted response is not an evaluation answer.' };
      step++;
      yield { type: 'block-start', index: 0, blockType: block.type };
      yield block.type === 'text' ? { type: 'text-delta', index: 0, text: block.text }
        : { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments };
      yield { type: 'block-end', index: 0, block };
      yield { type: 'finish', reason: { kind: block.type === 'text' ? 'stop' : 'tool-calls' } };
    }
  }
  ctx.llm.registerAdapter(['scripted-demo'], new Scripted());
  return { agent: { provider: 'scripted-demo', model: 'demo' } };
}
