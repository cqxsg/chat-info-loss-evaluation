import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';
import { Privacy } from '../tools/privacy.mjs';
import { inside } from '../tools/common.mjs';
import { validate } from '../tools/schema.mjs';
import { render } from '../tools/render.mjs';
import { checkEvents, decodeNative } from '../adapters/dsh/tools/v4-source.mjs';
import { projectEvents, planProjection } from '../adapters/dsh/tools/projection.mjs';

const policy = { version: 1, replacements: [{ from: 'private-fixture-root', to: 'public-workspace' }], forbidden: ['private-fixture-root'], opaquePatterns: [], runtimeOnlyKeys: ['replayState', 'signature'] };
const definition = { historyId: 'fixture-history', probeId: 'fixture-question', runIds: { off: 'fixture-off', on: 'fixture-on' } };
const event = (seq, type, data) => ({ seq, type, time: 1000 + seq, data });
const fixture = () => [
  event(0, 'user/message', { role: 'user', id: 'original-message-0', source: { kind: 'user' }, content: [{ type: 'text', text: 'private-fixture-root: 请读取两个文件。' }] }),
  event(1, 'tool/call', { callId: 'original-call-a', name: 'read', arguments: '{"file":"a"}' }),
  event(2, 'tool/call', { callId: 'original-call-b', name: 'read', arguments: '{"file":"b"}' }),
  event(3, 'tool/result', { message: { role: 'tool', toolCallId: 'original-call-b', content: [{ type: 'text', text: 'Error: unknown tool "read"' }], isError: true }, error: { code: 'UNKNOWN_TOOL' } }),
  event(4, 'tool/result', { message: { role: 'tool', toolCallId: 'original-call-a', content: [{ type: 'text', text: '{"truncated":' }] } }),
  event(5, 'compaction/summary', { compactionId: 'original-summary-id', summary: [{ type: 'text', text: 'Recorded summary' }], shadowedSeqs: [0, 3], shadowedRange: { start: 0, end: 3 }, llmStreamCall: false }),
];
function convert(events, resolveAttachment) {
  checkEvents(events);
  const source = { header: { id: 'original-session-id' }, events };
  const privacy = new Privacy(policy, 'fixture-history');
  const ids = planProjection(definition, { history: source }, privacy);
  return { events: projectEvents(source, 'history', definition, ids, privacy, resolveAttachment), privacy };
}
test('interleaved tool results retain associations, plain errors and invalid JSON text', () => {
  const { events } = convert(fixture());
  assert.equal(events[3].tool.call_id, events[2].tool.call_id);
  assert.equal(events[4].tool.call_id, events[1].tool.call_id);
  assert.equal(events[3].tool.is_error, true);
  assert.equal(events[3].content[0].text, 'Error: unknown tool "read"');
  assert.equal(events[4].content[0].text, '{"truncated":');
  assert.deepEqual(events[5].context.affected_event_ids, [events[0].event_id, events[3].event_id]);
  assert.ok(!('details' in events[5]));
});
test('unknown event, event field, message field and block type reject without dropping content', () => {
  for (const mutate of [e => e[0].type = 'unknown/event', e => e[0].data.future = true,
    e => e[0].data.content[0].unrecognized = true, e => e[0].data.content[0].type = 'unknown-media']) {
    const events = fixture(); mutate(events); assert.throws(() => convert(events));
  }
});
test('failed compaction stays in the source without manufacturing a public summary', () => {
  const events = [...fixture(), event(6, 'compaction/end', { compactionId: 'original-summary-id', turn: 1, error: 'summarization produced no text summary content' })];
  const out = convert(events).events;
  assert.equal(out.length, 6); assert.equal(events[6].data.error, 'summarization produced no text summary content');
  events[6].data.error = { message: 'unknown error envelope' }; assert.throws(() => convert(events), /Compaction error/);
});
test('explicit attachments retain references; unsupported/unresolved attachments fail', () => {
  const events = fixture(); events[0].data.content.push({ type: 'attachment', id: 'figure-1', mediaType: 'image/png', alt: 'fixture' });
  assert.throws(() => convert(events), /resolver/);
  const out = convert(events, b => ({ type: 'attachment', attachment_id: b.id, media_type: b.mediaType, alt: b.alt })).events;
  assert.equal(out[0].content[1].attachment_id, 'figure-1');
  validate(out[0], 'event');
});
test('deterministic privacy mappings cover escaped strings and record runtime omissions', () => {
  const a = new Privacy(policy, 'fixture');
  a.add('C:\\Private\\file', '/workspace/file');
  const source = { text: 'private-fixture-root C:\\Private\\file', nested: JSON.stringify({ path: 'C:\\Private\\file' }),
    source: { kind: 'model', replayState: { private: true } }, business: { signature: 'keep', replayState: 'keep' } };
  const output = a.clean(source);
  assert.equal(output.text, 'public-workspace /workspace/file');
  assert.equal(JSON.parse(output.nested).path, '/workspace/file');
  assert.ok(!('replayState' in output.source)); assert.equal(a.omissions.length, 1);
  assert.deepEqual(output.business, source.business);
  a.assertPublic(JSON.stringify(output));
  assert.throws(() => a.assertPublic('private-fixture-root'), /private/);
  assert.deepEqual(a.clean(source), output);
});
test('native decoder consumes all frames and handles UTF-8 split between frames', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'recall-format-'));
  try {
    const header = { type: 'session', version: 4, id: 'fixture-session' };
    const bytes = Buffer.from([header, ...fixture()].map(x => JSON.stringify(x)).join('\n') + '\n');
    const split = bytes.indexOf(Buffer.from('请')) + 1;
    const path = join(dir, 'session.zstd');
    await writeFile(path, Buffer.concat([zstdCompressSync(bytes.subarray(0, split)), zstdCompressSync(bytes.subarray(split))]));
    assert.deepEqual((await decodeNative(path)).events, fixture());
    const original = await readFile(path); await writeFile(path, original.subarray(0, original.length - 2));
    await assert.rejects(decodeNative(path));
  } finally { assert.ok(inside(tmpdir(), dir)); await rm(dir, { recursive: true }); }
});
test('renderer includes content, tool arguments and stable anchors without broken code fences', () => {
  const events = convert(fixture()).events; events[0].content[0].text += '\n```\n</details>';
  const markdown = render(events, 'Fixture');
  assert.ok(markdown.includes('````'));
  assert.ok(markdown.indexOf(events[1].event_id) < markdown.indexOf(events[2].event_id));
  assert.ok(markdown.includes('Recorded summary') && markdown.includes('Error: unknown tool'));
  assert.ok(markdown.includes('{"file":"a"}'));
  assert.ok(!markdown.includes('Event details'));
});
