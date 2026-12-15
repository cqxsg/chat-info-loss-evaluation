import assert from 'node:assert/strict';
import { extractContext, firstDifference } from '../../../tools/context.mjs';
import { render } from '../../../tools/render.mjs';
import { publicWriter, writeSample } from '../../../tools/prepare-sample.mjs';
import { caseContext } from './case-context.mjs';
import { firstInput } from './input.mjs';
import { retrievalReferences } from './retrieval.mjs';

const textOf = m => m.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
export async function prepareCase(definition, sources, documents, policy, emit) {
  const context = caseContext(definition, sources, documents, policy);
  const { attachmentSources, privacy, ids, attachments, resolveAttachment, converted } = context;
  sources = context.sources;
  const write = publicWriter(privacy, emit);
  const probe = { format_version: 1, probe_id: definition.probeId, history_id: definition.historyId,
    history_end_exclusive: ids.publicParentCount, question: privacy.clean(documents.question),
    prior_planning_answer_in_history: documents.priorPlanningAnswerInHistory };
  const refs = { format_version: 1, probe_id: definition.probeId, criteria: documents.evaluation.criteria.map(c => ({
    criterion_id: `${definition.probeId}:${c.id}`, expected: privacy.clean(c.expected),
    evidence_event_ids: c.sourceSeqs.map(seq => {
      assert.ok(seq >= 0 && seq < ids.parentCount); return ids.eventRef('history', seq);
    }) })) };
  assert.ok(refs.criteria.every(c => c.evidence_event_ids.length > 0), 'Every criterion needs public evidence');
  const inputs = {}, baselines = {};
  for (const role of ['off', 'on']) {
    const input = firstInput(definition, role, sources[role].segments[0], ids, privacy, documents.question, converted[role], resolveAttachment);
    inputs[role] = input;
    baselines[role] = extractContext({ history: converted.history, probe, input, attachments });
  }
  const difference = firstDifference(baselines.off, baselines.on);
  assert.ok(!difference, definition.probeId + ': baseline difference requires review ' + JSON.stringify(difference));
  const sample = await writeSample({ history: converted.history, attachments, attachmentSources, probe,
    construction: 'Task interaction with a simulated user and authored historical background; not an unmodified human conversation.',
    context: baselines.off.context, reference: refs }, write);
  const checks = [];
  for (const role of ['off', 'on']) {
    const source = sources[role], runId = definition.runIds[role];
    const events = converted[role], input = inputs[role];
    const final = source.events.findLast(e => e.type === 'assistant/message');
    const answer = role === 'off' ? documents.baselineAnswer : documents.answer;
    assert.equal(textOf(final.data.message).trim(), answer.trim(), 'Published answer differs from native final answer');
    const evaluation = role === 'off' ? documents.baselineEvaluation : documents.evaluation;
    assert.equal(evaluation.criteria.length, refs.criteria.length);
    const criteria = evaluation.criteria.map(c => {
      const reference = refs.criteria.find(r => r.criterion_id.endsWith(`:${c.id}`)); assert.ok(reference);
      const label = c.label;
      const onCriterion = documents.evaluation.criteria.find(x => x.id === c.id);
      assert.equal(c.expected, onCriterion.expected, 'Conditions use different criterion definitions');
      assert.deepEqual(c.sourceSeqs, onCriterion.sourceSeqs, 'Conditions use different criterion evidence');
      return { criterion_id: reference.criterion_id, label, evidence_event_ids: reference.evidence_event_ids, explanation: privacy.clean(c.note ?? c.reason ?? ''),
        ...(c.answerQuotes ? { answer_quotes: privacy.clean(c.answerQuotes) } : {}) };
    });
    const counts = {};
    for (const criterion of criteria) counts[criterion.label] = (counts[criterion.label] ?? 0) + 1;
    const scores = { format_version: 1, run_id: runId, method: 'Criterion-based review of recorded answers.', reviewer_type: 'agent_authored_or_assisted',
      criteria, counts: { labels: counts } };
    const base = `results/${runId}`;
    const run = { format_version: 1, run_id: runId, probe_id: definition.probeId, history_id: definition.historyId, condition: role,
      parent_event_count: ids.publicParentCount, event_count: events.length, input: `${base}/input.json`, events: `${base}/events.jsonl`, answer: `${base}/answer.md`,
      answer_event_id: ids.eventRef(role, final.seq), scores: `${base}/scores.json`, transcript: `${base}/transcript.md`,
      retrieval_references: retrievalReferences(source.events, role, ids, privacy) };
    await write(run.input, input, 'input');
    await write(run.events, events.map(e => JSON.stringify(e)).join('\n') + '\n');
    await write(run.answer, privacy.clean(answer)); await write(run.scores, scores, 'scores');
    await write(run.transcript, render(events, runId, attachments, run.transcript));
    const path = `${base}/run.json`; await write(path, run, 'run'); sample.runs.push(path);
    checks.push({ condition: role, sourceEvents: source.events.length, emittedEvents: events.length,
      inheritedEvents: ids.parentCount, publicHistoryEvents: ids.publicParentCount, exactOriginalAnswer: true, questionIndex: input.question_event_id, firstAnswerIndex: input.answer_start_index });
  }
  const replayed = sources.on.segments[0].result.requests.some(r => r.kind === 'compaction' && r.replayed === true);
  if (replayed) {
    const firstActivity = role => sources[role].events.slice(ids.parentCount).find(e => ['assistant/attempt', 'assistant/message', 'tool/call'].includes(e.type)).seq;
    const off = sources.off.events.slice(ids.parentCount, firstActivity('off')).filter(e => e.type === 'compaction/summary');
    const on = sources.on.events.slice(ids.parentCount, firstActivity('on')).filter(e => e.type === 'compaction/summary');
    assert.equal(off.length, on.length);
    for (let i = 0; i < off.length; i++) {
      assert.deepEqual(off[i].data.summary, on[i].data.summary, 'Replayed summary changed');
      assert.deepEqual(off[i].data.shadowedSeqs, on[i].data.shadowedSeqs, 'Replayed selection changed');
      assert.ok(!Object.hasOwn(on[i].data, 'usage'), 'Replayed summary must not invent usage');
    }
    const requests = sources.on.segments[0].result.requests;
    assert.ok(requests.slice(0, requests.findIndex(r => r.kind === 'agent')).every(r => r.kind === 'compaction' && r.providerCalled === false && !('usage' in r)));
  }
  return { ...sample,
    audit: { historyId: definition.historyId, checks, summaryReplayChecked: replayed, ...privacy.audit(),
      eventProjection: ids.audit, recordedEvaluations: { off: documents.baselineEvaluation, on: documents.evaluation } } };
}
