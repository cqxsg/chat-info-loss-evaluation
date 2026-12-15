import assert from 'node:assert/strict';
import { message } from './projection.mjs';

export function firstInput(definition, condition, source, plan, privacy, question, events, resolveAttachment) {
  const request = source.result.requests.find(r => r.kind === 'agent');
  assert.ok(request?.messages.length, 'Missing actual answer request');
  const questions = source.events.slice(plan.parentCount).filter(e => e.type === 'user/message' &&
    e.data.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim() === question.trim());
  assert.equal(questions.length, 1, 'Question must have one actual event');
  const activity = source.events.slice(plan.parentCount).find(e => ['assistant/attempt', 'assistant/message', 'tool/call'].includes(e.type));
  assert.ok(activity, 'Missing first answer event');
  const answerStart = plan.before(condition, activity.seq);
  const messages = request.messages.map(m => message(m, condition, plan, privacy, resolveAttachment));
  assert.ok(messages.some(m => m.message_id === privacy.clean(questions[0].data.id)), 'Question missing from initial request');
  return { format_version: 1, probe_id: definition.probeId, condition,
    question_event_id: plan.eventRef(condition, questions[0].seq), answer_start_index: answerStart, messages,
    tools: privacy.clean(request.tools), tool_history: privacy.clean(request.toolHistory),
    model: privacy.clean(Object.fromEntries(['provider', 'model', 'maxTokens', 'reasoningEffort'].filter(k => k in request).map(k => [k, request[k]]))),
    context_events: events.filter(e => e.index < answerStart) };
}
