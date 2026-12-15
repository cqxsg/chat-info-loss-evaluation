import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createUserMessage, isAgentLoopRequest } from '@deepseek-ai/dsh-llm';
import { checkpointWriter } from './checkpoint.mjs';
import { drive } from '../../../tools/construction/controller.mjs';
import { budgetControl } from '../../../tools/construction/budgets.mjs';
import { digest } from '../../../tools/common.mjs';

// One native conversation. Providers, prompts, tools, observers and checks are supplied by the caller.
export async function openSession(spec, { kernel, signal, checkpoint = async () => {}, configure = async () => ({}) }) {
  const mainResume = spec.resume?.kind === 'main';
  const previous = mainResume ? JSON.parse(await readFile(join(spec.resume.parentDirectory, 'result.json'), 'utf8')) : null;
  const trace = previous ?? { mode: spec.mode, sessionId: spec.sessionId, startedAt: new Date().toISOString(),
    requests: [], tools: [], compactionEvents: [], retryEvents: [], transportErrors: [], measurements: [] };
  if (previous) Object.assign(trace, { resumedAt: new Date().toISOString(), finishedAt: undefined, finishedNormally: false, termination: undefined, error: undefined });
  Object.assign(trace, { model: spec.model, limits: spec.limits });
  const write = checkpointWriter(spec.output), writeEvents = checkpointWriter(spec.eventsOutput);
  const runtime = { ctx: kernel.ctx, agent: null, spec, trace, activeTurn: 0, requests: trace.requests };
  const budgets = budgetControl(spec);
  budgets.changes.push(...(trace.budgetChanges ?? [])); budgets.events.push(...(trace.budgetEvents ?? []));
  const abort = new AbortController(), follow = () => cancel('cancelled');
  let handle, timer, heartbeat, stopped, failure, active, eventCursor = 0, configured = {}, closed = false;
  const started = Date.now(), priorElapsed = trace.elapsedMs ?? 0;
  const usage = () => trace.requests.reduce((sum, row) => ({
    input: sum.input + (row.usage?.inputTokens ?? 0) + (row.usage?.cacheReadTokens ?? 0) + (row.usage?.cacheWriteTokens ?? 0),
    output: sum.output + (row.usage?.outputTokens ?? 0), measured: sum.measured + Number(!!row.usage)
  }), { input: 0, output: 0, measured: 0 });
  const persist = async () => {
    trace.usage = usage(); trace.usage.reusedSummaries = trace.requests.filter(r => r.replayed).length;
    trace.usage.complete = trace.usage.measured === trace.requests.length - trace.usage.reusedSummaries;
    trace.elapsedMs = priorElapsed + Date.now() - started;
    trace.budgetChanges = budgets.changes; trace.budgetEvents = budgets.events;
    await write(trace); if (runtime.agent) await writeEvents(runtime.agent.session.snapshotEvents());
  };
  const measure = phase => {
    if (!runtime.agent || !runtime.ctx.get('tokenMeter')) return;
    const { nodes, ...value } = runtime.ctx.tokenMeter.measure(runtime.agent.session);
    trace.measurements.push({ phase, turn: runtime.activeTurn, request: trace.requests.length, at: new Date().toISOString(), ...value });
  };
  function cancel(reason) { stopped ??= reason; abort.abort(); runtime.agent?.cancel({ kind: 'user' }); }
  runtime.cancel = cancel; runtime.persist = persist; runtime.signal = abort.signal; runtime.budgets = budgets;
  const settle = async () => {
    await active?.catch(() => {});
    if (runtime.agent) {
      await runtime.ctx.sessions.flush(runtime.agent.session);
      const events = runtime.agent.session.snapshotEvents();
      const committed = events.filter(e => e.type === 'user/message' && e.data.source?.kind === 'compact-checkpoint');
      const successful = committed.filter(e => events.some(end => end.type === 'compaction/end' && !end.data.error && end.data.compactionId === e.data.source.compactionId));
      trace.compactionAttempts = events.filter(e => e.type === 'compaction/start').length;
      trace.committedCheckpoints = committed.length; trace.successfulCompactions = successful.length;
      if (spec.resume) trace.newSuccessfulCompactions = successful.filter(e => e.seq >= spec.resume.eventCount).length;
      await checkpointWriter(join(spec.directory, 'native.json'))({ header: runtime.agent.session.header, events });
    }
    trace.finishedAt = new Date().toISOString(); await persist();
  };
  const close = async () => {
    if (closed) return; closed = true;
    clearInterval(timer); clearInterval(heartbeat); signal?.removeEventListener('abort', follow);
    cancel('closed'); await handle?.dispose(); await active?.catch(() => {});
    await configured.close?.();
  };
  try {
    signal?.addEventListener('abort', follow, { once: true }); signal?.throwIfAborted();
    configured = await configure(runtime) ?? {};
    // DSH brands request objects in its own module instance; profile hosts may own another install.
    const isAgentRequest = configured.isAgentRequest ?? isAgentLoopRequest;
    const ctx = runtime.ctx;
    if (ctx.get('compaction')) trace.compactionConfig = structuredClone(ctx.compaction.config);
    ctx.on('llm/stream', async function* (request, next) {
      // Simulator traffic has its own durable stream and checkpoint.
      if (request.sessionId !== spec.sessionId && !isAgentRequest(request) && !request.purpose) { yield* next(); return; }
      const kind = isAgentRequest(request) ? 'agent' : request.purpose ?? 'other';
      const used = usage(); budgets.refresh({ main: used }); Object.assign(spec.limits, budgets.main);
      const cap = spec.limits[kind === 'agent' ? 'agentRequests' : 'compactionRequests'];
      if (stopped || trace.requests.filter(r => r.kind === kind).length >= cap || used.input >= spec.limits.inputTokens || used.output >= spec.limits.outputTokens) {
        stopped ??= 'request_or_token_budget'; throw new Error(stopped);
      }
      const row = { kind, turn: runtime.activeTurn, provider: request.provider, model: request.model,
        maxTokens: request.maxTokens, reasoningEffort: request.reasoningEffort,
        messages: structuredClone(request.messages), system: structuredClone(request.system),
        tools: structuredClone(request.tools), toolHistory: structuredClone(request.toolHistory),
        startedAt: new Date().toISOString(), admitted: false, stream: { chunks: 0, textChars: 0, reasoningChars: 0 } };
      trace.requests.push(row); measure(`before-${kind}`); await persist();
      try {
        await checkpoint('before_request', { runtime: { ...runtime, request, row }, data: { kind, turn: row.turn, index: trace.requests.length - 1 } });
        abort.signal.throwIfAborted(); row.admitted = true; row.providerCalled = true;
        const stream = configured.dispatch ? configured.dispatch(request, next, row, runtime) : next();
        for await (const chunk of stream) {
          row.stream.chunks++; row.stream.firstChunkAt ??= new Date().toISOString(); row.stream.lastChunkAt = new Date().toISOString();
          if (chunk.type === 'text-delta') row.stream.textChars += chunk.text.length;
          if (chunk.type === 'reasoning-delta') row.stream.reasoningChars += (chunk.text ?? '').length;
          if (chunk.type === 'usage') row.usage = structuredClone(chunk.usage);
          if (chunk.type === 'finish') row.finish = structuredClone(chunk.reason);
          yield chunk;
        }
      } catch (error) { row.error = error.message; failure ??= error; runtime.agent?.cancel({ kind: 'user' }); throw error; }
      finally { row.finishedAt = new Date().toISOString(); await persist(); }
    });
    ctx.on('session/event', (session, event) => {
      if (session.id !== spec.sessionId) return;
      if (event.type.startsWith('compaction/')) { trace.compactionEvents.push(structuredClone(event)); measure(event.type); }
      if (['llm/retry', 'llm/retry-started'].includes(event.type)) trace.retryEvents.push(structuredClone(event));
      if (['tool/call', 'tool/result'].includes(event.type)) trace.tools.push(structuredClone(event));
    });
    const selected = configured.agent ?? spec.model;
    trace.modelInfo = await ctx.llm.resolveModelInfo(selected.provider, selected.model);
    trace.retryPolicy = ctx.llm.providerRetryPolicy(selected.provider);
    const identity = spec.resume ? { resumeSessionId: spec.sessionId } : { sessionId: spec.sessionId, meta: { cwd: spec.cwd } };
    handle = await ctx.agents[spec.resume ? 'resume' : 'create']({ ...identity, signal: abort.signal, agentOptions: selected, setup: configured.agentSetup });
    runtime.agent = handle.agent;
    if (spec.resume) {
      const prefix = runtime.agent.session.snapshotEvents().slice(0, spec.resume.eventCount);
      assert.equal(prefix.length, spec.resume.eventCount);
      assert.equal(digest(JSON.stringify(prefix)), spec.resume.eventsSha256, 'Resumed event prefix must match its parent');
      trace.resume = { ...spec.resume, prefixVerified: true, inheritedCheckpointSeqs: prefix.filter(e => e.type === 'user/message' && e.data.source?.kind === 'compact-checkpoint').map(e => e.seq) };
      if (mainResume) eventCursor = prefix.findLastIndex(e => e.type === 'turn/start' && e.data.turn === spec.resume.afterTurn);
    }
    await configured.sessionReady?.(runtime);
    const requestCheckpoint = (request, row) => checkpoint('before_request', { runtime: { ...runtime, request, row }, data: { kind: 'simulator', turn: row.turn } });
    const decide = await configured.createDecider?.({ ...runtime, checkpoint: requestCheckpoint }) ?? (async () => { throw new Error('A simulator or decider is required for another turn'); });
    timer = setInterval(() => {
      try { budgets.refresh({ main: usage() }); Object.assign(spec.limits, budgets.main);
        if (priorElapsed + Date.now() - started >= spec.limits.wallMs) cancel('wall_time_budget');
      } catch (error) { failure = error; cancel('budget_control_invalid'); }
    }, 200);
    heartbeat = setInterval(() => { void persist().catch(error => { failure = error; cancel('recording_failure'); }); }, 10000);
    return { runtime, close, settle, run() {
      active = (async () => {
        try {
          const state = trace.controller = mainResume ? trace.controller : {};
          await drive({ instruction: spec.instruction, targetTurns: spec.targetTurns, maxTurns: spec.limits.turns, state, resume: mainResume, persist, stopped: () => stopped,
            send: async (message, turn) => {
              abort.signal.throwIfAborted(); runtime.activeTurn = (mainResume ? 0 : spec.resume?.afterTurn ?? 0) + turn;
              const start = trace.requests.length; eventCursor = runtime.agent.session.snapshotEvents().length;
              runtime.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: message }] }));
              await decide.onSent?.(message, turn); await runtime.agent.whenIdle();
              await ctx.sessions.flush(runtime.agent.session); measure('turn-end');
              if (failure) throw failure;
              return { sessionId: runtime.agent.id, ...(spec.resume ? { globalTurn: runtime.activeTurn } : {}), requestStart: start + 1,
                requestEnd: trace.requests.length, finish: trace.requests.slice(start).findLast(r => r.kind === 'agent')?.finish };
            }, observe: turn => configured.observe({ ...runtime, events: runtime.agent.session.snapshotEvents().slice(eventCursor), turn }), decide });
          trace.finishedNormally = state.finishedNormally; trace.termination = state.termination;
          await configured.finish?.(runtime);
          if (!trace.finishedNormally) throw Object.assign(new Error(trace.termination), { code: trace.termination });
        } catch (error) {
          trace.error = String(error.stack).replaceAll(process.env.DEEPSEEK_API_KEY || '\0', '[REDACTED]');
          trace.termination = stopped ?? error.code ?? 'infrastructure_failure'; trace.finishedNormally = false;
          throw error;
        } finally { clearInterval(timer); clearInterval(heartbeat); await persist(); }
      })(); return active;
    } };
  } catch (error) {
    trace.error = error.message; trace.finishedNormally = false; trace.termination = 'startup_failure';
    await persist(); await close(); throw error;
  }
}
