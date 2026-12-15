import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { digest, eventId, files, inside, jsonBytes } from '../../tools/common.mjs';

export async function fixture({ visibleAttachment = false } = {}) {
  const workspace = await mkdtemp(join(tmpdir(), 'recall-command-'));
  const root = join(workspace, 'dataset'), historyId = 'fixture-history', probeId = 'fixture-probe';
  const catalog = { format_version: 1, dataset_version: 'fixture', preparation_stage: 'representative_generic', release_ready: false,
    histories: [], probes: [], references: [], runs: [], files: [] };
  const put = async (path, bytes) => {
    await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), bytes);
    catalog.files.push({ path, bytes: bytes.length, sha256: digest(bytes) });
  };
  const message = (stream, index, role, text) => ({ format_version: 1, event_id: eventId(stream, index), history_id: historyId,
    stream_id: stream, index, kind: 'message', message_id: `m-${stream}-${index}`, role, origin: role, content: [{ type: 'text', text }] });
  const history = [message(historyId, 0, 'assistant', 'The hidden label was blue.'), message(historyId, 1, 'assistant', 'Earlier planning answer'),
    message(historyId, 2, 'assistant', 'FUTURE_SENTINEL')];
  history[0].kind = 'attempt'; delete history[0].message_id;
  const binary = Buffer.from([0, 255, 13, 10, 1]), path = 'data/histories/fixture-history/attachment.bin';
  history[0].content.push({ type: 'attachment', attachment_id: 'binary', media_type: 'application/octet-stream' });
  await put(path, binary);
  const attachments = [{ attachment_id: 'binary', path, bytes: binary.length, sha256: digest(binary), media_type: 'application/octet-stream' }];
  if (visibleAttachment) {
    const bytes = Buffer.from('visible bytes'), file = 'data/histories/fixture-history/retained.bin';
    await put(file, bytes);
    attachments.push({ attachment_id: 'retained', path: file, bytes: bytes.length, sha256: digest(bytes), media_type: 'text/plain' });
    history[1].content.push({ type: 'attachment', attachment_id: 'retained', media_type: 'text/plain' });
  }
  const events = 'data/histories/fixture-history/events.jsonl'; await put(events, Buffer.from(history.map(e => JSON.stringify(e)).join('\n') + '\n'));
  const metadataPath = 'data/histories/fixture-history/history.json';
  await put(metadataPath, jsonBytes({ format_version: 1, history_id: historyId, event_count: 3, events, transcript: 'unused.md', construction: 'Synthetic fixture',
    attachments }));
  catalog.histories.push(metadataPath);
  const probe = { format_version: 1, probe_id: probeId, history_id: historyId, history_end_exclusive: 2, question: 'What was the label?',
    prior_planning_answer_in_history: true, context: `data/probes/${probeId}/context.json` };
  await put(probe.context, jsonBytes({ format_version: 1, probe_id: probeId,
    messages: [{ role: 'assistant', origin: 'assistant', content: history[1].content, source: { kind: 'history', event_ids: [history[1].event_id] } }] }));
  for (const condition of ['off', 'on']) {
    const question = message(`${probeId}-${condition}`, 2, 'user', probe.question);
    const input = { format_version: 1, probe_id: probeId, condition, question_event_id: question.event_id, answer_start_index: 3,
      messages: [history[1], question].map(({ role, origin, content, message_id }) => ({ role, origin, content, message_id })),
      tools: [{ name: 'recorded-tool' }], tool_history: {}, model: { model: 'recorded-model' }, context_events: [question] };
    const runId = `${probeId}-${condition}`, base = `results/${runId}`;
    const run = { format_version: 1, run_id: runId, probe_id: probeId, history_id: historyId, condition,
      parent_event_count: 2, event_count: 2, input: base + '/input.json', events: base + '/events.jsonl',
      answer: base + '/answer.md', answer_event_id: eventId(runId, 3), scores: base + '/scores.json',
      transcript: base + '/transcript.md', retrieval_references: [] };
    await put(run.input, jsonBytes(input)); await put(run.answer, Buffer.from('ANSWER_SENTINEL'));
    await put(base + '/run.json', jsonBytes(run)); catalog.runs.push(base + '/run.json');
  }
  const probePath = `data/probes/${probeId}/probe.json`; await put(probePath, jsonBytes(probe)); catalog.probes.push(probePath);
  const ref = `data/references/${probeId}/reference.json`;
  await put(ref, jsonBytes({ format_version: 1, probe_id: probeId,
    criteria: [{ criterion_id: 'D1', expected: 'REFERENCE_SENTINEL', evidence_event_ids: [history[0].event_id] }] }));
  catalog.references.push(ref);
  await writeFile(join(root, 'catalog.json'), jsonBytes(catalog));
  return { workspace, root, probeId, binary,
    snapshot: async () => Promise.all((await files(root)).map(async path => [path, digest(await readFile(join(root, path)))])),
    close: async () => { assert.ok(inside(tmpdir(), workspace) && resolve(tmpdir()) !== resolve(workspace)); await rm(workspace, { recursive: true, force: true }); } };
}
