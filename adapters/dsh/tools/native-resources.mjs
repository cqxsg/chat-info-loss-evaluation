import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { digest, jsonBytes, keys, localPath, readJson } from '../../../tools/common.mjs';
import { validate } from '../../../tools/schema.mjs';

const resourceRoot = async (root, sessionId) => {
  assert.match(sessionId, /^[a-z][a-z0-9-]+$/);
  return localPath(root, `.recall-attachments/${sessionId}`);
};
const sameOrAbsent = async (path, bytes) => {
  try { assert.deepEqual(await readFile(path), bytes, 'Existing native resource differs'); return true; }
  catch (e) { if (e.code === 'ENOENT') return false; throw e; }
};

export async function planResourceImport(root, bundle) {
  if (!bundle.mapping.attachments.length) return async () => {};
  const directory = await resourceRoot(root, bundle.header.id);
  const index = { format_version: 1, session_id: bundle.header.id, attachments: bundle.mapping.attachments };
  const entries = [...bundle.resourceBytes, ['resources.json', jsonBytes(index)]];
  const pending = [];
  // Check every existing resource before making any destination writes.
  for (const [name, bytes] of entries) {
    const path = await localPath(directory, name);
    if (!await sameOrAbsent(path, bytes)) pending.push({ name, bytes });
  }
  return async () => {
    for (const { name, bytes } of pending) {
      const path = await localPath(directory, name); await mkdir(dirname(path), { recursive: true });
      try { await writeFile(path, bytes, { flag: 'wx' }); }
      catch (e) { if (e.code !== 'EEXIST') throw e; await sameOrAbsent(path, bytes); }
    }
  };
}

export async function resolveStoredAttachment(root, sessionId, ref) {
  const directory = await resourceRoot(root, sessionId);
  const index = await readJson(await localPath(directory, 'resources.json'));
  keys(index, ['format_version', 'session_id', 'attachments'], ['format_version', 'session_id', 'attachments']);
  assert.equal(index.format_version, 1); assert.equal(index.session_id, sessionId);
  const matches = index.attachments.filter(a => `${a.attachment_id}.bin` === ref.name);
  assert.equal(matches.length, 1, 'Unknown stored attachment');
  const a = validate(matches[0], 'attachment');
  assert.match(a.attachment_id, /^[a-z][a-z0-9-]+$/); assert.equal(a.path, `attachments/${a.attachment_id}.bin`);
  assert.deepEqual(ref, { attachmentId: `sha256:${a.sha256}`, name: `${a.attachment_id}.bin`, bytes: a.bytes }, 'Stored attachment reference differs');
  const path = await localPath(directory, a.path), data = await readFile(path);
  assert.equal(data.length, a.bytes); assert.equal(digest(data), a.sha256, 'Stored attachment digest differs');
  return { ref, data, mediaType: a.media_type, path };
}
