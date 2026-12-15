import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { channel } from 'node:diagnostics_channel';
import { runEvaluation } from '../../../tools/run.mjs';
import { CheckStop, createChecks } from '../../../tools/hooks.mjs';
import { inside, readJson, readJsonl } from '../../../tools/common.mjs';
import { prepareInput } from '../../../tools/prepare-input.mjs';
import { prepare } from '../execution/input.mjs';
import { readNativeExport, restoreSession, validateNative } from '../tools/native-runtime.mjs';
const adapter = fileURLToPath(new URL('../', import.meta.url)), dataset = resolve(adapter, '../..');
const fixtureSetup = join(adapter, 'test/fixtures/execution-setup.mjs'), fixtureCheck = join(adapter, 'test/fixtures/execution-check.mjs');
const retained = { id: 'retained', stage: 'before_request', module: join(adapter, 'execution/check-retained-input.mjs'), on_failure: 'stop' };
const lines = async path => Array.fromAsync(readJsonl(path));
async function scratch(t) {
  const root = await mkdtemp(join(tmpdir(), 'recall-dsh-execution-')); let index = 0;
  t.after(async () => { assert.ok(inside(tmpdir(), root)); await rm(root, { recursive: true, force: true }); });
  return { root, async run(patch = {}, parameters = {}, options = {}) {
    const configPath = join(root, `config-${++index}.json`), output = join(root, `run-${index}`);
    await writeFile(configPath, JSON.stringify({ format_version: 1, probe_id: 'swe-checkpoint-001-direct-v2', condition: 'user-selected',
      input: { kind: 'recorded', condition: 'off' }, executor: { module: join(adapter, 'execution/driver.mjs'),
        parameters: { setup: fixtureSetup, ...parameters }, timeout_ms: 20000 }, ...patch }));
    const run = await runEvaluation({ dataset, configPath, output, ...options });
    return { run, output, checks: await lines(join(output, 'checks.jsonl')), requests: await lines(join(output, 'output/requests.jsonl')) };
  } };
}
test('DSH refuses context before reading a native session or starting a provider', async t => {
  const { root } = await scratch(t), configPath = join(root, 'context.json'), output = join(root, 'run');
  await writeFile(configPath, JSON.stringify({ format_version: 1, probe_id: 'swe-scope-001-direct-v2',
    condition: 'baseline', input: { kind: 'context' },
    executor: { module: join(adapter, 'execution/driver.mjs'), parameters: { setup: fixtureSetup } } }));
  const run = await runEvaluation({ dataset, configPath, output });
  assert.equal(run.status, 'failed'); assert.equal(run.execution, null);
  assert.match(run.error, /DSH cannot restore context input/);
  for (const path of ['input/dsh-input.json', 'input/history.jsonl', 'output/requests.jsonl', 'output/provider.jsonl']) {
    await assert.rejects(readFile(join(output, path)), { code: 'ENOENT' });
  }
  const input_dir = join(output, 'input');
  await assert.rejects(prepare({ input_dir, dataset: join(root, 'no-sessions') }), /cannot restore context/);
});

test('DSH history restores the selected parent and rejects a shorter question prefix', async t => {
  const f = await scratch(t), probe_id = 'swe-scope-001-direct-v2';
  const r = await f.run({ probe_id, input: { kind: 'history' } });
  assert.equal(r.run.status, 'completed', r.run.error); assert.equal(r.requests.length, 1);
  assert.ok(!r.requests[0].system && !r.requests[0].messages.some(m => m.role === 'system'));
  const input_dir = join(r.output, 'input'), seed = await readJson(join(input_dir, 'dsh-input.json'));
  assert.equal(seed.source_session_id, 'swe-scope-001'); assert.equal(seed.history_access, true);
  const source = await readNativeExport(join(adapter, 'sessions', seed.source_session_id));
  assert.deepEqual(seed.events.slice(0, seed.inherited_event_count), source.events.slice(0, source.mapping.history_end_exclusive));
  const probe = await readJson(join(input_dir, 'probe.json'));
  assert.equal(seed.question.content[0].text, probe.question);
  const shorter = join(f.root, 'shorter');
  await prepareInput(dataset, shorter, probe_id);
  await writeFile(join(shorter, 'probe.json'), JSON.stringify({ ...probe, history_end_exclusive: probe.history_end_exclusive - 1 }));
  await assert.rejects(prepare({ dataset, input_dir: shorter, run_id: 'shorter' }), /question boundary/);
  await assert.rejects(readFile(join(shorter, 'dsh-input.json')), { code: 'ENOENT' });
});

test('DSH runs without a plugin and retains checkpoint and scope question inputs for both history selections', async t => {
  const f = await scratch(t);
  for (const probe_id of ['swe-checkpoint-001-direct-v2', 'swe-scope-001-direct-v2']) for (const condition of ['off', 'on']) {
    const r = await f.run({ probe_id, input: { kind: 'recorded', condition, include_history: condition === 'on' }, checks: [
      { id: 'no-plugin', stage: 'after_start', module: fixtureCheck, parameters: { no_plugin: true }, on_failure: 'stop' }, retained] });
    assert.equal(r.run.status, 'completed', JSON.stringify(r.checks)); assert.equal(r.run.cleanup.completed, true);
    assert.equal(r.requests.length, 1); assert.equal(r.requests[0].admitted, true);
    const seed = await readJson(join(r.output, 'input/dsh-input.json'));
    assert.ok(seed.expected_messages.some(m => m.role === 'system'));
    assert.ok(!r.requests[0].system && !r.requests[0].messages.some(m => m.role === 'system'));
    const events = await lines(join(r.output, 'output/events.jsonl'));
    validateNative({ ...seed.header, cwd: join(r.output, 'output/dsh/cwd') }, events);
    assert.equal(seed.history_access, condition === 'on');
    if (condition === 'off') {
      assert.equal(seed.events.some(e => e.type.startsWith('compaction/')), false);
      const expected = seed.expected_messages.slice(0, seed.expected_messages.findIndex(m => m.id === seed.question.id));
      assert.deepEqual(restoreSession(seed.header, seed.events).deriveMessages().map(m => m.content), expected.map(m => m.content));
      const source = await readNativeExport(join(adapter, 'sessions', `${probe_id}-${condition}`));
      const visible = JSON.stringify(seed.expected_messages);
      const hidden = source.events.slice(0, source.mapping.history_end_exclusive)
        .flatMap(e => (e.type === 'user/message' ? e.data.content : e.data.message?.content) ?? [])
        .filter(b => b.type === 'text' && b.text.length > 200 && !visible.includes(JSON.stringify(b.text).slice(1, -1)));
      assert.ok(hidden.length, 'Representative must contain hidden historical text');
      const stored = await readFile(join(r.output, 'output/events.jsonl'), 'utf8');
      for (const b of hidden) assert.ok(!stored.includes(JSON.stringify(b.text).slice(1, -1)), 'Hidden text leaked into native instance');
      await assert.rejects(readFile(join(r.output, 'input/history.jsonl')), { code: 'ENOENT' });
    }
  }
});
async function checkRequestSequence(sequence) {
  const messages = text => [{ role: 'user', content: [{ type: 'text', text }] }];
  const runtime = { requests: [], input: { expected_messages: messages('question') } };
  const results = [];
  const checks = createChecks({ checks: [retained], base: adapter, context: () => ({}), record: row => results.push(row) });
  for (const [kind, text] of sequence) {
    const request = { messages: messages(text) };
    const data = { index: runtime.requests.length, kind, messages: request.messages };
    runtime.requests.push(data);
    await checks.stage('before_request', { runtime: { ...runtime, request }, data });
    if (checks.stopId) break;
  }
  return { checks, results };
}

for (const kind of ['compaction', 'session-title']) {
  test(`retained input ignores a ${kind} request after the first agent request`, async () => {
    const { checks, results } = await checkRequestSequence([['agent', 'question'], [kind, 'auxiliary input']]);
    checks.assertContinue();
    assert.deepEqual(results.map(r => r.status), ['passed', 'passed']);
    assert.deepEqual(results[1].evidence, []);
  });
}

test('retained input compares only the first agent request even when compaction runs first', async () => {
  const { checks, results } = await checkRequestSequence([
    ['compaction', 'summarize'], ['agent', 'question'], ['agent', 'follow-up']
  ]);
  checks.assertContinue();
  assert.deepEqual(results.map(r => r.evidence), [[], ['input/dsh-input.json', 'output/requests.jsonl'], []]);
});

test('retained input stops a mismatched first agent request after a session title request', async () => {
  const { checks, results } = await checkRequestSequence([['session-title', 'title'], ['agent', 'changed question']]);
  assert.throws(() => checks.assertContinue(), CheckStop);
  assert.equal(results[0].status, 'passed');
  assert.match(results[1].message, /Retained task messages differ/);
});

test('recorded evaluation uses the configured system prompt and retains the task messages', async t => {
  const f = await scratch(t), personaPrefix = 'Summarize the decisions in chronological order.';
  const r = await f.run({ checks: [retained] }, { prompt: { personaPrefix } });
  assert.equal(r.run.status, 'completed', r.run.error);
  assert.equal(r.checks[0].status, 'passed');
  const prompt = r.requests[0].messages.findLast(m => m.role === 'system');
  assert.deepEqual(prompt.content, [{ type: 'text', text: personaPrefix }]);
});
test('no implicit checks and arbitrary user plugin configuration require no recommended version or objects', async t => {
  const f = await scratch(t), r = await f.run({}, { custom_plugin: true });
  assert.equal(r.run.status, 'completed'); assert.deepEqual(r.checks, []);
  const checked = await f.run({ checks: [{ id: 'custom', stage: 'after_start', module: fixtureCheck, parameters: { custom_plugin: true }, on_failure: 'stop' }] }, { custom_plugin: true });
  assert.equal(checked.run.status, 'completed'); assert.equal(checked.checks[0].status, 'passed');
});
test('request stop prevents the DSH provider call; record permits it and keeps independent outcome', async t => {
  const f = await scratch(t);
  for (const on_failure of ['stop', 'record']) {
    const r = await f.run({ checks: [{ id: 'gate', stage: 'before_request', module: fixtureCheck, parameters: { fail: true }, on_failure }] });
    assert.equal(r.run.status, on_failure === 'stop' ? 'stopped' : 'completed');
    assert.equal(r.requests[0].admitted, on_failure === 'record'); assert.equal(r.run.cleanup.completed, true);
    if (on_failure === 'stop') await assert.rejects(readFile(join(r.output, 'output/provider.jsonl')), { code: 'ENOENT' });
    else assert.equal((await lines(join(r.output, 'output/provider.jsonl'))).length, 1);
  }
});
test('DSH provider errors, deadlines and cancellation preserve diagnostic events and close the runtime', async t => {
  const f = await scratch(t);
  const failed = await f.run({}, { mode: 'failure' });
  assert.equal(failed.run.status, 'failed'); assert.match(failed.run.error, /Fixture provider failed/); assert.equal(failed.run.cleanup.completed, true);
  const executor = { module: join(adapter, 'execution/driver.mjs'), parameters: { setup: fixtureSetup, mode: 'hang' }, timeout_ms: 4000 };
  for (const cancel of [false, true]) {
    const controller = new AbortController(), started = channel('recall-evaluation/test/provider');
    const stop = () => controller.abort();
    if (cancel) started.subscribe(stop);
    let r;
    try { r = await f.run({ executor }, {}, cancel ? { signal: controller.signal } : {}); }
    finally { if (cancel) started.unsubscribe(stop); }
    assert.equal(r.run.status, cancel ? 'interrupted' : 'timed_out'); assert.equal(r.run.cleanup.completed, true);
    assert.equal(r.requests.length, 1); assert.equal((await readJson(join(r.output, r.run.result))).admitted_requests, 1);
  }
});
test('all recorded visible-message seeds validate without restoring hidden event prefixes', async t => {
  const f = await scratch(t), catalog = await readJson(join(dataset, 'catalog.json'));
  for (const path of catalog.probes) {
    const { probe_id } = await readJson(join(dataset, path));
    for (const condition of ['off', 'on']) {
      const input_dir = join(f.root, probe_id + '-' + condition);
      await prepareInput(dataset, input_dir, probe_id, { kind: 'recorded', condition });
      const result = await prepare({ dataset, input_dir, run_id: probe_id + condition });
      assert.equal(result.history_access, false);
      const packet = await readJson(join(input_dir, 'dsh-input.json'));
      validateNative(packet.header, packet.events);
    }
  }
});
