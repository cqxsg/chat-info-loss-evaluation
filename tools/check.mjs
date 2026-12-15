import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileDigest, localPath, readJsonl } from './common.mjs';
import { catalogAt, checkEventIdentity, checkReference, readContext, readListed, readRunInput } from './load.mjs';
import { render } from './render.mjs';
import { validate } from './schema.mjs';

export function checkEvents(events, historyId, streamId, start = 0, parent = []) {
  const seen = new Map(parent.map(e => [e.event_id, e]));
  const calls = new Set(parent.filter(e => e.kind === 'tool_call').map(e => e.tool.call_id));
  for (const [i, e] of events.entries()) {
    validate(e, 'event'); checkEventIdentity(e, historyId, streamId, start + i); assert.ok(!seen.has(e.event_id), 'Duplicate event');
    if (e.kind === 'tool_call') { assert.ok(e.tool?.name && typeof e.tool.arguments === 'string'); assert.ok(!calls.has(e.tool.call_id), 'Duplicate tool call'); calls.add(e.tool.call_id); }
    if (e.kind === 'tool_result') assert.ok(e.tool && calls.has(e.tool.call_id), 'Unmatched tool result');
    if (e.context) for (const id of e.context.affected_event_ids) assert.ok(seen.has(id), 'Unknown/future context reference');
    for (const id of e.replaces_event_ids ?? []) assert.ok(seen.has(id), 'Unknown replacement event');
    if (e.summary_event_id) assert.equal(seen.get(e.summary_event_id)?.kind, 'summary');
    if (['message', 'tool_result'].includes(e.kind)) validate(Object.fromEntries(Object.keys(e).filter(k => ['role', 'origin', 'content', 'message_id', 'tool_call_id', 'is_error', 'summary_event_id'].includes(k)).map(k => [k, e[k]])), 'message');
    if (e.origin === 'summary') assert.ok(e.summary_event_id, 'Summary message needs its checkpoint');
    if (e.kind === 'summary' || e.kind === 'prune') assert.ok(e.context?.affected_event_ids.length, 'Context operation needs affected content');
    seen.set(e.event_id, e);
  }
  return seen;
}
export async function checkDataset(root, { nativeCheck } = {}) {
  const catalog = await catalogAt(root);
  const listed = new Set(catalog.files.map(f => f.path));
  const readText = async path => { assert.ok(listed.has(path), `Unlisted reference ${path}`); return readFile(await localPath(root, path), 'utf8'); };
  for (const f of catalog.files) {
    const path = await localPath(root, f.path);
    assert.equal((await stat(path)).size, f.bytes); assert.equal(await fileDigest(path), f.sha256, `Digest mismatch: ${f.path}`);
  }
  const samples = new Set();
  const histories = new Map(), probes = new Map(), references = new Map(), runs = new Map();
  const readEvents = async path => {
    assert.ok(listed.has(path), 'Unlisted events');
    const out = []; for await (const e of readJsonl(await localPath(root, path))) out.push(e); return out;
  };
  const unique = (map, id, value) => { assert.ok(!map.has(id), `Duplicate ID: ${id}`); map.set(id, value); };
  for (const path of catalog.histories) {
    const metadata = await readListed(root, catalog, path, 'history');
    const events = await readEvents(metadata.events);
    assert.equal(events.length, metadata.event_count); checkEvents(events, metadata.history_id, metadata.history_id);
    assert.equal(await readText(metadata.transcript), render(events, metadata.history_id, metadata.attachments, metadata.transcript), 'Reading view differs from events');
    const attachmentIds = new Set();
    for (const a of metadata.attachments) {
      assert.ok(!attachmentIds.has(a.attachment_id)); attachmentIds.add(a.attachment_id);
      const row = catalog.files.find(f => f.path === a.path); assert.ok(row); assert.equal(row.bytes, a.bytes); assert.equal(row.sha256, a.sha256);
    }
    for (const e of events) for (const b of e.content ?? []) if (b.type === 'attachment') assert.ok(attachmentIds.has(b.attachment_id), 'Unresolved attachment');
    unique(histories, metadata.history_id, { metadata, events });
  }
  for (const path of catalog.probes) {
    const probe = await readListed(root, catalog, path, 'probe'); const h = histories.get(probe.history_id); assert.ok(h);
    assert.ok(probe.history_end_exclusive <= h.events.length);
    assert.equal(path, `data/probes/${probe.probe_id}/probe.json`, 'Unexpected probe location');
    const history = h.events.slice(0, probe.history_end_exclusive);
    const context = await readContext(root, catalog, probe, history, h.metadata.attachments);
    samples.add(path); samples.add(probe.context);
    unique(probes, probe.probe_id, { probe, context, history, metadata: h.metadata });
  }
  for (const path of catalog.references) {
    const reference = await readListed(root, catalog, path, 'reference'); const p = probes.get(reference.probe_id); assert.ok(p);
    assert.equal(path, `data/references/${p.probe.probe_id}/reference.json`, 'Unexpected reference location');
    checkReference(reference, p.probe, p.history);
    samples.add(path);
    unique(references, reference.probe_id, reference);
  }
  let eventCount = [...histories.values()].reduce((n, h) => n + h.events.length, 0);
  for (const path of catalog.runs) {
    const run = await readListed(root, catalog, path, 'run'); const p = probes.get(run.probe_id); assert.ok(p);
    const base = `results/${run.run_id}`;
    assert.equal(path, base + '/run.json', 'Unexpected run location');
    const { input, context } = await readRunInput(root, { ...p, catalog }, run);
    if (run.condition === 'off') assert.deepEqual(context, p.context, 'Baseline differs from recorded off input');
    samples.add(path); samples.add(run.input);
    for (const [key, name] of Object.entries({ events: 'events.jsonl', answer: 'answer.md', transcript: 'transcript.md', scores: 'scores.json' })) {
      assert.equal(run[key], base + '/' + name, 'Unexpected run file location'); samples.add(run[key]);
    }
    const events = await readEvents(run.events); assert.equal(events.length, run.event_count);
    const indexed = checkEvents(events, run.history_id, run.run_id, run.parent_event_count, p.history);
    assert.deepEqual(events.filter(e => e.index < input.answer_start_index), input.context_events, 'Input context differs from continuation');
    const activity = events.find(e => e.index === input.answer_start_index);
    assert.ok(activity && (['attempt', 'tool_call'].includes(activity.kind) || activity.kind === 'message' && activity.role === 'assistant'), 'Input boundary is not model activity');
    assert.equal(await readText(run.transcript), render(events, run.run_id, p.metadata.attachments, run.transcript));
    const answer = indexed.get(run.answer_event_id); assert.ok(answer && answer.role === 'assistant');
    for (const ref of run.retrieval_references) {
      for (const id of ref.event_ids) assert.ok(indexed.has(id) && indexed.get(id).index < run.parent_event_count, 'Invalid retrieval source');
      for (const id of ref.occurrence_event_ids) assert.ok(indexed.has(id), 'Invalid retrieval occurrence');
      if (ref.status === 'source-linked') assert.ok(ref.event_ids.length);
    }
    assert.equal((await readText(run.answer)).trim(), answer.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim());
    const scores = await readListed(root, catalog, run.scores, 'scores'); assert.equal(scores.run_id, run.run_id);
    const ref = references.get(run.probe_id); assert.ok(ref); assert.equal(scores.criteria.length, ref.criteria.length);
    const labels = {}, ids = new Set();
    for (const c of scores.criteria) {
      assert.ok(!ids.has(c.criterion_id)); ids.add(c.criterion_id);
      const reference = ref.criteria.find(r => r.criterion_id === c.criterion_id); assert.ok(reference);
      assert.deepEqual(c.evidence_event_ids, reference.evidence_event_ids); labels[c.label] = (labels[c.label] ?? 0) + 1;
    }
    assert.deepEqual(scores.counts.labels, labels); unique(runs, run.run_id, { metadata: run, events, input }); eventCount += events.length;
  }
  for (const id of probes.keys()) assert.ok(references.has(id), 'Missing scoring reference');
  for (const path of listed) {
    if (/^(?:data\/(?:probes|references)|results)\//.test(path)) assert.ok(samples.has(path), 'Unregistered sample or run file: ' + path);
  }
  let nativeSessions = 0;
  if (catalog.native_sessions?.length) {
    const { checkNativeCatalog } = await import('../adapters/dsh/tools/native-compare.mjs');
    nativeSessions = await checkNativeCatalog(root, catalog, { histories, runs }, nativeCheck);
  } else {
    assert.ok(!catalog.files.some(f => f.path.startsWith('adapters/dsh/sessions/')), 'Orphaned native catalog files');
  }
  return { passed: true, histories: histories.size, probes: probes.size, contexts: probes.size, runs: runs.size, events: eventCount, files: catalog.files.length,
    ...(catalog.native_sessions ? { nativeSessions } : {}) };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await checkDataset(resolve(process.argv[2] ?? dirname(fileURLToPath(new URL('../catalog.json', import.meta.url)))))));
}
