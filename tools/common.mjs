import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';

export const jsonBytes = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
export async function fileDigest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
export function inside(root, path) {
  const r = relative(resolve(root), resolve(path));
  return r === '' || (!isAbsolute(r) && r !== '..' && !r.startsWith(`..${sep}`));
}
export async function plainPath(path) {
  const parent = dirname(path);
  if (parent !== path) await plainPath(parent);
  try { assert.ok(!(await lstat(path)).isSymbolicLink(), `Linked path refused: ${path}`); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
export async function localPath(root, path) {
  assert.equal(typeof path, 'string');
  assert.ok(path && !path.includes('\\') && !path.includes(':') && !path.includes('\0') && !isAbsolute(path));
  assert.ok(path.split('/').every(x => x && x !== '.' && x !== '..'), `Invalid relative path: ${path}`);
  assert.ok(path.split('/').every(x => !/[. ]$/.test(x) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x)), 'Ambiguous platform path');
  const full = resolve(root, path);
  assert.ok(inside(root, full));
  await plainPath(full);
  return full;
}
export async function files(root, prefix = '') {
  await plainPath(root);
  const out = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    assert.ok(!entry.isSymbolicLink(), 'Linked directory entry refused');
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!['.git', 'node_modules', '__pycache__'].includes(entry.name)) out.push(...await files(root, path));
    } else { assert.ok(entry.isFile()); out.push(path); }
  }
  return out.sort();
}
export async function* readJsonl(path) {
  const stream = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    let index = 0;
    for await (const line of lines) {
      assert.ok(line.trim(), `Empty JSONL line ${index + 1}`);
      yield JSON.parse(line); index++;
    }
  } finally { lines.close(); stream.destroy(); }
}
export function keys(value, allowed, required = [], where = 'object') {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${where}: expected object`);
  for (const key of Object.keys(value)) assert.ok(allowed.includes(key), `${where}: unknown field ${key}`);
  for (const key of required) assert.ok(Object.hasOwn(value, key), `${where}: missing ${key}`);
}
export const eventId = (stream, index) => `${stream}:e${String(index).padStart(6, '0')}`;
