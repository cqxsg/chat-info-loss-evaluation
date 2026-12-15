// Cross-representation checks use only the standard library. Strict DSH loading
// is added by the preparation caller after installing the adapter dependencies.
import assert from 'node:assert/strict';
import { dirname, posix } from 'node:path';
import { localPath } from '../../../tools/common.mjs';
import { content, message, nativeMessage } from './projection.mjs';
import { genericBlocks, readNativeBundle } from './native-bundle.mjs';

const identity = { clean: value => value };
const resolveAttachment = b => ({ type: 'attachment', attachment_id: b.id, media_type: b.mediaType, ...(b.alt ? { alt: b.alt } : {}) });
export function nativePlan(bundle) {
  const refs = new Map(bundle.mapping.records.map(r => [r.seq, r.event_id]));
  const summaries = new Map(bundle.events.filter(e => e.type === 'compaction/summary').map(e => [e.data.compactionId, refs.get(e.seq)]));
  return { ref(seq) { assert.ok(refs.has(seq), `Unmapped native content: ${seq}`); return refs.get(seq); },
    summaryRef(_role, id) { assert.ok(summaries.has(id), 'Unmapped native summary'); return summaries.get(id); } };
}

export function publicNativeMessage(bundle, msg, seq, plan = nativePlan(bundle)) {
  const event = bundle.events[seq]; assert.ok(nativeMessage(event), 'Native message has no content event');
  // The caller supplies either the stored message or the actual DSH derivation.
  const derived = event.type === 'user/message' ? { ...event, data: msg } : { ...event, data: { ...event.data, message: msg } };
  return message({ ...msg, content: genericBlocks(derived, bundle.mapping) }, bundle.mapping.role, plan, identity, resolveAttachment);
}

export function projectNative(bundle) {
  const plan = nativePlan(bundle), { mapping } = bundle;
  return mapping.records.map((r, index) => {
    const e = bundle.events[r.seq], m = nativeMessage(e);
    const kind = e.type === 'tool/result' ? 'tool_result' : e.type.endsWith('/message') ? 'message' :
      { 'tool/call': 'tool_call', 'compaction/summary': 'summary', 'compaction/prune': 'prune', 'assistant/attempt': 'attempt' }[e.type];
    assert.ok(kind, `Unexpected native content: ${e.type}`);
    const out = { format_version: 1, event_id: r.event_id, history_id: mapping.history_id,
      stream_id: r.seq < mapping.history_end_exclusive ? mapping.history_id : mapping.session_id, index, kind };
    if (m) Object.assign(out, publicNativeMessage(bundle, m, e.seq, plan));
    if (kind === 'tool_call') out.tool = { call_id: e.data.callId, name: e.data.name, arguments: e.data.arguments };
    if (kind === 'tool_result') out.tool = { call_id: m.toolCallId, is_error: Boolean(m.isError) };
    if (kind === 'summary') out.content = content(genericBlocks(e, mapping), resolveAttachment);
    if (kind === 'attempt') Object.assign(out, { role: 'assistant', origin: 'assistant', content: content(genericBlocks(e, mapping), resolveAttachment) });
    if (['summary', 'prune'].includes(kind)) out.context = { affected_event_ids: e.data.shadowedSeqs.map(seq => plan.ref(seq)) };
    if (e.surfaceOp?.op === 'replace') out.replaces_event_ids = e.sourceEventSeqs.filter(seq => nativeMessage(bundle.events[seq])).map(seq => plan.ref(seq));
    return out;
  });
}

export function visibleNativeEvents(bundle, end = bundle.events.length) {
  const surface = [];
  for (const e of bundle.events.slice(0, end)) {
    if (!nativeMessage(e)) continue;
    if (e.surfaceOp === 'append') surface.push(e);
    else if (e.surfaceOp?.op === 'replace') {
      const start = surface.findIndex(x => x.seq === e.surfaceOp.startSeq), last = surface.findIndex(x => x.seq === e.surfaceOp.endSeq);
      assert.ok(start >= 0 && last >= start, 'Native replacement is outside the effective surface');
      const removed = surface.slice(start, last + 1);
      assert.ok(removed.every(x => e.sourceEventSeqs?.includes(x.seq)), 'Native replacement omits selected messages');
      surface.splice(start, last - start + 1, e);
    } else assert.fail('Native message lacks a surface operation');
  }
  // DSH keeps empty control-message nodes as replacement anchors, but excludes
  // empty system/developer/assistant messages from the model-visible list.
  return surface.filter(e => !['system/message', 'developer/message', 'assistant/message'].includes(e.type) || nativeMessage(e).content.length > 0);
}

export function compareNativeInput(bundle, input) {
  const end = bundle.mapping.input_boundary.end_exclusive;
  assert.equal(bundle.mapping.input_boundary.question_event_id, input.question_event_id);
  assert.equal(bundle.mapping.records.filter(r => r.seq < end).length, input.answer_start_index);
  const plan = nativePlan(bundle), messages = visibleNativeEvents(bundle, end).map(e => publicNativeMessage(bundle, nativeMessage(e), e.seq, plan));
  assert.deepEqual(messages, input.messages, 'Native input messages differ');
  const header = bundle.events.slice(0, end).findLast(e => e.type === 'request/header')?.data.header;
  assert.deepEqual(header?.config, input.model, 'Native input model differs');
  assert.deepEqual(header?.tools ?? [], input.tools, 'Native input tools differ');
}

export async function checkNativeCatalog(root, catalog, { histories, runs }, strictCheck) {
  const entries = catalog.native_sessions ?? [], bundles = new Map(), registered = new Set();
  const listed = new Map(catalog.files.map(f => [f.path, f]));
  for (const path of entries) {
    assert.ok(listed.has(path), 'Unlisted native export');
    const bundle = await readNativeBundle(dirname(await localPath(root, path)));
    const { mapping } = bundle;
    assert.equal(path, `adapters/dsh/sessions/${mapping.session_id}/export.json`, 'Native export location differs');
    assert.ok(!bundles.has(mapping.session_id), 'Duplicate native session'); bundles.set(mapping.session_id, bundle);
    registered.add(path);
    for (const f of bundle.manifest.files) {
      const full = posix.join(posix.dirname(path), f.path); registered.add(full);
      assert.deepEqual(listed.get(full), { ...f, path: full }, 'Native file differs from catalog');
    }
    const history = histories.get(mapping.history_id); assert.ok(history, 'Unknown native parent');
    assert.deepEqual(mapping.attachments.map(({ path, ...a }) => a), history.metadata.attachments.map(({ path, ...a }) => a), 'Native resources differ from generic resources');
    const expected = [...history.events]; let input;
    if (mapping.role !== 'history') {
      const run = runs.get(mapping.session_id); assert.ok(run, 'Unknown native answer');
      assert.equal(run.metadata.condition, mapping.role); assert.equal(run.metadata.history_id, mapping.history_id);
      expected.length = run.metadata.parent_event_count;
      expected.push(...run.events); input = run.input;
      compareNativeInput(bundle, input);
    }
    assert.deepEqual(projectNative(bundle), expected, 'Native content or relationships differ from generic data');
    visibleNativeEvents(bundle);
    if (strictCheck) await strictCheck(bundle, input);
  }
  const nativeFiles = catalog.files.filter(f => f.path.startsWith('adapters/dsh/sessions/')).map(f => f.path);
  assert.deepEqual(nativeFiles.sort(), [...registered].sort(), 'Orphaned native catalog files');
  if (!entries.length) return 0;
  assert.equal(bundles.size, histories.size + runs.size, 'Native coverage differs from histories and runs');
  for (const historyId of histories.keys()) {
    const parent = bundles.get(historyId); assert.ok(parent && parent.mapping.role === 'history', 'Missing native main history');
    assert.equal(parent.mapping.history_end_exclusive, parent.events.length - 1);
    const children = [...bundles.values()].filter(b => b.mapping.history_id === historyId && b.mapping.role !== 'history');
    for (const child of children) {
      const end = child.mapping.history_end_exclusive;
      const run = runs.get(child.mapping.session_id).metadata;
      if (run.parent_event_count === histories.get(historyId).events.length) {
        assert.equal(end, parent.mapping.history_end_exclusive, 'Native parent boundary differs');
      }
      assert.ok(end <= parent.mapping.history_end_exclusive, 'Native child exceeds parent');
      assert.deepEqual(child.events.slice(0, end), parent.events.slice(0, end), 'Native parent prefix differs');
      assert.deepEqual(child.mapping.records.filter(r => r.seq < end), parent.mapping.records.filter(r => r.seq < end), 'Native parent mapping differs');
    }
  }
  return bundles.size;
}
