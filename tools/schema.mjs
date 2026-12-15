// Validator for the deliberately small JSON Schema vocabulary in format.schema.json.
// It rejects schema keywords it does not implement instead of silently ignoring them.
import assert from 'node:assert/strict';
import { readJson } from './common.mjs';
export const schema = await readJson(new URL('../schemas/format.schema.json', import.meta.url));
const vocabulary = new Set(['$ref', '$schema', '$id', '$defs', 'title', 'description', 'type', 'enum', 'const',
  'properties', 'required', 'additionalProperties', 'items', 'minItems', 'minLength', 'pattern', 'minimum', 'anyOf']);
export function validate(value, name) {
  function check(v, s, path) {
    for (const k of Object.keys(s)) assert.ok(vocabulary.has(k), `Unsupported schema keyword ${k}`);
    if (s.$ref) { assert.ok(s.$ref.startsWith('#/$defs/')); return check(v, schema.$defs[s.$ref.slice(8)], path); }
    const type = v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
    const acceptsType = s => !s.type || (Array.isArray(s.type) ? s.type : [s.type]).some(t => t === type || t === 'integer' && Number.isSafeInteger(v));
    if (s.anyOf) {
      const errors = [];
      for (const option of s.anyOf.filter(acceptsType)) { try { check(v, option, path); return; } catch (e) { errors.push(e); } }
      throw new Error(`${path}: no matching variant (${errors[0]?.message})`);
    }
    if (s.const !== undefined) assert.deepEqual(v, s.const, path);
    if (s.enum) assert.ok(s.enum.includes(v), `${path}: unexpected value`);
    assert.ok(acceptsType(s), `${path}: expected ${s.type}`);
    if (typeof v === 'number') { assert.ok(Number.isFinite(v)); if (s.minimum !== undefined) assert.ok(v >= s.minimum, path); }
    if (typeof v === 'string') {
      if (s.minLength !== undefined) assert.ok(v.length >= s.minLength, path);
      if (s.pattern) assert.ok(new RegExp(s.pattern).test(v), `${path}: invalid string`);
    }
    if (Array.isArray(v)) {
      if (s.minItems !== undefined) assert.ok(v.length >= s.minItems, path);
      if (s.items) v.forEach((x, i) => check(x, s.items, `${path}/${i}`));
    } else if (v && typeof v === 'object') {
      for (const k of s.required ?? []) assert.ok(Object.hasOwn(v, k), `${path}: missing ${k}`);
      for (const [k, x] of Object.entries(v)) {
        if (s.properties?.[k]) check(x, s.properties[k], `${path}/${k}`);
        else if (s.additionalProperties === false) assert.fail(`${path}: unknown ${k}`);
        else if (s.additionalProperties && typeof s.additionalProperties === 'object') check(x, s.additionalProperties, `${path}/${k}`);
      }
    }
  }
  assert.ok(schema.$defs[name], `Unknown schema ${name}`);
  check(value, schema.$defs[name], name);
  return value;
}
