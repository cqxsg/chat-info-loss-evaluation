import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { digest, keys, localPath, plainPath, readJson } from '../../../tools/common.mjs';
import { validate } from '../../../tools/schema.mjs';
import { checkBlock, checkMessage, fields } from './v4-source.mjs';
import { nativeMessage } from './projection.mjs';

const structuralTypes = { tool_configuration: ['request/header'], load_boundary: ['session/end-seed'],
  lifecycle: ['turn/start', 'turn/end', 'step/start', 'step/end'], compaction_boundary: ['compaction/start', 'compaction/end'] };

export function parseNative(bytes) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  assert.ok(text.endsWith('\n'), 'Incomplete native JSONL');
  const [{ type, ...header }, ...events] = text.slice(0, -1).split('\n').map(JSON.parse);
  assert.equal(type, 'session');
  return { header, events };
}

export async function readNativeBundle(directory) {
  directory = resolve(directory); await plainPath(directory);
  const manifest = await readJson(await localPath(directory, 'export.json'));
  keys(manifest, ['format_version', 'session_id', 'files'], ['format_version', 'session_id', 'files']);
  assert.equal(manifest.format_version, 1); assert.match(manifest.session_id, /^[a-z][a-z0-9-]+$/);
  validate(manifest, 'native_export');
  assert.equal(new Set(manifest.files.map(f => f.path)).size, manifest.files.length, 'Duplicate native file');
  const bytes = new Map();
  for (const f of manifest.files) {
    keys(f, ['path', 'bytes', 'sha256'], ['path', 'bytes', 'sha256']);
    const value = await readFile(await localPath(directory, f.path));
    assert.equal(value.length, f.bytes, `Export length differs: ${f.path}`);
    assert.equal(digest(value), f.sha256, `Export digest differs: ${f.path}`); bytes.set(f.path, value);
  }
  const { header, events } = parseNative(bytes.get('session.v4.jsonl'));
  keys(header, ['version', 'id', 'createdAt', 'isSeeded', 'delegationDepth'], ['version', 'id', 'createdAt', 'isSeeded', 'delegationDepth']);
  assert.equal(header.version, 4); assert.equal(header.id, manifest.session_id); assert.equal(header.createdAt, 0); assert.equal(header.isSeeded, false);
  assert.equal(header.delegationDepth, 0);
  const mapping = JSON.parse(bytes.get('mapping.json'));
  validate(mapping, 'native_mapping');
  assert.deepEqual([...bytes.keys()].sort(), ['mapping.json', 'session.v4.jsonl', ...mapping.attachments.map(a => a.path)].sort(), 'Unlisted native resource');
  const attachmentIds = new Set();
  for (const a of mapping.attachments) {
    assert.match(a.attachment_id, /^[a-z][a-z0-9-]+$/);
    assert.equal(a.path, `attachments/${a.attachment_id}.bin`);
    assert.ok(!attachmentIds.has(a.attachment_id), 'Duplicate attachment'); attachmentIds.add(a.attachment_id);
    const payload = bytes.get(a.path); assert.ok(payload, 'Missing native attachment');
    assert.equal(payload.length, a.bytes); assert.equal(digest(payload), a.sha256, 'Attachment digest differs');
  }
  assert.equal(mapping.format_version, 1); assert.equal(mapping.session_id, header.id);
  assert.ok(['history', 'off', 'on'].includes(mapping.role)); assert.match(mapping.history_id, /^[a-z][a-z0-9-]+$/);
  if (mapping.role === 'history') assert.equal(mapping.session_id, mapping.history_id);
  const positions = new Set(), ids = new Set();
  let previous = -1;
  for (const r of mapping.records) {
    keys(r, ['event_id', 'seq'], ['event_id', 'seq']);
    assert.ok(typeof r.event_id === 'string' && !ids.has(r.event_id), 'Duplicate public event'); ids.add(r.event_id);
    const owner = r.seq < mapping.history_end_exclusive ? mapping.history_id : mapping.session_id;
    assert.ok(r.event_id.startsWith(`${owner}:`) && /^e\d{6,}$/.test(r.event_id.slice(owner.length + 1)), 'Invalid public event identity');
    assert.ok(Number.isSafeInteger(r.seq) && events[r.seq] && !positions.has(r.seq), 'Invalid content mapping'); positions.add(r.seq);
    assert.ok(r.seq > previous, 'Content mapping is out of order'); previous = r.seq;
    assert.ok(!Object.values(structuralTypes).flat().includes(events[r.seq].type), 'Content mapping names a structural record');
  }
  for (const r of mapping.structural_records) {
    keys(r, ['seq', 'purpose'], ['seq', 'purpose']);
    assert.ok(Number.isSafeInteger(r.seq) && events[r.seq] && !positions.has(r.seq), 'Invalid structural mapping'); positions.add(r.seq);
    const expected = structuralTypes[r.purpose];
    assert.ok(expected?.includes(events[r.seq].type), 'Invalid structural purpose');
  }
  assert.equal(positions.size, events.length, 'Unmapped native records');
  assert.ok(Number.isSafeInteger(mapping.history_end_exclusive) && mapping.history_end_exclusive >= 0 && mapping.history_end_exclusive < events.length);
  if (mapping.role === 'history') assert.equal(mapping.input_boundary, undefined);
  else {
    keys(mapping.input_boundary, ['end_exclusive', 'question_event_id'], ['end_exclusive', 'question_event_id']);
    const end = mapping.input_boundary.end_exclusive;
    assert.ok(Number.isSafeInteger(end) && end >= mapping.history_end_exclusive && end < events.length);
    const question = mapping.records.find(r => r.event_id === mapping.input_boundary.question_event_id);
    assert.ok(question && question.seq >= mapping.history_end_exclusive && question.seq < end && events[question.seq].type === 'user/message');
  }
  for (const e of events) {
    assert.equal(e.time, 0, 'Export contains a wall-clock timestamp');
    if (e.type === 'assistant/attempt') nativePartialContent(e);
    if (e.data.shadowedSeqs) for (const seq of e.data.shadowedSeqs) assert.ok(Number.isSafeInteger(seq) && seq >= 0 && seq < e.seq, 'Invalid context reference');
  }
  assert.equal(events.at(-1)?.type, 'session/end-seed', 'Missing final load boundary');
  validatePublicEvents(header, events, mapping);
  return { header, events, mapping, manifest, resourceBytes: new Map(mapping.attachments.map(a => [a.path, bytes.get(a.path)])) };
}

export function nativePartialContent(event) {
  return event.data.stream.map((record, index) => {
    keys(record, ['type', 'time', 'chunk'], ['type', 'time', 'chunk']);
    assert.equal(record.type, 'chunk'); assert.equal(record.time, 0);
    keys(record.chunk, ['type', 'index', 'block'], ['type', 'index', 'block']);
    assert.equal(record.chunk.type, 'block-end'); assert.equal(record.chunk.index, index);
    return record.chunk.block;
  });
}

export function nativeBlocks(event) {
  return nativeMessage(event)?.content ?? (event.type === 'compaction/summary' ? event.data.summary :
    event.type === 'assistant/attempt' ? nativePartialContent(event) : []);
}

export function genericBlocks(event, mapping) {
  return nativeBlocks(event).map((block, index) => {
    if (block.type !== 'file') return block;
    keys(block, ['type', 'attachment'], ['type', 'attachment']);
    const occurrence = mapping.attachment_occurrences.find(r => r.seq === event.seq && r.block_index === index);
    assert.ok(occurrence, 'Unresolved native attachment occurrence');
    const a = mapping.attachments.find(a => a.attachment_id === occurrence.attachment_id);
    assert.ok(a, 'Unresolved native attachment');
    assert.deepEqual(block.attachment, { attachmentId: `sha256:${a.sha256}`, name: `${a.attachment_id}.bin`, bytes: a.bytes });
    return { type: 'attachment', id: a.attachment_id, mediaType: a.media_type, ...(occurrence.alt !== undefined ? { alt: occurrence.alt } : {}) };
  });
}

function validatePublicEvents(header, events, mapping) {
  const positions = new Set(mapping.records.map(r => r.seq)), occurrences = new Set();
  for (const r of mapping.attachment_occurrences) {
    const key = `${r.seq}/${r.block_index}`;
    assert.ok(!occurrences.has(key), 'Duplicate attachment occurrence'); occurrences.add(key);
    assert.ok(positions.has(r.seq) && nativeBlocks(events[r.seq])[r.block_index]?.type === 'file', 'Dangling attachment occurrence');
  }
  for (const [seq, e] of events.entries()) {
    assert.equal(e.seq, seq, 'Native sequence gap');
    keys(e, ['type', 'seq', 'time', 'data', 'surfaceOp', 'sourceEventSeqs'], ['type', 'seq', 'time', 'data']);
    const allowed = { 'assistant/message': ['turn', 'step', 'message', 'stream'], 'tool/result': ['turn', 'step', 'message'],
      'compaction/summary': ['compactionId', 'summary', 'shadowedSeqs', 'shadowedRange'],
      'compaction/prune': ['shadowedSeqs', 'shadowedRange'], 'request/header': ['header', 'reason'] };
    assert.ok(fields[e.type], `Unknown native event: ${e.type}`); keys(e.data, allowed[e.type] ?? fields[e.type]);
    const blocks = genericBlocks(e, mapping); blocks.forEach(b => checkBlock(b));
    if (nativeMessage(e)) {
      const m = nativeMessage(e); checkMessage({ ...m, content: blocks });
      if (m.source?.kind === 'model') assert.ok(!Object.hasOwn(m.source, 'replayState'), 'Native message contains provider replay state');
    }
    for (const b of blocks) if (b.type === 'reasoning') assert.ok(!Object.hasOwn(b, 'signature'), 'Native content contains a reasoning signature');
    if (e.type === 'request/header') {
      keys(e.data.header, ['config', 'tools'], ['config']);
      keys(e.data.header.config, ['provider', 'model', 'maxTokens', 'reasoningEffort'], ['provider', 'model']);
      assert.ok(['initial', 'series', 'change'].includes(e.data.reason), 'Unexpected native header reason');
    }
    if (e.data.stream && e.type === 'assistant/message') assert.deepEqual(e.data.stream, [], 'Unexpected complete-message transport');
    for (const ref of e.sourceEventSeqs ?? []) assert.ok(Number.isSafeInteger(ref) && ref >= 0 && ref < seq, 'Invalid native source reference');
    if (e.surfaceOp && e.surfaceOp !== 'append') {
      keys(e.surfaceOp, ['op', 'startSeq', 'endSeq'], ['op', 'startSeq', 'endSeq']); assert.equal(e.surfaceOp.op, 'replace');
      assert.ok(e.surfaceOp.startSeq <= e.surfaceOp.endSeq && e.surfaceOp.endSeq < seq && positions.has(e.surfaceOp.startSeq) && positions.has(e.surfaceOp.endSeq), 'Invalid native replacement');
    }
    if (e.data.shadowedSeqs) {
      assert.ok(e.data.shadowedSeqs.length && e.data.shadowedSeqs.every(i => positions.has(i)), 'Dangling native selection');
      assert.deepEqual(e.data.shadowedRange, { start: e.data.shadowedSeqs[0], end: e.data.shadowedSeqs.at(-1) }, 'Native selection range differs');
    }
  }
}
