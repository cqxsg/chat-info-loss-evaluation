// Source decoder only. No DSH/plugin installation is required to read these files.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { zstdDecompressSync } from 'node:zlib';
import { keys } from '../../../tools/common.mjs';

export const fields = {
  'permission/preset': ['preset'], 'sandbox/mode': ['mode'], 'approval/policy': ['policy'],
  'agent/inbox/spliced': ['target', 'start', 'inserted', 'removedCount'],
  'turn/start': ['turn'], 'turn/end': ['turn', 'reason'], 'step/start': ['turn', 'step'], 'step/end': ['turn', 'step'],
  'system/message': ['turn', 'step', 'message'], 'developer/message': ['turn', 'step', 'message', 'headerSeq'],
  'user/message': ['source', 'content', 'role', 'id'],
  'assistant/message': ['turn', 'step', 'message', 'usage', 'stream'], 'assistant/attempt': ['turn', 'step', 'stream'],
  'tool/call': ['turn', 'step', 'callId', 'name', 'arguments'], 'tool/result': ['turn', 'step', 'message', 'meta', 'error'],
  'compaction/start': ['compactionId', 'turn'], 'compaction/end': ['compactionId', 'turn', 'error'],
  'compaction/summary': ['compactionId', 'summary', 'rawOutput', 'llmStreamCall', 'shadowedRange', 'shadowedSeqs', 'shadowedTokenCount', 'provider', 'model', 'maxTokens', 'usage'],
  'compaction/prune': ['shadowedRange', 'shadowedSeqs', 'shadowedTokenCount'],
  'request/header': ['header', 'reason', 'startsSeries'], 'request/context': ['contextWindow', 'model', 'provider', 'systemPromptUpdate'],
  'session-log-deepseek/delivery-accepted': ['sessionFormatVersion', 'sessionId', 'throughSeq'],
  'session/end-seed': [], 'session/title': ['messageSeqs', 'source', 'title'], 'workspace/changes': ['turn'],
  'llm/retry': ['delayMs', 'failure', 'maxRetries', 'mode', 'policyKey', 'provider', 'retry', 'retryId', 'step', 'turn'],
  'llm/retry-started': ['retry', 'retryId', 'step', 'turn']
};
const streamFields = {
  chunk: ['type', 'time', 'chunk'], 'block-start': ['type', 'index', 'blockType'], 'block-end': ['type', 'index', 'block'],
  'text-chunks': ['type', 'time0', 'index', 'dt', 'texts'], 'reasoning-chunks': ['type', 'time0', 'index', 'dt', 'texts'],
  'tool-call-chunks': ['type', 'time0', 'index', 'dt', 'args', 'id', 'name'], usage: ['type', 'usage'], finish: ['type', 'reason', 'replayState']
};
export function checkBlock(b, partial = false) {
  const permitted = { text: ['type', 'text'], reasoning: ['type', 'text', 'signature'], 'tool-call': ['type', 'id', 'name', 'arguments'],
    'tool-addition': ['type', 'toolName'], 'tool-removal': ['type', 'toolName'], attachment: ['type', 'id', 'mediaType', 'alt'] };
  assert.ok(permitted[b.type], `Unsupported source content block: ${b.type}`);
  keys(b, permitted[b.type], ['type'], 'source block');
  if (!partial && ['text', 'reasoning'].includes(b.type)) assert.equal(typeof b.text, 'string', 'A content block must carry its text');
}
export function checkMessage(m) {
  keys(m, ['source', 'content', 'role', 'id', 'isError', 'toolCallId'], ['content'], 'source message');
  if (m.role) assert.ok(['user', 'assistant', 'tool', 'system', 'developer'].includes(m.role));
  assert.ok(Array.isArray(m.content)); m.content.forEach(b => checkBlock(b));
  if (m.source) keys(m.source, ['kind', 'provider', 'model', 'replayState', 'callId', 'compactionId', 'headerSeq', 'form', 'sections'], ['kind'], 'message source');
}
export function checkEvents(events) {
  assert.ok(Array.isArray(events));
  for (const [index, e] of events.entries()) {
    keys(e, ['type', 'seq', 'time', 'data', 'surfaceOp', 'sourceEventSeqs'], ['type', 'seq', 'time', 'data'], 'source event');
    assert.equal(e.seq, index, 'Source sequence gap'); assert.ok(Number.isSafeInteger(e.time));
    assert.ok(fields[e.type], `Unsupported source event: ${e.type}`);
    keys(e.data, fields[e.type], [], e.type);
    if (e.type === 'compaction/end' && Object.hasOwn(e.data, 'error')) assert.equal(typeof e.data.error, 'string', 'Compaction error must retain its recorded text');
    const required = { 'user/message': ['content', 'id', 'role'], 'assistant/message': ['message'], 'tool/call': ['callId', 'name', 'arguments'],
      'tool/result': ['message'], 'system/message': ['message'], 'developer/message': ['message'],
      'compaction/summary': ['summary', 'shadowedSeqs', 'shadowedRange'], 'compaction/prune': ['shadowedSeqs', 'shadowedRange'] };
    for (const key of required[e.type] ?? []) assert.ok(Object.hasOwn(e.data, key), `${e.type}: missing ${key}`);
    if (e.type === 'user/message') checkMessage(e.data);
    if (e.data.message) checkMessage(e.data.message);
    if (e.data.summary) e.data.summary.forEach(b => checkBlock(b));
    if (e.data.rawOutput) e.data.rawOutput.forEach(b => checkBlock(b));
    if (e.data.inserted) e.data.inserted.forEach(checkMessage);
    if (e.data.shadowedRange) keys(e.data.shadowedRange, ['start', 'end'], ['start', 'end'], 'context range');
    if (e.data.stream) for (const item of e.data.stream) {
      assert.ok(streamFields[item.type], `Unsupported stream record: ${item.type}`);
      keys(item, streamFields[item.type], ['type'], 'stream record');
      if (item.block) checkBlock(item.block, true);
      // Chunks are defined provider transport JSON, not final message blocks.
      // Keep their payload; unknown stream envelope types are still rejected.
    }
  }
  return events;
}
export async function decodeNative(path) {
  const compressed = await readFile(path); const chunks = [];
  for (let offset = 0; offset < compressed.length;) {
    const result = zstdDecompressSync(compressed.subarray(offset), { info: true, maxOutputLength: 64 * 1024 * 1024 });
    const consumed = result.engine.bytesWritten;
    assert.ok(consumed > 0 && consumed <= compressed.length - offset);
    offset += consumed; chunks.push(result.buffer);
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  assert.ok(text.endsWith('\n'), 'Incomplete native JSONL');
  const [header, ...events] = text.trimEnd().split('\n').map(JSON.parse);
  keys(header, ['type', 'version', 'id', 'createdAt', 'cwd', 'isSeeded', 'delegationDepth', 'inheritedEventCount'], ['type', 'version', 'id'], 'native header');
  assert.equal(header.type, 'session'); assert.equal(header.version, 4, 'Unsupported native format');
  return { header, events: checkEvents(events) };
}
