import { LlmAdapter } from '@deepseek-ai/dsh-llm';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
export default async function setup({ ctx, context, workspace }) {
  const options = context.parameters;
  class Script extends LlmAdapter {
    async resolveModel(provider, model) { return { provider, id: model, name: model,
      context: { contextWindow: 131072 }, systemPromptUpdate: 'in-history', toolUpdate: 'addition-only' }; }
    async *stream(request) {
      let block;
      if (request.provider === 'fixture-simulator') {
        const payload = JSON.parse(request.messages[0].content[0].text);
        block = { type: 'text', text: payload.implantation?.commonMessage ?? `Follow-up ${payload.turn + 1}.` };
      } else {
        const turn = request.messages.filter(m => m.role === 'user' && m.source?.kind === 'user').length;
        if (options.fail_turn === turn) throw new Error('Construction provider failure');
        if (options.wait_turn === turn) {
          request.signal.throwIfAborted();
          await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true }));
        }
        const last = request.messages.findLast(m => m.role === 'tool' || m.role === 'user' && m.source?.kind === 'user');
        block = workspace && last.role !== 'tool'
          ? { type: 'tool-call', id: `construct-${turn}`, name: 'terminal', arguments: JSON.stringify({ command:
            `test "$(cat .construction-marker 2>/dev/null || printf 0)" = ${turn - 1} && printf ${turn} > .construction-marker && cat .construction-marker` }) }
          : { type: 'text', text: `Completed turn ${turn}.` };
      }
      yield { type: 'block-start', index: 0, blockType: block.type };
      yield block.type === 'text' ? { type: 'text-delta', index: 0, text: block.text }
        : { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments };
      yield { type: 'block-end', index: 0, block };
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } };
      yield { type: 'finish', reason: { kind: block.type === 'text' ? 'stop' : 'tool-calls' } };
    }
  }
  ctx.llm.registerAdapter(['fixture-agent', 'fixture-simulator'], new Script());
  return { agent: { provider: 'fixture-agent', model: options.model ?? 'arbitrary-agent', maxTokens: 1000 },
    ...(options.custom_decider ? { async createDecider({ spec }) {
      let count = spec.resume ? JSON.parse(await readFile(join(spec.resume.parentDirectory, 'custom-state/counter.json'))) : 0;
      const root = join(context.output_dir, 'custom-state'); await mkdir(root);
      return async observation => { await writeFile(join(root, 'counter.json'), JSON.stringify(++count)); return { action: 'message', message: `Custom follow-up ${observation.turn + 1}.` }; };
    } } : {}) };
}
