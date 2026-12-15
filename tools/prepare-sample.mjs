import assert from 'node:assert/strict';
import { digest, jsonBytes } from './common.mjs';
import { render } from './render.mjs';
import { validate } from './schema.mjs';

export function publicWriter(privacy, emit) {
  return async (path, value, schemaName) => {
    if (schemaName) validate(value, schemaName);
    const binary = Buffer.isBuffer(value);
    const bytes = binary ? value : typeof value === 'string' ? Buffer.from(value) : jsonBytes(value);
    privacy.assertPublic(bytes.toString(binary ? 'latin1' : 'utf8'), path);
    await emit(path, bytes);
  };
}

export function attachmentMetadata(historyId, sources) {
  return sources.map(a => ({ attachment_id: a.attachmentId, media_type: a.mediaType,
    path: `data/histories/${historyId}/attachments/${a.attachmentId}.bin`, bytes: a.bytes.length, sha256: digest(a.bytes) }));
}

// Both saved snapshots and archived experiments produce the same sample.
export async function writeSample({ history, construction, attachments, attachmentSources, probe, context, reference }, write) {
  const historyId = probe.history_id, probeId = probe.probe_id;
  const historyRoot = `data/histories/${historyId}`, probeRoot = `data/probes/${probeId}`;
  const metadata = { format_version: 1, history_id: historyId, event_count: history.length,
    events: `${historyRoot}/events.jsonl`, transcript: `views/${historyId}/transcript.md`, construction, attachments };
  for (const [i, a] of attachmentSources.entries()) await write(attachments[i].path, a.bytes);
  await write(metadata.events, history.map(e => JSON.stringify(e) + '\n').join(''));
  await write(metadata.transcript, render(history, historyId, attachments, metadata.transcript));
  const historyPath = `${historyRoot}/history.json`;
  await write(historyPath, metadata, 'history');
  assert.equal(context.probe_id, probeId); assert.equal(reference.probe_id, probeId);
  const probePath = `${probeRoot}/probe.json`, contextPath = `${probeRoot}/context.json`;
  await write(contextPath, context, 'context');
  await write(probePath, { ...probe, context: contextPath }, 'probe');
  const referencePath = `data/references/${probeId}/reference.json`;
  await write(referencePath, reference, 'reference');
  return { history: historyPath, probe: probePath, reference: referencePath, runs: [] };
}
