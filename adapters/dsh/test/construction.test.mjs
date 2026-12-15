import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Context } from '@deepseek-ai/cordis';
import { createRunEnvironment } from '../construction/environment.mjs';
import { command } from '../construction/docker.mjs';
import { checkpointWriter, recoverTrial } from '../construction/checkpoint.mjs';
import { waitForServices } from '../construction/services.mjs';
import { createRuntime } from '../construction/runtime.mjs';
import { inside } from '../../../tools/common.mjs';

async function scratch(action) {
  const root = await mkdtemp(join(tmpdir(), 'recall-foundation-'));
  try { return await action(root); }
  finally { assert.ok(inside(await realpath(tmpdir()), await realpath(root))); await rm(root, { recursive: true }); }
}

test('run directories isolate settings and credentials while preserving explicit process essentials', () => scratch(async root => {
  const first = await createRunEnvironment(root, { source: { PATH: 'fixture-bin', SYSTEMROOT: 'fixture-windows', DEEPSEEK_API_KEY: 'fixture-secret', NODE_OPTIONS: '--bad', HTTP_PROXY: 'fixture-proxy', DSH_HOME: 'untrusted', DOCKER_HOST: 'untrusted' } });
  const second = await createRunEnvironment(root);
  assert.notEqual(first.root, second.root); assert.equal(first.env.PATH, 'fixture-bin');
  for (const key of ['DEEPSEEK_API_KEY', 'NODE_OPTIONS', 'HTTP_PROXY', 'DOCKER_HOST']) assert.equal(first.env[key], undefined);
  assert.equal(first.env.DSH_HOME, first.home); assert.ok(inside(first.root, first.cwd));
  await assert.rejects(createRunEnvironment('relative'), /absolute/);
}));

test('process runner reports nonzero exits, truncation, watchdog and caller cancellation', async () => {
  const failed = await command(process.execPath, ['-e', "process.stdout.write('x'.repeat(100));process.stderr.write('failure');process.exit(7)"], { maxBytes: 8 });
  assert.equal(failed.code, 7); assert.equal(failed.truncated, true); assert.equal(failed.stdout.length, 8);
  const timed = await command(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { timeout: 200 }); assert.equal(timed.timedOut, true);
  const stopped = await command(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { signal: AbortSignal.timeout(200) }); assert.equal(stopped.aborted, true);
});

test('checkpoint sequence and recovery preserve completed data without claiming failed work passed', () => scratch(async root => {
  const path = join(root, 'result.json'), writer = checkpointWriter(path + '.checkpoint.json');
  await Promise.all([writer({ count: 1 }), writer({ count: 2 })]);
  assert.equal(JSON.parse(await readFile(path + '.checkpoint.json')).count, 2);
  const restored = await recoverTrial(path, {}, 7, 'fixture_failure');
  assert.equal(restored.count, 2); assert.equal(restored.trialComplete, false); assert.equal(restored.infrastructureFailure, 'fixture_failure');
}));

test('service wait has a bounded failure and does not block a later ready service', async () => {
  const ctx = new Context();
  await assert.rejects(waitForServices(ctx, ['fixtureAbsent'], 30), /Services unavailable/);
  const waiting = waitForServices(ctx, ['fixtureReady']);
  const fork = ctx.plugin(scope => scope.provide('fixtureReady', {}));
  try { await fork.await(); await waiting; } finally { await fork.dispose(); }
});

test('explicit kernel has no model credentials/provider and recall-off registers no recall tools', () => scratch(async root => {
  const runtime = await createRuntime({ root });
  try {
    assert.equal(runtime.ctx.tools.get('recall_search'), undefined); assert.equal(runtime.ctx.tools.get('recall_read'), undefined);
    await assert.rejects(runtime.ctx.llm.resolveModelInfo('evaluation-unconfigured', 'model'));
    assert.ok(runtime.ctx.agents && runtime.ctx.sessionPersistence);
  } finally { await runtime.close(); }
}));
