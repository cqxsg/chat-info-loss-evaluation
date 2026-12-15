import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { digest, files, inside, jsonBytes } from '../../../tools/common.mjs';
import { buildNativeCase } from '../tools/native-export.mjs';
import { importNativeExport, partialContent, readNativeExport, readStoredSession, restoreSession, validateNative } from '../tools/native-runtime.mjs';
import { visibleNativeEvents } from '../tools/native-compare.mjs';
import { nativeMessage } from '../tools/projection.mjs';

const definition = { historyId: 'fixture-history', probeId: 'fixture-probe',
  runIds: { off: 'fixture-probe-off', on: 'fixture-probe-on' }, privateAliases: [] };
const policy = { version: 1, replacements: [], forbidden: ['archived-replay', 'archived-signature', 'compaction-diagnostic'],
  opaquePatterns: [], runtimeOnlyKeys: ['replayState', 'signature'] };
const config = { provider: 'fixture', model: 'offline', maxTokens: 100, reasoningEffort: 'high' };
const tools = [{ name: 'read', description: 'Fixture tool', parameters: { type: 'object', properties: {} } }];
const text = value => [{ type: 'text', text: value }];
function fixture() {
  const header = { type: 'session', version: 4, id: 'private-source-session', createdAt: 123, cwd: '/private/source', isSeeded: false, delegationDepth: 0 };
  const events = [], add = (type, data, extra = {}) => {
    const seq = events.length; events.push({ type, seq, time: seq + 1000, data, ...extra }); return seq;
  };
  const append = { surfaceOp: 'append' };
  add('permission/preset', { preset: 'default' });
  add('turn/start', { turn: 1 }); add('step/start', { turn: 1, step: 1 });
  add('system/message', { turn: 1, step: 1, message: { id: 'private-system-message', role: 'system', source: { kind: 'system-prompt' }, content: text('System instructions.') } }, append);
  const user = add('user/message', { id: 'private-user-message', role: 'user', source: { kind: 'user' }, content: text('Read the document.') }, append);
  add('request/header', { reason: 'initial', header: { config, tools } });
  const assistant = add('assistant/message', { turn: 1, step: 1, stream: [], usage: { inputTokens: 42 },
    message: { id: 'private-assistant-message', role: 'assistant', source: { kind: 'model', ...config, replayState: 'archived-replay' },
      content: [{ type: 'reasoning', text: 'Need the original document.', signature: 'archived-signature' },
        { type: 'tool-call', id: 'private-call-id', name: 'read', arguments: '{"signature":"business data"}' }] } }, append);
  // Message source records only the provider/model identity, not request parameters.
  delete events[assistant].data.message.source.maxTokens; delete events[assistant].data.message.source.reasoningEffort;
  add('tool/call', { turn: 1, step: 1, callId: 'private-call-id', name: 'read', arguments: '{"signature":"business data"}' });
  const resultMessage = { id: 'private-tool-message', role: 'tool', source: { kind: 'tool', callId: 'private-call-id' },
    toolCallId: 'private-call-id', content: text('Error: the document is incomplete.'), isError: true };
  const original = add('tool/result', { turn: 1, step: 1, message: resultMessage, error: 'archived diagnostic' }, append);
  add('assistant/attempt', { turn: 1, step: 1, stream: [{ type: 'reasoning-chunks', index: 0, time0: 100, dt: [0, 1], texts: ['Partial ', 'thought.'] },
    { type: 'tool-call-chunks', index: 1, time0: 101, dt: [0], id: 'partial-call-id', name: 'read', args: ['{"unfinished":'] },
    { type: 'finish', reason: 'error', replayState: 'archived-replay' }] });
  add('step/end', { turn: 1, step: 1 });
  add('compaction/prune', { shadowedSeqs: [original], shadowedRange: { start: original, end: original }, shadowedTokenCount: 100 });
  const replacement = add('tool/result', { turn: 1, step: 1, error: 'archived diagnostic', message: { ...resultMessage, content: text('Error: [pruned]') } },
    { surfaceOp: { op: 'replace', startSeq: original, endSeq: original }, sourceEventSeqs: [original] });
  const selected = [user, assistant, replacement], range = { start: user, end: replacement };
  const compaction = add('compaction/start', { compactionId: 'private-compaction-id', turn: 1 });
  const summary = add('compaction/summary', { compactionId: 'private-compaction-id', summary: text('The read failed.'),
    shadowedSeqs: selected, shadowedRange: range, rawOutput: text('compaction-diagnostic') });
  add('user/message', { id: 'private-checkpoint-message', role: 'user', source: { kind: 'compact-checkpoint', compactionId: 'private-compaction-id' }, content: text('The read failed.') },
    { surfaceOp: { op: 'replace', startSeq: user, endSeq: replacement }, sourceEventSeqs: [...selected, compaction, summary] });
  add('compaction/end', { compactionId: 'private-compaction-id', turn: 1 });
  add('turn/end', { turn: 1, reason: { kind: 'completed' } });
  const history = { header, events: structuredClone(events) }, sources = { history };
  for (const role of ['off', 'on']) {
    events.splice(history.events.length);
    add('turn/start', { turn: 2 }); add('step/start', { turn: 2, step: 1 });
    add('user/message', { id: 'private-question-message', role: 'user', source: { kind: 'user' }, content: text('What happened?') }, append);
    add('request/header', { reason: 'resume', header: { config, tools } });
    const input = restoreSession(header, events);
    const request = { kind: 'agent', ...config, tools, toolHistory: input.toolHistory(), messages: input.deriveMessages() };
    add('assistant/message', { turn: 2, step: 1, stream: [], message: { id: `private-answer-${role}`, role: 'assistant',
      source: { kind: 'model', provider: config.provider, model: config.model }, content: text('The read failed.') } }, append);
    add('step/end', { turn: 2, step: 1 }); add('turn/end', { turn: 2, reason: { kind: 'completed' } });
    sources[role] = { header, events: structuredClone(events) };
    sources[role].segments = [{ ...sources[role], result: { requests: [request] } }];
  }
  return { sources, documents: { question: 'What happened?' } };
}
const build = (input = fixture()) => buildNativeCase(definition, input.sources, input.documents, policy);
async function temporary(t) {
  const root = await mkdtemp(join(tmpdir(), 'recall-native-'));
  t.after(async () => { assert.ok(isAbsolute(root) && inside(tmpdir(), root) && root !== tmpdir()); await rm(root, { recursive: true, force: true }); });
  return root;
}
async function save(directory, bundle) {
  await mkdir(directory, { recursive: true });
  for (const [path, bytes] of bundle.files) await writeFile(join(directory, path), bytes);
}
async function rewrite(directory, path, value) {
  const bytes = path.endsWith('.jsonl') ? Buffer.from(value.map(e => JSON.stringify(e)).join('\n') + '\n') : jsonBytes(value);
  await writeFile(join(directory, path), bytes);
  const manifest = JSON.parse(await readFile(join(directory, 'export.json'))), row = manifest.files.find(f => f.path === path);
  Object.assign(row, { bytes: bytes.length, sha256: digest(bytes) });
  await writeFile(join(directory, 'export.json'), jsonBytes(manifest));
}

test('native projection restores partial content, tool errors, pruning and the exact summary', () => {
  const { bundles } = build();
  for (const [role, b] of Object.entries(bundles)) {
    validateNative(b.header, b.events);
    assert.deepEqual(partialContent(b.events.find(e => e.type === 'assistant/attempt')), [{ type: 'reasoning', text: 'Partial thought.' },
      { type: 'tool-call', id: 'partial-call-id', name: 'read', arguments: '{"unfinished":' }]);
    const messages = restoreSession(b.header, b.events).deriveMessages();
    assert.deepEqual(messages.map(m => m.content).slice(0, 2), [text('System instructions.'), text('The read failed.')]);
    const errors = b.events.filter(e => e.type === 'tool/result'); assert.equal(errors.length, 2);
    assert.ok(errors.every(e => e.data.message.isError));
    assert.equal(errors[1].surfaceOp.startSeq, errors[0].seq);
    assert.equal(b.events.find(e => e.type === 'tool/call').data.arguments, '{"signature":"business data"}');
    assert.equal(b.events.filter(e => e.type === 'request/header').length, 1, 'Identical resume header should be folded');
    if (role !== 'history') {
      const input = restoreSession(b.header, b.events, b.mapping.input_boundary.end_exclusive);
      assert.deepEqual(input.deriveMessages().map(m => m.content), [text('System instructions.'), text('The read failed.'), text('What happened?')]);
      assert.deepEqual(input.requestHeader(), { config, tools });
    }
    assert.ok(b.events.every(e => e.time === 0)); assert.equal(b.header.cwd, undefined);
    const raw = b.files.get('session.v4.jsonl').toString();
    for (const excluded of ['private-', 'archived-', 'compaction-diagnostic', 'shadowedTokenCount', 'inputTokens']) assert.ok(!raw.includes(excluded));
  }
  assert.deepEqual(build().bundles.history.files, bundles.history.files);
});

test('import reuses identical data, preserves different data and relocates only destination metadata', async t => {
  const root = await temporary(t), directory = join(root, 'export'), store = join(root, 'store'), cwd = join(root, 'workspace');
  const b = build().bundles.history; await save(directory, b);
  const args = { directory, root: store, cwd };
  assert.equal((await importNativeExport(args)).reused, false);
  const stored = await readStoredSession(store, b.sessionId); assert.deepEqual(stored.events, b.events);
  assert.equal(stored.header.cwd, cwd); assert.equal((await importNativeExport(args)).reused, true);
  await assert.rejects(importNativeExport({ ...args, cwd: join(root, 'another-workspace') }), /Existing session metadata differs/);
  const changed = structuredClone(b.events); changed.find(e => e.type === 'user/message').data.content = text('Changed source.');
  await rewrite(directory, 'session.v4.jsonl', [b.header, ...changed]);
  await assert.rejects(importNativeExport(args), /Existing session content differs/);
  assert.deepEqual(await readStoredSession(store, b.sessionId), stored);
  await save(directory, b);
  await importNativeExport({ ...args, root: join(root, 'second-store'), cwd: join(root, 'second-workspace') });
  for (const [path, bytes] of b.files) assert.deepEqual(await readFile(join(directory, path)), bytes);
  const storedPath = join(store, (await files(store)).find(p => p.endsWith('session.v4.jsonl')));
  const storedBytes = await readFile(storedPath);
  await writeFile(storedPath, Buffer.concat([storedBytes, Buffer.from('{"type":')]));
  await assert.rejects(importNativeExport(args), /Incomplete native JSONL/);
  assert.deepEqual(await readFile(storedPath), Buffer.concat([storedBytes, Buffer.from('{"type":')]));
});

test('invalid digests, structural mappings and native relationships are refused before writing', async t => {
  const root = await temporary(t), directory = join(root, 'export'), b = build().bundles.history;
  const args = { directory, root: join(root, 'store'), cwd: join(root, 'workspace') };
  await save(directory, b); await writeFile(join(directory, 'mapping.json'), '{}');
  await assert.rejects(importNativeExport(args), /Export length differs/);
  await save(directory, b); const mapping = structuredClone(b.mapping);
  mapping.records[0].seq = mapping.structural_records[0].seq;
  await rewrite(directory, 'mapping.json', mapping);
  await assert.rejects(importNativeExport(args), /Content mapping names a structural record/);
  await save(directory, b); const events = structuredClone(b.events);
  events.find(e => e.type === 'tool/call').data.callId = 'unadvertised-call';
  await rewrite(directory, 'session.v4.jsonl', [b.header, ...events]);
  await assert.rejects(importNativeExport(args), /no advertised tool lifecycle/);
  assert.deepEqual(await files(root), ['export/export.json', 'export/mapping.json', 'export/session.v4.jsonl']);
});

test('import rejects overlapping destinations and traversal in the file manifest', async t => {
  const root = await temporary(t), directory = join(root, 'export'), b = build().bundles.history;
  await save(directory, b);
  await assert.rejects(importNativeExport({ directory, root: join(directory, 'store'), cwd: join(root, 'workspace') }), /must be separate/);
  await assert.rejects(importNativeExport({ directory, root: join(root, 'store'), cwd: directory }), /outside the export/);
  const manifest = JSON.parse(b.files.get('export.json')); manifest.files[0].path = '../elsewhere';
  await writeFile(join(directory, 'export.json'), jsonBytes(manifest));
  await assert.rejects(readNativeExport(directory));
});

test('source kinds and dangling summary references cannot be silently discarded', () => {
  const unknown = fixture(); unknown.sources.history.events[0].type = 'future/control';
  assert.throws(() => build(unknown), /Unknown source event/);
  const dangling = fixture();
  for (const role of ['history', 'off', 'on']) dangling.sources[role].events.find(e => e.data.source?.kind === 'compact-checkpoint').data.source.compactionId = 'missing-summary';
  assert.throws(() => build(dangling), /Missing effective summary/);
});

test('effective messages follow DSH empty-message rules while retaining empty user messages', () => {
  const b = build().bundles.off, events = structuredClone(b.events);
  events.find(e => e.type === 'system/message').data.message.content = [];
  const question = events.findLast(e => e.type === 'user/message'); question.data.content = [];
  validateNative(b.header, events);
  const actual = restoreSession(b.header, events).deriveMessages();
  const visible = visibleNativeEvents({ ...b, events });
  assert.deepEqual(visible.map(e => nativeMessage(e).id), actual.map(m => m.id));
  assert.ok(actual.some(m => m.id === question.data.id && m.content.length === 0));
  assert.ok(!actual.some(m => m.role === 'system'));
});
