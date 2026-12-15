import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { digest, inside, jsonBytes, keys, localPath, plainPath } from './common.mjs';

export function inputSelection(value = { kind: 'history' }) {
  keys(value, ['kind', 'condition', 'include_history'], ['kind'], 'input');
  assert.ok(['history', 'context', 'recorded'].includes(value.kind), 'Unknown input kind');
  if (value.kind !== 'recorded') {
    assert.deepEqual(Object.keys(value), ['kind'], `${value.kind} input only takes kind`);
    return { kind: value.kind };
  }
  assert.ok(['off', 'on'].includes(value.condition), 'Recorded input requires off or on');
  assert.ok(value.include_history === undefined || typeof value.include_history === 'boolean');
  return { kind: 'recorded', condition: value.condition, include_history: value.include_history ?? false };
}

// This prepares data, not a sandbox. The executor chooses how to use the supplied history.
export async function prepareInput(root, destination, probeId, selection) {
  const { loadHistory, modelInput, readContext, readRecordedInput } = await import('./load.mjs');
  root = resolve(root); const target = resolve(destination), selected = inputSelection(selection);
  assert.ok(!inside(root, target) && !inside(target, root), 'Input must be separate from dataset');
  await plainPath(target);
  const sample = await loadHistory(root, probeId);
  const { catalog, probe, metadata, history } = sample;
  const withHistory = selected.kind === 'history' || selected.include_history;
  // Validate provenance on the host. Only the ordered, visible messages leave it.
  const messages = selected.kind === 'context'
    ? (await readContext(root, catalog, probe, history, metadata.attachments)).messages.map(({ source, ...message }) => message)
    : undefined;
  const recorded = selected.kind === 'recorded' ? await readRecordedInput(root, sample, selected.condition) : undefined;
  const visible = [...(withHistory ? history : []), ...(messages ?? recorded?.messages ?? [])];
  const attachmentIds = new Set(visible.flatMap(e => (e.content ?? []).filter(b => b.type === 'attachment').map(b => b.attachment_id)));
  const attachments = metadata.attachments.filter(a => attachmentIds.has(a.attachment_id));
  assert.equal(attachments.length, attachmentIds.size, 'Unresolved input attachment');
  // Verify all selected content before creating the output directory.
  const pending = [];
  for (const a of attachments) {
    const row = catalog.files.find(f => f.path === a.path);
    assert.ok(row && row.bytes === a.bytes && row.sha256 === a.sha256, 'Unlisted attachment');
    const bytes = await readFile(await localPath(root, a.path));
    assert.equal(bytes.length, a.bytes); assert.equal(digest(bytes), a.sha256, 'Attachment digest mismatch');
    pending.push({ path: `attachments/${a.sha256}.bin`, bytes });
  }
  const info = { format_version: 1, probe_id: probeId, history_id: probe.history_id, question: probe.question,
    history_end_exclusive: probe.history_end_exclusive, selection: selected,
    attachments: attachments.map(a => ({ ...a, path: `attachments/${a.sha256}.bin` })) };
  pending.push({ path: 'probe.json', bytes: jsonBytes(info) });
  if (withHistory) pending.push({ path: 'history.jsonl', bytes: Buffer.from(history.map(e => JSON.stringify(e)).join('\n') + (history.length ? '\n' : '')) });
  if (messages) pending.push({ path: 'context.json', bytes: jsonBytes({ messages }) });
  if (recorded) pending.push({ path: 'recorded-input.json', bytes: jsonBytes(modelInput(recorded)) });
  await mkdir(target); // Never replace an existing input or run.
  const files = [];
  for (const { path, bytes } of pending) {
    if (files.some(f => f.path === path)) continue;
    if (path.startsWith('attachments/')) await mkdir(join(target, 'attachments'), { recursive: true });
    await writeFile(await localPath(target, path), bytes, { flag: 'wx' });
    files.push({ path, bytes: bytes.length, sha256: digest(bytes) });
  }
  return { ...info, dataset_version: catalog.dataset_version, files };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    context: { type: 'boolean' }, recorded: { type: 'string' }, 'include-history': { type: 'boolean' }
  } });
  assert.equal(positionals.length, 3, 'Usage: node tools/prepare-input.mjs DATASET PROBE NEW_DIRECTORY [--context | --recorded off|on [--include-history]]');
  const recorded = values.recorded !== undefined;
  assert.ok(!values.context || !recorded, 'Choose either --context or --recorded');
  assert.ok(recorded || !values['include-history'], '--include-history requires --recorded');
  const [root, probe, destination] = positionals;
  const selection = recorded ? { kind: 'recorded', condition: values.recorded, include_history: !!values['include-history'] }
    : { kind: values.context ? 'context' : 'history' };
  console.log(JSON.stringify(await prepareInput(root, destination, probe, selection)));
}
