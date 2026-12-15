import assert from 'node:assert/strict';
import { eventId } from '../../../tools/common.mjs';
import { checkMessage, fields } from './v4-source.mjs';

export const nativeMessage = e => e.type === 'user/message' ? e.data : e.data.message;
const administrative = new Set(['permission/preset', 'sandbox/mode', 'approval/policy', 'agent/inbox/spliced',
  'turn/start', 'turn/end', 'step/start', 'step/end', 'request/header', 'request/context',
  'session-log-deepseek/delivery-accepted', 'session/end-seed', 'session/title', 'workspace/changes',
  'compaction/start', 'compaction/end', 'llm/retry', 'llm/retry-started']);

// Structured partial blocks contain content; provider transport chunks remain in the source archive.
export function partialBlocks(event) {
  const blocks = new Map();
  for (const item of event.data.stream ?? []) {
    if (item.type === 'block-end') blocks.set(item.index, item.block);
    else if (['text-chunks', 'reasoning-chunks'].includes(item.type)) {
      assert.ok(item.texts.every(t => typeof t === 'string'));
      const type = item.type === 'text-chunks' ? 'text' : 'reasoning', previous = blocks.get(item.index);
      assert.ok(!previous || previous.type === type);
      blocks.set(item.index, { type, text: (previous?.text ?? '') + item.texts.join('') });
    } else if (item.type === 'tool-call-chunks') {
      const previous = blocks.get(item.index);
      assert.ok(!previous || previous.type === 'tool-call');
      const args = Array.isArray(item.args) ? item.args.join('') : item.args;
      assert.equal(typeof args, 'string');
      blocks.set(item.index, { type: 'tool-call', id: item.id ?? previous?.id, name: item.name ?? previous?.name,
        arguments: (previous?.arguments ?? '') + args });
    }
  }
  return [...blocks].sort(([a], [b]) => a - b).map(([, b]) => b).filter(b => !['text', 'reasoning'].includes(b.type) || b.text?.length);
}

export function classify(event) {
  assert.ok(Object.hasOwn(fields, event.type), `Unknown source event: ${event.type}`);
  if (event.type.endsWith('/message')) return { kind: 'message' };
  if (event.type === 'tool/call') return { kind: 'tool_call' };
  if (event.type === 'tool/result') return { kind: 'tool_result' };
  if (event.type === 'compaction/summary') return { kind: 'summary' };
  if (event.type === 'compaction/prune') return { kind: 'prune' };
  if (event.type === 'assistant/attempt') return partialBlocks(event).length ? { kind: 'attempt' } : { omitted: 'no_message_content' };
  assert.ok(administrative.has(event.type), `Source event needs a projection rule: ${event.type}`);
  return { omitted: event.type.startsWith('compaction/') ? 'compaction_diagnostic' : 'execution_control' };
}

export function planProjection(definition, sources, privacy) {
  const parentCount = sources.history.events.length;
  const owner = (role, seq) => seq < parentCount ? definition.historyId : definition.runIds[role];
  const add = (raw, id) => { if (raw && !privacy.mapping.has(raw)) privacy.add(raw, id); };
  const selected = {}, positions = {}, summaries = {}, audit = [];
  let publicParentCount;
  for (const role of ['history', 'off', 'on'].filter(role => sources[role])) {
    const source = sources[role]; selected[role] = new Map(); positions[role] = new Map(); summaries[role] = new Map();
    add(source.header.id, role === 'history' ? definition.historyId : definition.runIds[role]);
    let position = 0;
    for (const e of source.events) {
      const id = eventId(owner(role, e.seq), e.seq), prefix = `${owner(role, e.seq)}:${String(e.seq).padStart(6, '0')}`;
      if (e.type === 'tool/call') add(e.data.callId, `${prefix}:call`);
      const m = nativeMessage(e); if (m) add(m.id, `${prefix}:message`);
      if (e.data.compactionId) add(e.data.compactionId, `${prefix}:compaction`);
      if (e.data.retryId) add(e.data.retryId, `${prefix}:retry`);
      if (e.type === 'compaction/summary') summaries[role].set(e.data.compactionId, id);
      const decision = classify(e);
      if (decision.kind) { selected[role].set(e.seq, decision.kind); positions[role].set(e.seq, position++); }
      if (role === 'history' || e.seq >= parentCount) audit.push({ role, sourceIndex: e.seq, sourceType: e.type,
        ...(decision.kind ? { eventId: id, index: positions[role].get(e.seq), kind: decision.kind } : decision) });
    }
    if (role === 'history') publicParentCount = position;
    privacy.discover(source.events);
  }
  return { parentCount, publicParentCount, owner, selected, positions, audit,
    eventRef(role, seq) { assert.ok(selected[role].has(seq), `Reference to omitted source event: ${role}/${seq}`); return eventId(owner(role, seq), seq); },
    before(role, seq) { return [...positions[role]].filter(([i]) => i < seq).length; },
    summaryRef(role, id) { assert.ok(summaries[role].has(id), 'Missing effective summary'); return summaries[role].get(id); } };
}

export function content(blocks, resolveAttachment) {
  assert.ok(Array.isArray(blocks));
  return blocks.map(b => {
    if (b.type === 'text' || b.type === 'reasoning') { assert.equal(typeof b.text, 'string'); return { type: b.type, text: b.text }; }
    if (b.type === 'tool-call') {
      assert.ok(b.id && b.name && typeof b.arguments === 'string', 'Incomplete partial tool call needs explicit handling');
      return { type: 'tool_call', call_id: b.id, name: b.name, arguments: b.arguments };
    }
    if (b.type === 'tool-addition' || b.type === 'tool-removal') return { type: 'tool_notice', text: JSON.stringify({ operation: b.type, tool_name: b.toolName }) };
    if (b.type === 'attachment') { assert.ok(resolveAttachment, 'Attachment resolver required'); return resolveAttachment(b); }
    assert.fail(`Unsupported content: ${b.type}`);
  });
}

export function message(m, role, plan, privacy, resolveAttachment) {
  checkMessage(m);
  const origin = { user: 'user', model: 'assistant', tool: 'tool', 'system-prompt': 'system', 'tool-registry': 'tool_registry',
    'runtime-context': 'runtime', 'compact-checkpoint': 'summary' }[m.source?.kind ?? ({ assistant: 'model', system: 'system-prompt' }[m.role] ?? m.role)];
  assert.ok(origin, `Unknown message origin: ${m.source?.kind}`);
  const cleaned = privacy.clean(m);
  return { role: m.role, origin, content: content(cleaned.content, resolveAttachment),
    ...(m.id ? { message_id: privacy.clean(m.id) } : {}),
    ...(m.toolCallId ? { tool_call_id: privacy.clean(m.toolCallId) } : {}),
    ...(m.isError !== undefined ? { is_error: m.isError } : {}),
    ...(origin === 'summary' ? { summary_event_id: plan.summaryRef(role, m.source.compactionId) } : {}) };
}

export function projectEvents(source, role, definition, plan, privacy, resolveAttachment) {
  return source.events.slice(role === 'history' ? 0 : plan.parentCount).flatMap(e => {
    const kind = plan.selected[role].get(e.seq); if (!kind) return [];
    const out = { format_version: 1, event_id: plan.eventRef(role, e.seq), history_id: definition.historyId,
      stream_id: plan.owner(role, e.seq), index: plan.positions[role].get(e.seq), kind };
    const m = nativeMessage(e); if (m) Object.assign(out, message(m, role, plan, privacy, resolveAttachment));
    if (kind === 'tool_call') out.tool = privacy.clean({ call_id: e.data.callId, name: e.data.name, arguments: e.data.arguments });
    if (kind === 'tool_result') out.tool = privacy.clean({ call_id: e.data.message.toolCallId, is_error: Boolean(m.isError || e.data.error) });
    if (kind === 'summary') out.content = content(privacy.clean(e.data.summary), resolveAttachment);
    if (kind === 'attempt') Object.assign(out, { role: 'assistant', origin: 'assistant', content: content(privacy.clean(partialBlocks(e)), resolveAttachment) });
    if (kind === 'summary' || kind === 'prune') {
      assert.ok(e.data.shadowedSeqs.every(seq => Number.isSafeInteger(seq) && seq >= 0 && seq < e.seq));
      const refs = e.data.shadowedSeqs.filter(seq => plan.selected[role].has(seq));
      assert.ok(refs.length, 'Context operation has no public content');
      out.context = { affected_event_ids: refs.map(seq => plan.eventRef(role, seq)) };
    }
    if (e.surfaceOp && typeof e.surfaceOp === 'object') {
      assert.equal(e.surfaceOp.op, 'replace'); assert.ok(e.sourceEventSeqs?.length);
      assert.ok(e.sourceEventSeqs.every(seq => Number.isSafeInteger(seq) && seq >= 0 && seq < e.seq));
      // Checkpoint provenance also includes compaction control/summary events;
      // replacement targets are the actual messages selected for compression.
      const targets = e.sourceEventSeqs.filter(seq => nativeMessage(source.events[seq]));
      assert.ok(targets.length, 'Replacement has no message targets');
      if (out.origin === 'summary') {
        const summary = source.events.find(x => x.type === 'compaction/summary' && x.data.compactionId === m.source.compactionId);
        assert.deepEqual(targets, summary.data.shadowedSeqs);
      } else assert.ok(targets.every(seq => seq >= e.surfaceOp.startSeq && seq <= e.surfaceOp.endSeq));
      out.replaces_event_ids = targets.map(seq => plan.eventRef(role, seq));
    } else assert.ok(!e.surfaceOp || e.surfaceOp === 'append', 'Unknown surface operation');
    return [out];
  });
}
