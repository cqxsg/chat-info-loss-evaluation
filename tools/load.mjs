import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, fileDigest, inside, jsonBytes, localPath, plainPath, readJson, readJsonl } from './common.mjs';
import { checkContext, extractContext } from './context.mjs';
import { validate } from './schema.mjs';

export async function catalogAt(root) {
  const catalog = validate(await readJson(await localPath(root, 'catalog.json')), 'catalog');
  if (catalog.preparation_stage === 'complete_native') assert.ok(catalog.native_sessions?.length > 0, 'Complete native catalog requires native sessions');
  const paths = new Set();
  for (const row of catalog.files) { assert.ok(!paths.has(row.path), 'Duplicate catalog path'); paths.add(row.path); await localPath(root, row.path); }
  for (const path of [...catalog.histories, ...catalog.probes, ...catalog.references, ...catalog.runs, ...(catalog.native_sessions ?? [])]) assert.ok(paths.has(path), 'Unlisted metadata');
  return catalog;
}
export async function readListed(root, catalog, path, name) {
  const row = catalog.files.find(f => f.path === path); assert.ok(row, 'Unlisted file');
  const bytes = await readFile(await localPath(root, path));
  assert.equal(bytes.length, row.bytes); assert.equal(digest(bytes), row.sha256, `File digest mismatch: ${path}`);
  return validate(JSON.parse(bytes), name);
}

export function checkEventIdentity(event, historyId, streamId, index) {
  assert.equal(event.index, index); assert.equal(event.history_id, historyId); assert.equal(event.stream_id, streamId);
  assert.ok(event.event_id.startsWith(streamId + ':e') && /^\d+$/.test(event.event_id.slice(streamId.length + 2)), 'Invalid stable event ID');
}
export function checkInputBoundary(history, probe, input, attachments = []) {
  validate(input, 'input');
  assert.equal(history.length, probe.history_end_exclusive);
  return extractContext({ history, probe, input, attachments }).context;
}

export async function readContext(root, catalog, probe, history, attachments) {
  assert.equal(probe.context, `data/probes/${probe.probe_id}/context.json`, 'Unexpected context location');
  const context = await readListed(root, catalog, probe.context, 'context');
  return checkContext(history, probe, context, attachments);
}

export function checkReference(reference, probe, history) {
  assert.equal(reference.probe_id, probe.probe_id, 'Wrong reference probe');
  const ids = new Set(history.map(e => e.event_id)), criteria = new Set();
  for (const c of reference.criteria) {
    assert.ok(!criteria.has(c.criterion_id), 'Duplicate criterion'); criteria.add(c.criterion_id);
    assert.ok(c.evidence_event_ids.length > 0 && c.evidence_event_ids.every(id => ids.has(id)), 'Invalid scoring evidence');
  }
}

export async function readRunInput(root, { catalog, probe, history, metadata }, run) {
  assert.equal(run.probe_id, probe.probe_id, 'Wrong run probe');
  assert.equal(run.history_id, probe.history_id, 'Wrong run history');
  assert.equal(run.parent_event_count, history.length, 'Wrong run boundary');
  assert.equal(run.run_id, `${probe.probe_id}-${run.condition}`, 'Wrong run ID');
  assert.equal(run.input, `results/${run.run_id}/input.json`, 'Unexpected input location');
  const input = await readListed(root, catalog, run.input, 'input');
  assert.equal(input.condition, run.condition, 'Input condition differs from run');
  const context = checkInputBoundary(history, probe, input, metadata.attachments);
  return { input, context };
}

export async function readRecordedInput(root, sample, condition) {
  assert.ok(['off', 'on'].includes(condition), 'Expected recorded condition');
  const { catalog, probe } = sample;
  let run;
  for (const path of catalog.runs) {
    const candidate = await readListed(root, catalog, path, 'run');
    if (candidate.probe_id !== probe.probe_id || candidate.condition !== condition) continue;
    assert.ok(!run, 'Ambiguous recorded run');
    assert.equal(path, `results/${candidate.run_id}/run.json`, 'Unexpected run location');
    run = candidate;
  }
  assert.ok(run, `No recorded run for ${probe.probe_id}/${condition}`);
  return (await readRunInput(root, sample, run)).input;
}

export async function loadHistory(root, probeId) {
  const catalog = await catalogAt(root);
  let probe;
  for (const path of catalog.probes) {
    const candidate = await readListed(root, catalog, path, 'probe');
    if (candidate.probe_id === probeId) { assert.ok(!probe, 'Duplicate probe'); probe = candidate; }
  }
  assert.ok(probe, 'Unknown probe');
  let metadata;
  for (const path of catalog.histories) {
    const candidate = await readListed(root, catalog, path, 'history');
    if (candidate.history_id === probe.history_id) { assert.ok(!metadata, 'Duplicate history'); metadata = candidate; }
  }
  assert.ok(metadata && probe.history_end_exclusive <= metadata.event_count, 'Invalid history boundary');
  const history = [];
  const historyFile = catalog.files.find(f => f.path === metadata.events); assert.ok(historyFile, 'Unlisted history');
  assert.equal(await fileDigest(await localPath(root, metadata.events)), historyFile.sha256, 'History digest mismatch');
  // Host-side validation reads provenance; bundle preparation selects model-facing files.
  for await (const e of readJsonl(await localPath(root, metadata.events))) {
    if (history.length === probe.history_end_exclusive) break;
    validate(e, 'event'); checkEventIdentity(e, probe.history_id, probe.history_id, history.length);
    history.push(e);
  }
  assert.equal(history.length, probe.history_end_exclusive, 'Incomplete history');
  return { catalog, probe, metadata, history };
}
// Host-side sample reading never opens a run, answer or score.
export async function loadProbe(root, probeId) {
  const { catalog, probe, metadata, history } = await loadHistory(root, probeId);
  const context = await readContext(root, catalog, probe, history, metadata.attachments);
  const path = `data/references/${probeId}/reference.json`;
  assert.ok(catalog.references.includes(path), 'Missing scoring reference');
  const reference = await readListed(root, catalog, path, 'reference');
  checkReference(reference, probe, history);
  return { probe, metadata, history, context, reference };
}

export async function loadRecorded(root, probeId, condition) {
  const sample = await loadHistory(root, probeId);
  const { probe, metadata, history } = sample;
  const input = await readRecordedInput(root, sample, condition);
  const visible = [...(condition === 'on' ? history : []), ...input.messages];
  const attachments = metadata.attachments.filter(a => visible.some(e => e.content?.some(b => b.type === 'attachment' && b.attachment_id === a.attachment_id)));
  return { format_version: 1, probe_id: probeId, condition, question: probe.question, history_end_exclusive: probe.history_end_exclusive, history, input, attachments };
}
export function boundedReader(view) {
  assert.equal(view.condition, 'on', 'Historical retrieval requires recall-on');
  const snapshot = structuredClone(view);
  const allowed = new Map(snapshot.history.map(e => [e.event_id, e]));
  return Object.freeze({
    event(id) { assert.ok(allowed.has(id), 'Event outside allowed history'); return structuredClone(allowed.get(id)); },
    input() { return modelInput(snapshot.input); },
    events() { return structuredClone(snapshot.history); }
  });
}
export function modelInput(input) {
  return structuredClone({ messages: input.messages, tools: input.tools, tool_history: input.tool_history, model: input.model });
}
export async function writeProbeBundle(root, destination, probeId, condition) {
  const view = await loadRecorded(root, probeId, condition);
  const target = resolve(destination);
  assert.ok(!inside(root, target) && !inside(target, root), 'Bundle must be separate from dataset');
  await plainPath(target); await mkdir(target); // An existing target is never replaced.
  if (condition === 'on') {
    await mkdir(join(target, 'retrieval'));
    await writeFile(join(target, 'retrieval/history.jsonl'), view.history.map(e => JSON.stringify(e)).join('\n') + '\n');
  }
  await writeFile(join(target, 'input.json'), jsonBytes(modelInput(view.input)));
  for (const a of view.attachments) {
    const fs = await import('node:fs/promises'); const bytes = await fs.readFile(await localPath(root, a.path));
    assert.equal(bytes.length, a.bytes); assert.equal(digest(bytes), a.sha256);
    await fs.mkdir(join(target, 'attachments'), { recursive: true });
    const name = `${a.sha256}.bin`; await localPath(target, `attachments/${name}`);
    await writeFile(join(target, 'attachments', name), bytes); a.path = `attachments/${name}`;
  }
  const metadata = { format_version: 1, probe_id: probeId, condition, attachments: view.attachments };
  await writeFile(join(target, 'probe.json'), jsonBytes(metadata));
  return metadata;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [root, probe, condition, destination] = process.argv.slice(2);
  assert.ok(process.argv.length === 6 && root && probe && condition && destination, 'Usage: node tools/load.mjs DATASET PROBE off|on NEW_DIRECTORY');
  await writeProbeBundle(resolve(root), destination, probe, condition);
  console.log('Probe input bundle prepared.');
}
