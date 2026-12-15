import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { channel } from 'node:diagnostics_channel';
import { fixture } from './fixtures/dataset.mjs';
import { readJson } from '../tools/common.mjs';
import { runEvaluation, validateRunConfig } from '../tools/run.mjs';
const module = fileURLToPath(new URL('./fixtures/module.mjs', import.meta.url));
const check = (id, stage, parameters = {}, on_failure = 'stop') => ({ id, stage, parameters, on_failure, module });
const lines = async path => (await readFile(path, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
async function setup(t) {
  const f = await fixture(); t.after(() => f.close()); let index = 0;
  f.run = async (patch = {}, options = {}) => {
    const output = join(f.workspace, `run-${++index}`), configPath = output + '.json';
    await writeFile(configPath, JSON.stringify({ format_version: 1, probe_id: f.probeId, condition: 'custom harness', executor: { module }, ...patch }));
    const result = await runEvaluation({ dataset: f.root, configPath, output, ...options });
    return { result, output, checks: await lines(join(output, 'checks.jsonl')), trace: await lines(join(output, 'output/trace.jsonl')) };
  }; return f;
}
test('arbitrary modules expose live objects and repeated request checkpoints, with final checks before cleanup', async t => {
  const f = await setup(t), r = await f.run({ checks: [check('start', 'after_start'), check('request', 'before_request'), check('end', 'after_run')] });
  assert.equal(r.result.status, 'completed'); assert.equal(r.result.exit_code, 0); assert.equal(r.result.cleanup.completed, true);
  assert.deepEqual(r.trace.map(r => r.stage), ['start', 'after_start', 'before_request', 'provider', 'before_request', 'provider', 'after_run', 'close']);
  assert.ok(r.trace.filter(r => r.live).every(r => r.opaque));
  assert.deepEqual(r.checks.map(c => c.status), ['passed', 'passed', 'passed', 'passed']);
  assert.equal((await readJson(join(r.output, r.result.result))).calls, 2);
});
test('startup and request stop policies block dispatch; record failures preserve execution and answer', async t => {
  const f = await setup(t);
  for (const stage of ['after_start', 'before_request']) for (const policy of ['stop', 'record']) {
    const r = await f.run({ checks: [check('gate', stage, { status: 'failed' }, policy), check('final', 'after_run')] });
    assert.equal(r.result.status, policy === 'stop' ? 'stopped' : 'completed');
    assert.equal(r.trace.filter(r => r.stage === 'provider').length, policy === 'stop' ? 0 : 2);
    assert.equal(r.trace.at(-2).stage, 'after_run'); assert.equal(r.trace.at(-1).stage, 'close');
    assert.equal(r.result.cleanup.completed, true);
  }
});
test('module check errors, invalid results and timeouts obey explicit policies', async t => {
  const f = await setup(t);
  for (const mode of ['throw', 'invalid', 'hang']) {
    const r = await f.run({ checks: [{ ...check('gate', 'before_request', { mode }), timeout_ms: 50 }, check('final', 'after_run')] });
    assert.equal(r.result.status, 'stopped'); assert.equal(r.checks[0].status, mode === 'hang' ? 'timed_out' : 'error');
    assert.equal(r.trace.some(r => r.stage === 'provider'), false); assert.equal(r.result.cleanup.completed, true);
  }
});
test('cooperative module deadlines and cancellation preserve partial output, final checks and cleanup', async t => {
  const f = await setup(t);
  for (const mode of ['throw', 'hang', 'cancel']) {
    const controller = new AbortController(), running = channel('recall-evaluation/test/module-running');
    let entered = false;
    const cancel = event => { if (event.mode === 'cancel') { entered = true; controller.abort(); } };
    if (mode === 'cancel') running.subscribe(cancel);
    let r;
    try {
      r = await f.run({ executor: { module, parameters: { mode }, timeout_ms: mode === 'hang' ? 3000 : 0 }, checks: [check('final', 'after_run')] },
        mode === 'cancel' ? { signal: controller.signal } : {});
    } finally { if (mode === 'cancel') running.unsubscribe(cancel); }
    if (mode === 'cancel') assert.equal(entered, true, 'Cancel only after entering the executor');
    assert.equal(r.result.status, mode === 'throw' ? 'failed' : mode === 'cancel' ? 'interrupted' : 'timed_out');
    assert.equal(r.result.cleanup.completed, true); assert.equal(r.checks[0].status, 'passed');
    assert.equal((await readJson(join(r.output, r.result.result))).calls, 0);
  }
  const badCleanup = await f.run({ executor: { module, parameters: { mode: 'cleanup-error' } } });
  assert.equal(badCleanup.result.status, 'completed'); assert.equal(badCleanup.result.exit_code, 1);
  assert.equal(badCleanup.result.cleanup.completed, false);
});
test('executor deadline interrupts a waiting request check before any dispatch', async t => {
  const f = await setup(t), r = await f.run({ executor: { module, timeout_ms: 100 }, checks: [check('gate', 'before_request', { mode: 'hang' }), check('final', 'after_run')] });
  assert.equal(r.result.status, 'timed_out'); assert.equal(r.trace.some(r => r.stage === 'provider'), false);
  assert.equal(r.result.cleanup.completed, true); assert.equal(r.checks.at(-1).status, 'passed');
});
test('module and command invocation are exclusive; module cwd cannot change the host process', () => {
  const base = { format_version: 1, probe_id: 'probe', condition: 'custom' };
  assert.throws(() => validateRunConfig({ ...base, executor: { module, command: ['node'] } }), /choose command or module/);
  assert.throws(() => validateRunConfig({ ...base, executor: { module, cwd: '.' } }), /cwd applies to commands/);
});
