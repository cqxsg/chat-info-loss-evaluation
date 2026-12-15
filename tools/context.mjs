import assert from 'node:assert/strict';
import { isDeepStrictEqual as equal } from 'node:util';
import { validate } from './schema.mjs';

const hidden = m => m.role === 'system' || ['system', 'tool_registry'].includes(m.origin);
const visibleFields = ['role', 'origin', 'content', 'tool_call_id', 'is_error'];
const requestFields = [...visibleFields, 'message_id', 'summary_event_id'];
const visibleMessage = m => Object.fromEntries(visibleFields.filter(k => Object.hasOwn(m, k)).map(k => [k, m[k]]));
function checkAttachments(message, media, where) {
  for (const b of message.content) {
    assert.notEqual(b.type, 'tool_notice', `${where}: tool registration in context`);
    if (b.type === 'attachment') assert.ok(media.has(b.attachment_id) && media.get(b.attachment_id) === b.media_type,
      `${where}: unresolved attachment ${b.attachment_id}`);
  }
}

// Event IDs identify versions. A prune can reuse a message ID, and a later
// checkpoint can replace an earlier replacement at the same position.
function replay(history, probe, input, label) {
  const boundary = probe.history_end_exclusive;
  const live = [], seen = new Set();
  let operation;
  for (const [index, event] of [...history.slice(0, boundary), ...input.context_events].entries()) {
    const id = event.event_id, where = `${label} event ${id} (index ${index})`;
    const parent = index < boundary;
    const stream = parent ? probe.history_id : input.condition ? `${probe.probe_id}-${input.condition}` : probe.probe_id;
    assert.ok(event.history_id === probe.history_id && event.stream_id === stream && event.index === index &&
      id?.startsWith(stream + ':e') && /^\d+$/.test(id.slice(stream.length + 2)) && !seen.has(id),
      `${where}: invalid event identity or boundary`);
    seen.add(id);
    if (!parent) assert.ok(event.role !== 'assistant' && !['attempt', 'tool_call'].includes(event.kind),
      `${where}: answer activity before first request`);

    if (event.kind === 'summary' || event.kind === 'prune') {
      assert.ok(!operation && event.context?.affected_event_ids?.length, `${where}: invalid context operation`);
      operation = event;
      continue;
    }
    if (!['message', 'tool_result'].includes(event.kind)) continue;
    assert.ok(event.message_id, `${where}: missing message ID`);
    const targets = event.replaces_event_ids ?? [];
    const start = targets.length ? live.findIndex(row => row.event.event_id === targets[0]) : live.length;
    const replaced = live.slice(start, start + targets.length);
    assert.ok(start >= 0 && equal(replaced.map(row => row.event.event_id), targets),
      `${where}: replacement is outside the live range [${targets.join(', ')}]`);

    const summary = event.origin === 'summary';
    const prune = event.kind === 'tool_result' && (targets.length > 0 || !parent);
    if (operation || summary || prune) {
      const kind = summary ? 'summary' : 'prune';
      assert.ok((summary || prune) && operation?.kind === kind && equal(operation.context.affected_event_ids, targets),
        `${where}: ${kind} targets differ from operation ${operation?.event_id}`);
      if (summary) {
        const blocks = operation.content;
        // The actual checkpoint includes the summary plus runtime framing.
        assert.ok(event.summary_event_id === operation.event_id && blocks?.length &&
          event.content.some((_, i) => equal(event.content.slice(i, i + blocks.length), blocks)),
          `${where}: checkpoint differs from summary ${operation.event_id}`);
      } else {
        const original = replaced[0]?.event;
        assert.ok(targets.length === 1 && original.kind === 'tool_result' && event.tool_call_id &&
          event.message_id === original.message_id && event.tool_call_id === original.tool_call_id &&
          event.tool_call_id === event.tool?.call_id && original.tool_call_id === original.tool?.call_id,
          `${where}: prune differs from tool result ${targets[0]}`);
      }
      operation = undefined;
    } else if (targets.length) {
      assert.ok(hidden(event) && replaced.every(row => hidden(row.event)), `${where}: unexpected message replacement`);
    }

    let source;
    if (parent) source = { kind: 'history', event_ids: [id] };
    else if (summary || prune) {
      assert.ok(replaced.every(row => row.source), `${where}: replacement has no history source`);
      source = { kind: summary ? 'summary' : 'prune', event_ids: replaced.flatMap(row => row.source.event_ids) };
    }
    live.splice(start, targets.length, { event, source });
  }
  assert.ok(!operation, `${label}: missing replacement for ${operation?.event_id}`);
  // Empty control messages are still valid replacement anchors during replay.
  return live.filter(({ event }) => !['system', 'developer', 'assistant'].includes(event.role) || event.content.length);
}

export function extractContext({ history, probe, input, attachments = [] }) {
  const label = `${probe.probe_id}/${input.condition}`, end = probe.history_end_exclusive;
  assert.ok(input.probe_id === probe.probe_id && Number.isSafeInteger(end) && end >= 0 && end <= history.length &&
    input.answer_start_index === end + input.context_events.length, `${label}: invalid input boundary`);
  const question = input.context_events.find(e => e.event_id === input.question_event_id);
  const at = `${label} question ${input.question_event_id}`;
  assert.ok(question?.role === 'user' && question.origin === 'user' && question.message_id, `${at}: missing user event`);
  const positions = input.messages.flatMap((m, i) => m.message_id === question.message_id ? [i] : []);
  assert.equal(positions.length, 1, `${at}: expected one request position, found [${positions}]`);
  const questionIndex = positions[0];
  const text = question.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
  assert.ok(text.length && [text, text + '\n', text + '\r\n'].includes(probe.question),
    `${at} message ${questionIndex}: question text differs`);

  const live = replay(history, probe, input, label);
  const media = new Map(attachments.map(a => [a.attachment_id, a.media_type]));
  const messages = [], bindings = [];
  for (let i = 0; i < Math.max(live.length, input.messages.length); i++) {
    const row = live[i], m = input.messages[i];
    const where = `${label} message ${i} (event ${row?.event.event_id ?? 'absent'}, request ID ${m?.message_id ?? 'absent'})`;
    assert.ok(row && m, `${where}: request length differs from replay`);
    const { event, source } = row;
    for (const field of requestFields) assert.ok(equal(m[field], event[field]), `${where}: ${field} differs from replay`);
    if (i === questionIndex) assert.equal(event.event_id, question.event_id, `${where}: wrong question event`);
    if (i >= questionIndex || hidden(m)) continue;

    assert.ok(source, `${where}: no source in history prefix`);
    checkAttachments(m, media, where);
    messages.push({ ...visibleMessage(m), source });
    bindings.push({ requestIndex: i, eventId: event.event_id });
  }
  return { context: { format_version: 1, probe_id: probe.probe_id, messages },
    questionIndex, bindings, requestEventIds: live.map(row => row.event.event_id) };
}

// A saved snapshot stops immediately before the question. No model, run or
// question event is needed. Local change events belong to the probe stream.
export function contextFromSnapshot(history, probe, snapshot) {
  const live = replay(history, probe, { context_events: snapshot.context_events }, probe.probe_id)
    .filter(row => !hidden(row.event));
  assert.equal(snapshot.messages.length, live.length, 'Snapshot length differs from effective messages');
  const messages = snapshot.messages.map((message, i) => {
    validate(message, 'message');
    const { event, source } = live[i];
    assert.ok(source && requestFields.every(k => equal(message[k], event[k])),
      `${probe.probe_id} snapshot message ${i} differs from event ${event.event_id}`);
    return { ...visibleMessage(message), source };
  });
  return { format_version: 1, probe_id: probe.probe_id, messages };
}

// Validate a standalone context from the parent prefix. When an off record
// exists, the dataset checker also compares the exact replacement text.
export function checkContext(history, probe, context, attachments) {
  validate(context, 'context');
  assert.equal(context.probe_id, probe.probe_id, 'Context belongs to a different probe');
  assert.equal(history.length, probe.history_end_exclusive, 'Wrong context boundary');
  const media = new Map(attachments.map(a => [a.attachment_id, a.media_type]));
  const live = replay(history, probe, { context_events: [] }, probe.probe_id)
    .map(row => row.event).filter(e => !hidden(e));
  let position = 0;
  for (const [i, message] of context.messages.entries()) {
    const { source, ...body } = message, ids = source.event_ids;
    const where = `${probe.probe_id} context message ${i}`;
    checkAttachments(message, media, where);
    const event = live[position];
    assert.ok(ids.every((id, j) => live[position + j]?.event_id === id),
      `${where}: source outside the effective history prefix or out of order`);
    if (source.kind === 'history') {
      assert.ok(ids.length === 1 && equal(body, visibleMessage(event)), `${where}: history content differs`);
    } else if (source.kind === 'prune') {
      assert.ok(ids.length === 1 && event.kind === 'tool_result' && message.role === 'tool' &&
        message.origin === 'tool' && message.tool_call_id === event.tool_call_id && message.is_error === event.is_error,
        `${where}: invalid prune source`);
    } else {
      assert.ok(message.origin === 'summary' && message.role === 'user' && !('tool_call_id' in message) &&
        !('is_error' in message), `${where}: invalid summary message`);
    }
    position += ids.length;
  }
  assert.equal(position, live.length, 'Context does not cover the effective history prefix');
  return context;
}

export function firstDifference(off, on) {
  const left = off.context.messages, right = on.context.messages;
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const field = left[i] && right[i] ? [...visibleFields, 'source'].find(k => !equal(left[i][k], right[i][k])) : 'length';
    if (!field) continue;
    const side = result => result.context.messages[i] ? { ...result.bindings[i], source: result.context.messages[i].source } : null;
    return { messageIndex: i, field, off: side(off), on: side(on) };
  }
  return null;
}
