import assert from 'node:assert/strict';
import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { checkpointWriter } from './checkpoint.mjs';
import { digest as sha256 } from '../../../tools/common.mjs';
import { IntegrationError, validateDecision } from '../../../tools/construction/protocol.mjs';
import { CheckStop } from '../../../tools/hooks.mjs';
export { observe } from './observe.mjs';

export const simulatorConfig = Object.freeze({ provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high', temperature: 0.5, maxTokens: 131072,
  inputTokens: 4000000, outputTokens: 100000, requestMs: 120000, retries: 1, historyTurns: 3, responseChars: 65536 });
export function simulatorConfigForTurns(targetTurns, config = simulatorConfig) {
  assert.ok(Number.isSafeInteger(targetTurns) && targetTurns > 0, 'Expected a positive safe turn count');
  assert.ok(Number.isSafeInteger(config.retries) && config.retries >= 0, 'Expected a non-negative retry count');
  const requests = config.requests ?? (targetTurns - 1) * (1 + config.retries);
  assert.ok(Number.isSafeInteger(requests) && requests >= 0, 'Expected a non-negative safe request budget');
  return { ...config, requests };
}
export const totalUsage = requests => {
  const sum = requests.reduce((s, r) => ({ input: s.input + (r.usage?.inputTokens ?? 0) + (r.usage?.cacheReadTokens ?? 0) + (r.usage?.cacheWriteTokens ?? 0), output: s.output + (r.usage?.outputTokens ?? 0), measured: s.measured + Number(!!r.usage) }), { input: 0, output: 0, measured: 0 });
  return { ...sum, complete: sum.measured === requests.length };
};
export async function createSimulator({ ctx, spec, materials, signal, config = simulatorConfig, budgets, checkpoint = async () => {} }) {
  const resolvedConfig = simulatorConfigForTurns(spec.targetTurns, { ...config, ...spec.simulatorBudget });
  if (budgets) for (const key of ['inputTokens', 'outputTokens', 'requests', 'requestMs']) budgets.simulator[key] = resolvedConfig[key];
  assert.ok(Number.isSafeInteger(resolvedConfig.inputTokens) && resolvedConfig.inputTokens > 0);
  const { protocol, background: analysis, stage_protocol: implantationProtocol, stages = [], implantation } = materials;
  assert.ok(typeof protocol === 'string' && typeof analysis === 'string', 'Simulator materials must be supplied explicitly');
  const system = `${protocol}\n\n<historical-background>\n${analysis}\n</historical-background>\n\nWrite only your next message to the assistant, following the guidance above.${stages.length ? '\n<implantation-protocol>\n' + implantationProtocol + '\n</implantation-protocol>' : ''}`;
  const chosen = { ...resolvedConfig };
  const trace = { config: chosen, targetTurns: spec.targetTurns, promptSha256: sha256(system), materialHashes: { protocol: sha256(protocol), analysis: sha256(analysis) }, requests: [], observations: [], decisions: [], usage: totalUsage([]), cost: { available: false, reason: spec.simulatorSmoke ? 'Synthetic usage only; no paid calls.' : 'Price schedule not independently verified; retain provider token usage.' } };
  if (implantation) trace.implantation = { ...implantation, protocolSha256: sha256(implantationProtocol) };
  trace.stagesSha256 = sha256(JSON.stringify(stages));
  if (spec.resume?.kind === 'main') {
    const previous = JSON.parse(await readFile(join(spec.resume.parentDirectory, 'simulator.json'), 'utf8'));
    assert.equal(previous.promptSha256, trace.promptSha256);
    assert.deepEqual(previous.materialHashes, trace.materialHashes);
    assert.deepEqual(previous.implantation, trace.implantation);
    assert.equal(previous.targetTurns, spec.targetTurns); assert.equal(previous.pendingDelivery, undefined);
    const oldConfig = { ...previous.config }, newConfig = JSON.parse(JSON.stringify(chosen));
    for (const key of ['inputTokens', 'outputTokens', 'requests', 'requestMs']) {
      assert.ok(newConfig[key] >= oldConfig[key], `Resumed simulator ${key} must cover the inherited allowance`);
      delete oldConfig[key]; delete newConfig[key];
    }
    assert.deepEqual(newConfig, oldConfig, 'Resumed simulator model and response protocol must remain identical');
    Object.assign(trace, previous, { config: chosen, resume: { parentDirectory: spec.resume.parentDirectory, at: new Date().toISOString() } });
  }
  const persist = checkpointWriter(join(spec.directory, 'simulator.json'));
  const save = async () => { trace.usage = totalUsage(trace.requests); await persist(trace); };
  await save();
  const decide = async (observation, controller) => {
    trace.observations.push(observation);
    const stage = stages.find(stage => stage.targetTurn === observation.turn + 1) ?? null;
    const payload = { instruction: spec.instruction, turn: observation.turn, observation,
      priorObservations: trace.observations.slice(0, -1).slice(-(chosen.historyTurns - 1)), priorDecisions: trace.decisions.slice(-chosen.historyTurns),
      userMessages: controller.turns.map(t => ({ turn: t.turn, message: t.message })),
      ...(stages.length ? { implantation: stage } : {}) };
    let previousError;
    for (let attempt = 0; attempt <= chosen.retries; attempt++) {
      if (signal?.aborted) throw new IntegrationError('cancelled');
      const usage = totalUsage(trace.requests);
      if (budgets) { budgets.refresh({ simulator: usage }); Object.assign(chosen, budgets.simulator); budgets.observe('simulator',{inputTokens:usage.input,outputTokens:usage.output,requests:trace.requests.length}); trace.budgetChanges = budgets.changes; }
      if (trace.requests.length >= chosen.requests || usage.input >= chosen.inputTokens || usage.output >= chosen.outputTokens) throw new IntegrationError('simulator_budget');
      const deadline = new AbortController();
      const timeout = setTimeout(() => deadline.abort(new IntegrationError('simulator_timeout')), chosen.requestMs);
      const callSignal = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
      const row = { turn: observation.turn, attempt: attempt + 1, startedAt: new Date().toISOString(), response: '', system,
        input: JSON.stringify({ ...payload, ...(previousError ? { correction: previousError } : {}) }), ...(stage ? { scheduledImplantationStage: stage.id } : {}) };
      trace.requests.push(row); await save();
      let abortListener, streamLog;
      try {
        const consume = async () => {
          if (callSignal.aborted) throw new IntegrationError(signal?.aborted ? 'cancelled' : 'simulator_timeout');
          const prepared = await ctx.llm.prepareCall({ provider: chosen.provider, model: chosen.model, reasoningEffort: chosen.reasoningEffort, temperature: chosen.temperature, maxTokens: chosen.maxTokens }, callSignal, (controls, modelInfo) => {
            // The configure callback and dispatch share one adapter generation.
            // PreparedLlmCall itself has no .model; a separate lookup may drift.
            row.modelInfo = structuredClone(modelInfo);
            return controls;
          });
          if (callSignal.aborted) throw new IntegrationError(signal?.aborted ? 'cancelled' : 'simulator_timeout');
          if (!row.modelInfo) throw new IntegrationError('simulator_metadata_missing');
          row.config = structuredClone(prepared.config); trace.modelInfo = structuredClone(row.modelInfo);
          row.prepared = structuredClone({ context: prepared.context, retryPolicy: prepared.retryPolicy, adapterDefaults: prepared.adapterDefaults,
            inputModalities: prepared.inputModalities, systemPromptUpdate: prepared.systemPromptUpdate, toolUpdate: prepared.toolUpdate });
          row.stream = { path: `simulator-stream-${String(trace.requests.length).padStart(3, '0')}.jsonl`, chunks: 0, textChars: 0, reasoningChars: 0, completed: false };
          streamLog = await open(join(spec.directory, row.stream.path), 'wx');
          await save();
          const options = { ...prepared.config, system, messages: [createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: row.input }] })], tools: [], signal: callSignal };
          await checkpoint(options, row);
          callSignal.throwIfAborted();
          let lastCheckpoint = Date.now();
          for await (const chunk of prepared.stream(options)) {
            if (callSignal.aborted) throw new IntegrationError(signal?.aborted ? 'cancelled' : 'simulator_timeout');
            const at = new Date().toISOString();
            await streamLog.write(JSON.stringify({ seq: row.stream.chunks + 1, at, chunk }) + '\n');
            row.stream.chunks++; row.stream.firstChunkAt ??= at; row.stream.lastChunkAt = at;
            if (chunk.type === 'text-delta') row.stream.textChars += chunk.text.length;
            if (chunk.type === 'reasoning-delta') row.stream.reasoningChars += (chunk.text ?? '').length;
            if (chunk.type === 'text-delta') row.response += chunk.text;
            if (row.response.length > chosen.responseChars) { deadline.abort(); throw new IntegrationError('simulator_response_too_large'); }
            if (chunk.type === 'usage') row.usage = structuredClone(chunk.usage);
            if (chunk.type === 'finish') row.finish = structuredClone(chunk.reason);
            if (Date.now() - lastCheckpoint >= 5000) { await save(); lastCheckpoint = Date.now(); }
          }
          row.stream.completed = true;
          if (row.finish?.failure?.code === 'QUOTA') throw new IntegrationError('api_quota_exhausted', row.finish.failure.message);
          if (row.finish?.kind !== 'stop') throw new IntegrationError('simulator_request_failed', JSON.stringify(row.finish ?? 'missing_finish'));
          if (!row.usage) throw new IntegrationError('simulator_usage_missing');
          return validateDecision(row.response);
        };
        const interrupted = new Promise((_, reject) => {
          abortListener = () => reject(new IntegrationError(signal?.aborted ? 'cancelled' : 'simulator_timeout'));
          callSignal.addEventListener('abort', abortListener, { once: true }); if (callSignal.aborted) abortListener();
        });
        const decision = await Promise.race([consume(), interrupted]);
        row.accepted = true;
        trace.decisions.push({ turn: observation.turn, ...decision, ...(stage ? { scheduledImplantationStage: stage.id } : {}) });
        trace.pendingDelivery = { message: decision.message, turn: observation.turn + 1 };
        await save(); return decision;
      } catch (e) {
        const code = e.code === 'QUOTA' ? 'api_quota_exhausted' : e.code ?? 'simulator_request_failed';
        row.error = { code, message: String(e.message).replaceAll(process.env.DEEPSEEK_API_KEY || '\0', '[REDACTED]').slice(0, 2000) };
        previousError = { error: row.error, rejectedResponse: row.response.slice(0, chosen.responseChars) };
        if (e instanceof CheckStop) throw e;
        if (signal?.aborted) throw new IntegrationError('cancelled');
        if (code === 'api_quota_exhausted' || attempt >= chosen.retries) throw new IntegrationError(row.error.code, row.error.message);
      } finally {
        clearTimeout(timeout); callSignal.removeEventListener('abort', abortListener); deadline.abort();
        await streamLog?.close();
        row.finishedAt = new Date().toISOString(); await save();
      }
    }
  };
  // A valid proposal can still lose to cancellation or a turn budget. Only the
  // native followup call acknowledges actual delivery; never count proposals.
  decide.onSent = async (message, turn) => {
    const pending = trace.pendingDelivery;
    if (!pending) return;
    if (pending.message !== message || pending.turn !== turn) throw new IntegrationError('simulator_delivery_mismatch');
    trace.decisions.at(-1).deliveredTurn = turn;
    delete trace.pendingDelivery; await save();
  };
  return decide;
}
