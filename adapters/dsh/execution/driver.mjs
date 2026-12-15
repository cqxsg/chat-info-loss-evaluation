import assert from 'node:assert/strict';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AttachmentStore } from '@deepseek-ai/dsh-attachment';
import { isAgentLoopRequest } from '@deepseek-ai/dsh-llm';
import { createRuntime } from '../construction/runtime.mjs';
import { terminalTool } from '../construction/terminal.mjs';
import { digest, jsonBytes, readJson } from '../../../tools/common.mjs';
import { moduleUrl } from '../../../tools/hooks.mjs';
import { restoreWorkspace } from './workspace.mjs';
export { prepare } from './input.mjs';
export const stages = ['after_start', 'before_request'];

export async function start(context, { signal, checkpoint }) {
  const options = context.parameters;
  const packet = await readJson(join(context.input_dir, 'dsh-input.json'));
  const probe = await readJson(join(context.input_dir, 'probe.json'));
  const root = join(context.output_dir, 'dsh'), cwd = join(root, 'cwd');
  await mkdir(cwd, { recursive: true });
  const runtime = { ctx: null, agent: null, requests: [], events: structuredClone(packet.events), input: packet, workspace: null };
  let kernel, handle, pending, requestFailure, closed = false, nativeLog = Promise.resolve();
  const logPath = join(context.output_dir, 'requests.jsonl');
  await writeFile(logPath, '', { flag: 'wx' });
  await writeFile(join(context.output_dir, 'events.jsonl'), packet.events.map(e => JSON.stringify(e)).join('\n') + '\n', { flag: 'wx' });
  const stop = () => handle?.agent.cancel({ kind: 'hook', reason: 'evaluation_interrupted' });
  const close = async () => {
    if (closed) return; closed = true; stop(); signal?.removeEventListener('abort', stop);
    const errors = [];
    for (const action of [() => handle?.dispose(), () => pending?.catch(() => {}), () => nativeLog,
      () => kernel?.close(), () => runtime.workspace?.close()]) {
      try { await action(); } catch (error) { errors.push(error); }
    }
    await writeFile(join(context.output_dir, 'cleanup.json'), jsonBytes({ completed: errors.length === 0,
      errors: errors.map(e => e.message), ...(runtime.workspace ? { container: runtime.workspace.container } : {}) }));
    if (errors.length) throw new AggregateError(errors, 'DSH execution cleanup failed');
  };
  try {
    if (options.workspace) runtime.workspace = await restoreWorkspace(options.workspace, context, signal);
    signal?.throwIfAborted();
    const setup = options.setup ? await import(moduleUrl(options.setup, context.config_dir)) : undefined;
    kernel = await createRuntime({ root, prompt: options.prompt, signal, configure: async services => {
      const { ctx, mount } = services;
      if (probe.attachments.length) {
        class InputAttachments extends AttachmentStore {
          fileHostPath(ref) {
            const item = probe.attachments.find(a => ref.attachmentId === `sha256:${a.sha256}` && ref.name === `${a.attachment_id}.bin` && ref.bytes === a.bytes);
            assert.ok(item, 'Attachment is outside the selected input'); return join(context.input_dir, item.path);
          }
          async *readFileStream(ref, cancellation) {
            cancellation?.throwIfAborted(); const bytes = await readFile(this.fileHostPath(ref));
            assert.equal(digest(bytes), ref.attachmentId.slice('sha256:'.length)); yield bytes;
          }
        }
        await mount(InputAttachments);
      }
      if (runtime.workspace) ctx.tools.register(terminalTool(runtime.workspace.container,
        { cwd: runtime.workspace.cwd, defaultTimeout: 300, maxTimeout: 900, ...options.terminal }));
      for (const [index, section] of packet.runtime_contexts.entries()) ctx.systemPrompt.context({
        name: section.name, order: index, text: section.text, interpolate: false, required: true
      });
      if (setup) {
        assert.equal(typeof setup.default, 'function', 'DSH setup module must export a default function');
        return setup.default({ ...services, parameters: options, context });
      }
    } });
    const ctx = runtime.ctx = kernel.ctx;
    const header = { ...packet.header, cwd };
    const writer = await ctx.sessionPersistence.create(header, { inheritedEventCount: packet.inherited_event_count });
    try { await writer.append(packet.events); await writer.flush(); } finally { await writer.close(); }
    ctx.on('session/event', (session, event) => {
      if (session.id !== header.id) return;
      runtime.events[event.seq] = structuredClone(event);
      nativeLog = nativeLog.then(() => appendFile(join(context.output_dir, 'events.jsonl'), JSON.stringify(event) + '\n'));
    });
    ctx.on('llm/stream', async function* (request, next) {
      const row = { index: runtime.requests.length, kind: isAgentLoopRequest(request) ? 'agent' : request.purpose ?? 'other',
        provider: request.provider, model: request.model, maxTokens: request.maxTokens, reasoningEffort: request.reasoningEffort,
        messages: structuredClone(request.messages), tools: structuredClone(request.tools ?? []),
        system: structuredClone(request.system), tool_history: structuredClone(request.toolHistory),
        started_at: new Date().toISOString(), admitted: false };
      runtime.requests.push(row);
      try {
        if (options.max_requests !== undefined && row.index >= options.max_requests) throw new Error('Configured request limit reached');
        await checkpoint('before_request', { runtime: { ...runtime, request }, data: row });
        signal?.throwIfAborted(); row.admitted = true;
        for await (const chunk of next()) {
          if (chunk.type === 'finish') row.finish = structuredClone(chunk.reason);
          if (chunk.type === 'usage') row.usage = structuredClone(chunk);
          yield chunk;
        }
        if (row.finish?.kind === 'error') throw new Error(row.finish.failure?.message ?? 'Model request failed');
      } catch (error) { row.error = error.message; requestFailure ??= error; stop(); throw error; }
      finally { row.finished_at = new Date().toISOString(); await appendFile(logPath, JSON.stringify(row) + '\n'); }
    });
    handle = await ctx.agents.resume({ resumeSessionId: header.id, signal,
      agentOptions: options.agent ?? kernel.configured?.agent ?? packet.recorded_model ?? {},
      setup(scope) { if (options.tools) scope.tools.restrict({ allow: options.tools }); } });
    runtime.agent = handle.agent;
    signal?.addEventListener('abort', stop, { once: true });
    signal?.throwIfAborted();
    return { runtime, close, async settle() { await pending?.catch(() => {}); await nativeLog; }, run() {
      pending = (async () => {
        const start = handle.agent.session.seq;
        try {
          signal?.throwIfAborted(); handle.agent.followup(packet.question);
          await handle.agent.whenIdle();
          if (requestFailure) throw requestFailure;
          signal?.throwIfAborted();
          const ending = runtime.events.slice(start).findLast(e => e.type === 'turn/end');
          assert.equal(ending?.data.reason.kind, 'completed', 'DSH did not complete the answer turn');
        } finally {
          await ctx.sessions.flush(handle.agent.session); await nativeLog;
          const answer = runtime.events.slice(start).findLast(e => e.type === 'assistant/message');
          await writeFile(join(context.output_dir, 'result.json'), jsonBytes({ kind: 'dsh', session_id: header.id,
            answer: answer?.data.message.content ?? null, requests: runtime.requests.length,
            admitted_requests: runtime.requests.filter(r => r.admitted).length,
            request_log: 'requests.jsonl', event_log: 'events.jsonl', history_access: packet.history_access,
            ...(requestFailure ? { error: requestFailure.message } : {}) }));
        }
      })();
      return pending;
    } };
  } catch (error) {
    try { await close(); }
    catch (cleanup) { throw new AggregateError([error, cleanup], `${error.message}; cleanup: ${cleanup.message}`); }
    throw error;
  }
}
