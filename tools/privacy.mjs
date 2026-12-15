import assert from 'node:assert/strict';
import { digest, keys } from './common.mjs';

export class Privacy {
  constructor(policy, namespace) {
    keys(policy, ['version', 'replacements', 'forbidden', 'opaquePatterns', 'runtimeOnlyKeys', 'credentialExamples'], ['version', 'replacements', 'forbidden', 'opaquePatterns', 'runtimeOnlyKeys']);
    assert.equal(policy.version, 1);
    this.policy = policy; this.namespace = namespace;
    this.mapping = new Map();
    for (const replacement of policy.replacements) this.add(replacement.from, replacement.to);
    this.changes = []; this.omissions = []; this.tokens = 0;
  }
  add(from, to) {
    assert.ok(typeof from === 'string' && from.length >= 6 && typeof to === 'string');
    if (this.mapping.has(from)) assert.equal(this.mapping.get(from), to, 'Conflicting private identifier mapping');
    else this.mapping.set(from, to);
    this.matcher = undefined;
  }
  discover(value) {
    if (typeof value === 'string') {
      for (const pattern of this.policy.opaquePatterns) for (const match of value.matchAll(new RegExp(pattern, 'g'))) {
        if (!this.mapping.has(match[0])) this.add(match[0], `${this.namespace}:opaque${String(++this.tokens).padStart(5, '0')}`);
      }
    } else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) {
      this.discover(key); this.discover(child);
    }
  }
  text(text, path) {
    if (!this.matcher) {
      this.variants = new Map(this.mapping);
      for (const [from, to] of this.mapping) this.variants.set(JSON.stringify(from).slice(1, -1), JSON.stringify(to).slice(1, -1));
      const literals = [...this.variants.keys()].sort((a, b) => b.length - a.length || a.localeCompare(b));
      this.matcher = new RegExp(literals.length ? literals.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') : '(?!)', 'g');
    }
    const result = text.replace(this.matcher, from => this.variants.get(from));
    if (result !== text) this.changes.push({ path, originalSha256: digest(text), publicSha256: digest(result) });
    return result;
  }
  clean(value, path = '') {
    if (typeof value === 'string') return this.text(value, path);
    if (Array.isArray(value)) return value.map((v, i) => this.clean(v, `${path}/${i}`));
    if (!value || typeof value !== 'object') return value;
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      const runtimeState = key === 'replayState' && (value.kind === 'model' || value.type === 'finish')
        || key === 'signature' && value.type === 'reasoning';
      if (runtimeState && this.policy.runtimeOnlyKeys.includes(key)) { this.omissions.push({ path: `${path}/${key}`, reason: 'provider_runtime_state' }); continue; }
      const nextKey = this.text(key, `${path}/<key>`);
      assert.ok(!Object.hasOwn(out, nextKey), 'Privacy mapping caused a key collision');
      Object.defineProperty(out, nextKey, { value: this.clean(child, `${path}/${key}`), enumerable: true });
    }
    return out;
  }
  assertPublic(text, label = 'output') {
    for (const pattern of this.policy.forbidden) assert.ok(!new RegExp(pattern, 'i').test(text), `${label}: forbidden private information (${pattern})`);
    this.text('', ''); this.matcher.lastIndex = 0;
    assert.ok(!this.matcher.test(text), `${label}: unmapped private identifier`); this.matcher.lastIndex = 0;
    const examples = this.policy.credentialExamples ?? [];
    for (const match of text.matchAll(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{20,}\b|\bBearer\s+[A-Za-z0-9_./+-]{24,}/g))
      assert.ok(examples.some(e => e.sha256 === digest(match[0]) && e.reason), `${label}: possible credential`);
  }
  audit() { return { mappings: [...this.mapping].map(([from, to]) => ({ from, to })), changes: this.changes, omissions: this.omissions }; }
}
