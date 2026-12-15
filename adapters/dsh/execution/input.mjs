import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { buildForkSeed } from '@deepseek-ai/dsh-session';
import { jsonBytes, readJson } from '../../../tools/common.mjs';
import { readNativeExport, restoreSession, validateNative } from '../tools/native-runtime.mjs';

// A visible-message seed intentionally has no hidden source events. Structural
// tool events come only from the visible assistant's advertised calls.
export function visibleSeed(messages, request) {
  const events = [], calls = new Set();
  const emit = (type, data, surface = false) => {
    events.push({ seq: events.length, time: 0, type, data, ...(surface ? { surfaceOp: 'append' } : {}) });
  };
  emit('turn/start', { turn: 1 }); emit('step/start', { turn: 1, step: 1 });
  const headerSeq = events.length;
  emit('request/header', { reason: 'initial', header: { config: request.config, tools: request.tools ?? [] } });
  const call = (id, name = 'recorded_call', args = '{}') => {
    if (calls.has(id)) return; calls.add(id);
    emit('tool/call', { turn: 1, step: 1, callId: id, name, arguments: args });
  };
  for (const original of messages) {
    const message = structuredClone(original);
    if (message.source?.kind === 'compact-checkpoint') message.source = { kind: 'user' };
    if (message.source?.kind === 'tool-registry') message.source.headerSeq = headerSeq;
    if (message.role === 'tool') assert.ok(calls.has(message.toolCallId), 'Visible tool result has no visible call');
    const type = `${message.role === 'tool' ? 'tool/result' : message.role + '/message'}`;
    const data = message.role === 'user' ? message : { turn: 1, step: 1, message,
      ...(message.role === 'assistant' ? { stream: [] } : {}),
      ...(message.source?.kind === 'tool-registry' ? { headerSeq } : {}) };
    emit(type, data, true);
    for (const b of message.content) if (b.type === 'tool-call') call(b.id, b.name, b.arguments);
  }
  emit('step/end', { turn: 1, step: 1 }); emit('turn/end', { turn: 1, reason: { kind: 'completed' } });
  return events;
}

export async function prepare(context) {
  const probe = await readJson(join(context.input_dir, 'probe.json'));
  assert.ok(['history', 'recorded'].includes(probe.selection.kind),
    `DSH cannot restore ${probe.selection.kind} input. Choose history or recorded.`);
  const recorded = probe.selection.kind === 'recorded';
  const sessionId = recorded ? `${probe.probe_id}-${probe.selection.condition}` : probe.history_id;
  const bundle = await readNativeExport(join(context.dataset, 'adapters/dsh/sessions', sessionId));
  const { mapping } = bundle;
  assert.equal(mapping.session_id, sessionId, 'Native session differs from selected input');
  assert.equal(mapping.history_id, probe.history_id, 'Native history differs from selected input');
  assert.equal(mapping.records.filter(r => r.seq < mapping.history_end_exclusive).length,
    probe.history_end_exclusive, 'Native history does not match the question boundary');
  const end = recorded ? bundle.mapping.input_boundary.end_exclusive : bundle.mapping.history_end_exclusive;
  const full = restoreSession(bundle.header, bundle.events, end);
  const messages = full.deriveMessages();
  const questionSeq = recorded ? bundle.mapping.records.find(r => r.event_id === bundle.mapping.input_boundary.question_event_id).seq : end;
  const question = recorded ? structuredClone(bundle.events[questionSeq].data)
    : createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: probe.question }] });
  assert.equal(question.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim(), probe.question.trim());
  const questionIndex = recorded ? messages.findIndex(m => m.id === question.id) : messages.length;
  assert.ok(questionIndex >= 0, 'Question is absent from native input');
  const afterQuestion = messages.slice(questionIndex + 1);
  assert.ok(afterQuestion.every(m => ['runtime-context', 'tool-registry'].includes(m.source?.kind)), 'Unexpected native input after question');
  const historyAllowed = !recorded || probe.selection.include_history;
  const prefix = historyAllowed ? structuredClone(bundle.events.slice(0, questionSeq)) : visibleSeed(messages.slice(0, questionIndex), full.requestHeader());
  const seed = buildForkSeed(prefix, prefix.length - 1);
  // A persisted resume ending in closers would add an unpublished load marker.
  // Include it in the packet so the event recording starts without a seq gap.
  if (seed.at(-1)?.type !== 'session/end-seed') seed.push({ type: 'session/end-seed', seq: seed.length, time: 0, data: {} });
  const header = { ...bundle.header, id: `evaluation-${context.run_id}`, isSeeded: true };
  validateNative(header, seed);
  const runtimeContexts = messages.findLast(m => m.source?.kind === 'runtime-context')?.source.sections ?? [];
  const packet = { format_version: 1, header, events: seed, inherited_event_count: prefix.length, question, runtime_contexts: runtimeContexts,
    expected_messages: recorded ? messages : null, recorded_model: full.requestHeader()?.config ?? null,
    history_access: historyAllowed, source_session_id: sessionId };
  await writeFile(join(context.input_dir, 'dsh-input.json'), jsonBytes(packet), { flag: 'wx' });
  return { kind: 'dsh', file: 'dsh-input.json', source_session_id: sessionId, history_access: historyAllowed, seed_events: seed.length };
}
