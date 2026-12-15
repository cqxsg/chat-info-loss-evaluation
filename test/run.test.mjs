import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { files, jsonBytes, readJson } from '../tools/common.mjs';
import { prepareInput } from '../tools/prepare-input.mjs';
import { runCommand } from '../tools/process.mjs';
import { runEvaluation } from '../tools/run.mjs';
import { fixture } from './fixtures/dataset.mjs';

const commandScript = fileURLToPath(new URL('./fixtures/command.mjs', import.meta.url));
const publicRoot = fileURLToPath(new URL('../', import.meta.url));
const check = (id, stage, mode = 'passed', on_failure = 'stop', extra = {}) => ({ id, stage, on_failure,
  command: [process.execPath, commandScript], parameters: { mode }, ...extra });
const absent = path => assert.rejects(stat(path), { code: 'ENOENT' });
const lines = async path => (await readFile(path, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
async function setup(t, options) {
  const f = await fixture(options); t.after(f.close); let serial = 0;
  f.run = async (changes = {}, options = {}) => {
    const config = { format_version: 1, probe_id: f.probeId, condition: '自由条件 / another method',
      executor: { command: [process.execPath, commandScript] }, ...changes };
    const configPath = join(f.workspace, `config-${++serial}.json`), output = join(f.workspace, `run-${serial}`);
    await writeFile(configPath, jsonBytes(config));
    const result = await runEvaluation({ dataset: f.root, configPath, output, ...options });
    return { result, output, configPath, checks: await lines(join(output, 'checks.jsonl')) };
  };
  return f;
}

test('generic and recorded input choices preserve boundaries, attachments and frozen data', async t => {
  const f = await setup(t), before = await f.snapshot();
  const full = join(f.workspace, 'full');
  const metadata = await prepareInput(f.root, full, f.probeId);
  const history = await lines(join(full, 'history.jsonl'));
  assert.equal(history.length, 2); assert.equal(metadata.history_end_exclusive, 2);
  assert.equal(metadata.attachments.length, 1);
  assert.deepEqual(await readFile(join(full, metadata.attachments[0].path)), f.binary);
  assert.equal((await readJson(join(full, 'probe.json'))).question, 'What was the label?');
  await absent(join(full, 'recorded-input.json'));
  for (const name of await files(full)) {
    if (name.endsWith('.bin')) continue;
    assert.doesNotMatch(await readFile(join(full, name), 'utf8'), /FUTURE_SENTINEL|REFERENCE_SENTINEL|ANSWER_SENTINEL/);
  }
  const recorded = join(f.workspace, 'recorded');
  await prepareInput(f.root, recorded, f.probeId, { kind: 'recorded', condition: 'off' });
  await absent(join(recorded, 'history.jsonl')); await absent(join(recorded, 'attachments'));
  const input = await readJson(join(recorded, 'recorded-input.json'));
  assert.equal(input.tools[0].name, 'recorded-tool'); assert.equal(input.model.model, 'recorded-model');
  assert.ok(input.messages.some(m => m.content[0].text === 'Earlier planning answer'));
  assert.doesNotMatch(JSON.stringify(input), /hidden label/);
  const custom = join(f.workspace, 'custom');
  await prepareInput(f.root, custom, f.probeId, { kind: 'recorded', condition: 'off', include_history: true });
  assert.equal((await lines(join(custom, 'history.jsonl'))).length, 2);
  assert.deepEqual(await f.snapshot(), before);
});

test('context CLI and command executor receive only visible messages and their verified attachments', async t => {
  const f = await setup(t, { visibleAttachment: true });
  const selection = { kind: 'context' };
  const { result, output } = await f.run({ input: selection });
  assert.equal(result.status, 'completed'); assert.deepEqual(result.input.selection, selection);
  const dir = join(output, 'input'), probe = await readJson(join(dir, 'probe.json'));
  assert.deepEqual(probe.attachments.map(a => a.attachment_id), ['retained']);
  assert.equal(await readFile(join(dir, probe.attachments[0].path), 'utf8'), 'visible bytes');
  assert.deepEqual((await files(dir)).sort(), [probe.attachments[0].path, 'context.json', 'probe.json']);
  const expected = { messages: [{ role: 'assistant', origin: 'assistant', content: [
    { type: 'text', text: 'Earlier planning answer' }, { type: 'attachment', attachment_id: 'retained', media_type: 'text/plain' }
  ] }] };
  assert.deepEqual(await readJson(join(dir, 'context.json')), expected);
  const cli = join(f.workspace, 'cli');
  const { stdout } = await promisify(execFile)(process.execPath,
    [join(publicRoot, 'tools/prepare-input.mjs'), f.root, f.probeId, cli, '--context']);
  assert.deepEqual(JSON.parse(stdout), result.input);
  for (const path of await files(cli)) assert.deepEqual(await readFile(join(cli, path)), await readFile(join(dir, path)));
  const target = join(f.workspace, 'bad-input');
  await writeFile(join(f.root, 'data/histories/fixture-history/retained.bin'), 'changed bytes');
  await assert.rejects(prepareInput(f.root, target, f.probeId, selection), /Attachment digest mismatch/);
  await absent(target);
});

test('context rejects recorded options and damaged files without falling back to history', async t => {
  const f = await setup(t);
  for (const extra of [{ condition: 'off' }, { include_history: true }, { include_history: false }]) {
    await assert.rejects(f.run({ input: { kind: 'context', ...extra } }), /only takes kind/);
  }
  const target = join(f.workspace, 'invalid');
  for (const options of [['--context', '--recorded', 'off'], ['--context', '--include-history']]) {
    await assert.rejects(promisify(execFile)(process.execPath,
      [join(publicRoot, 'tools/prepare-input.mjs'), f.root, f.probeId, target, ...options]), /Choose either|requires --recorded/);
    await absent(target);
  }
  await writeFile(join(f.root, 'data/probes', f.probeId, 'context.json'), '{}');
  const { result, output } = await f.run({ input: { kind: 'context' } });
  assert.equal(result.status, 'failed'); assert.equal(result.execution, null);
  await absent(join(output, 'input'));
  assert.equal((await f.run()).result.status, 'completed');
});

test('custom execution without checks writes independent output and imposes no model or tool identity', async t => {
  const f = await setup(t), before = await f.snapshot();
  const metadata = { model: 'anything', tools: ['user-tool'], harness: 'user-harness', plugin: null };
  const { output, result, checks } = await f.run({ metadata });
  assert.equal(result.status, 'completed'); assert.equal(result.exit_code, 0); assert.deepEqual(checks, []);
  assert.equal(result.execution.exit_code, 0); assert.deepEqual(result.check_summary, {});
  const answer = await readJson(join(output, result.result));
  assert.equal(answer.condition, '自由条件 / another method'); assert.deepEqual(answer.metadata, metadata);
  assert.equal(answer.answer, 'fixture answer'); assert.equal(result.scores, undefined);
  assert.match(await readFile(join(output, result.execution.stdout), 'utf8'), /fixture stdout/);
  assert.match(await readFile(join(output, result.execution.stderr), 'utf8'), /fixture stderr/);
  assert.deepEqual(await f.snapshot(), before);
});

test('check ordering and record policy keep failed checks separate from successful execution', async t => {
  const f = await setup(t);
  const { output, result, checks } = await f.run({ checks: [
    check('readable', 'before_run'), check('custom / check', 'before_run', 'failed', 'record'), check('observed', 'after_run')
  ] });
  assert.equal(result.status, 'completed'); assert.equal(result.exit_code, 0);
  assert.deepEqual(checks.map(c => c.status), ['passed', 'failed', 'passed']);
  assert.deepEqual((await lines(join(output, 'output/trace.jsonl'))).map(r => r.stage), ['before_run', 'before_run', 'executor', 'after_run']);
  assert.equal((await lines(join(output, 'output/trace.jsonl'))).at(-1).status, 'completed');
  assert.deepEqual(result.check_summary, { passed: 2, failed: 1 });
});

test('stop before execution skips later prechecks but runs final checks and does not produce an answer', async t => {
  const f = await setup(t);
  const { output, result, checks } = await f.run({ checks: [check('required', 'before_run', 'failed'),
    check('later', 'before_run'), check('final', 'after_run')] });
  assert.equal(result.status, 'stopped'); assert.equal(result.stopped_by, 'required'); assert.equal(result.exit_code, 1);
  assert.equal(result.execution, null); assert.equal(result.result, null);
  assert.deepEqual(checks.map(c => c.status), ['failed', 'skipped', 'passed']);
  await absent(join(output, 'output/result.json'));
  assert.deepEqual((await lines(join(output, 'output/trace.jsonl'))).map(r => r.stage), ['before_run', 'after_run']);
});

test('a failed final check can fail the command without changing completed execution or its answer', async t => {
  const f = await setup(t);
  const { output, result } = await f.run({ checks: [check('final', 'after_run', 'failed')] });
  assert.equal(result.status, 'completed'); assert.equal(result.execution.status, 'completed');
  assert.equal(result.exit_code, 1); assert.equal(result.stopped_by, 'final');
  assert.equal((await readJson(join(output, result.result))).answer, 'fixture answer');
});

test('script errors and malformed responses are recorded as errors and respect the configured policy', async t => {
  const f = await setup(t);
  const { result, checks } = await f.run({ checks: [check('exception', 'before_run', 'throw', 'record'),
    check('malformed', 'before_run', 'malformed', 'record'), check('after', 'after_run')] });
  assert.equal(result.status, 'completed'); assert.equal(result.exit_code, 0);
  assert.deepEqual(checks.map(c => c.status), ['error', 'error', 'passed']);
  assert.notEqual(checks[0].execution.exit_code, 0); assert.match(checks[1].message, /JSON|Unexpected/i);
  const stopped = await f.run({ checks: [check('exception', 'before_run', 'throw')] });
  assert.equal(stopped.result.status, 'stopped'); assert.equal(stopped.result.execution, null);
});

test('unavailable harness checkpoints are explicit and stop before execution when requested', async t => {
  const f = await setup(t);
  const recorded = await f.run({ checks: [check('startup', 'after_start', 'passed', 'record'), check('request', 'before_request', 'passed', 'record')] });
  assert.equal(recorded.result.status, 'completed'); assert.deepEqual(recorded.checks.map(c => c.status), ['unavailable', 'unavailable']);
  assert.deepEqual((await lines(join(recorded.output, 'output/trace.jsonl'))).map(r => r.stage), ['executor']);
  const stopped = await f.run({ checks: [check('request', 'before_request')] });
  assert.equal(stopped.result.status, 'stopped'); assert.equal(stopped.result.execution, null);
  assert.equal(stopped.checks[0].status, 'unavailable');
});

async function assertTerminated(output) {
  const pids = await readJson(join(output, 'output/pids.json'));
  for (const pid of pids) {
    let alive = true;
    for (let i = 0; i < 40 && alive; i++) {
      try { process.kill(pid, 0); await new Promise(r => setTimeout(r, 25)); }
      catch (error) { assert.equal(error.code, 'ESRCH'); alive = false; }
    }
    assert.equal(alive, false, `Owned process ${pid} survived termination`);
  }
}

test('check timeout kills its child tree; record continues and stop prevents executor startup', async t => {
  const f = await setup(t);
  for (const policy of ['record', 'stop']) {
    const { result, output, checks } = await f.run({ checks: [check('timeout', 'before_run', 'hang', policy, { timeout_ms: 1200 })] });
    assert.equal(checks[0].status, 'timed_out'); assert.equal(checks[0].execution.cleanup_error, undefined);
    assert.equal(result.status, policy === 'record' ? 'completed' : 'stopped');
    await assertTerminated(output);
  }
});

test('executor failures preserve diagnostics and partial output, and still call final checks', async t => {
  const f = await setup(t);
  for (const mode of ['nonzero', 'missing', 'throw']) {
    const { result, output, checks } = await f.run({ executor: { command: [process.execPath, commandScript], parameters: { mode } },
      checks: [check('after', 'after_run')] });
    assert.equal(result.status, 'failed'); assert.equal(result.exit_code, 1); assert.equal(checks[0].status, 'passed');
    if (mode === 'nonzero') { assert.equal(result.execution.exit_code, 7); assert.equal((await readJson(join(output, result.result))).answer, 'fixture answer'); }
    if (mode === 'missing') assert.match(result.error, /result.json/);
    if (mode === 'throw') assert.match(await readFile(join(output, result.execution.stderr), 'utf8'), /fixture script error/);
  }
  const missing = await f.run({ executor: { command: ['nonexistent-recall-fixture-command'] } });
  assert.equal(missing.result.status, 'failed'); assert.match(missing.result.execution.error, /ENOENT/);
});

test('executor timeout and caller cancellation terminate processes and preserve final records', async t => {
  const f = await setup(t);
  const timed = await f.run({ executor: { command: [process.execPath, commandScript], parameters: { mode: 'hang' }, timeout_ms: 1200 },
    checks: [check('after', 'after_run')] });
  assert.equal(timed.result.status, 'timed_out'); assert.equal(timed.checks[0].status, 'passed'); await assertTerminated(timed.output);
  const controller = new AbortController();
  const pending = f.run({ executor: { command: [process.execPath, commandScript], parameters: { mode: 'hang' } },
    checks: [check('after', 'after_run')] }, { signal: controller.signal });
  // Wait for the fixture to start its descendant before cancelling.
  for (let i = 0; i < 200; i++) {
    try { await readJson(join(f.workspace, 'run-2/output/pids.json')); break; }
    catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
    if (i === 199) { controller.abort(); assert.fail('Fixture did not start'); }
    await new Promise(r => setTimeout(r, 25));
  }
  controller.abort(); const cancelled = await pending;
  assert.equal(cancelled.result.status, 'interrupted'); assert.equal(cancelled.result.exit_code, 1);
  assert.equal(cancelled.checks[0].status, 'passed'); await assertTerminated(cancelled.output);
});

test('preparation errors are recorded and output conflicts or dataset destinations cannot overwrite files', async t => {
  const f = await setup(t), original = await f.snapshot();
  const first = await f.run();
  await assert.rejects(runEvaluation({ dataset: f.root, configPath: first.configPath, output: first.output }), { code: 'EEXIST' });
  await assert.rejects(runEvaluation({ dataset: f.root, configPath: first.configPath, output: join(f.root, 'new-run') }), /separate/);
  assert.deepEqual(await f.snapshot(), original);
  await writeFile(join(f.root, 'data/histories/fixture-history/attachment.bin'), 'damaged');
  const failed = await f.run({ checks: [check('final', 'after_run')] });
  assert.equal(failed.result.status, 'failed'); assert.equal(failed.result.execution, null);
  assert.match(failed.result.error, /==|mismatch|Expected/); assert.equal(failed.checks[0].status, 'passed');
  const invalid = await f.run({ input: { kind: 'recorded', condition: 'off' } });
  assert.equal(invalid.result.status, 'completed', 'Unselected historical attachment is not required for recorded-only input');
});

test('CLI and all generic code run outside the repository with no installed harness or plugin', async t => {
  const f = await setup(t), candidate = join(f.workspace, 'candidate');
  for (const part of ['tools', 'schemas']) await cp(join(publicRoot, part), join(candidate, part), { recursive: true });
  await cp(commandScript, join(candidate, 'executor.mjs'));
  await writeFile(join(candidate, 'config.json'), jsonBytes({ format_version: 1, probe_id: f.probeId, condition: 'external',
    executor: { command: [process.execPath, 'executor.mjs'] } }));
  const target = join(f.workspace, 'cli-run');
  const invocation = await runCommand({ command: [process.execPath, join(candidate, 'tools/run.mjs'), f.root, join(candidate, 'config.json'), target] },
    { cwd: candidate, context: {}, stdout: join(f.workspace, 'cli.stdout'), stderr: join(f.workspace, 'cli.stderr'), timeoutMs: 15000 });
  assert.equal(invocation.exit_code, 0, await readFile(join(f.workspace, 'cli.stderr'), 'utf8'));
  assert.equal((await readJson(join(target, 'run.json'))).status, 'completed');
  assert.equal((await readJson(join(target, 'output/result.json'))).condition, 'external');
  assert.deepEqual((await readdir(candidate)).sort(), ['config.json', 'executor.mjs', 'schemas', 'tools']);
  // Recursively inspect the entrypoint's import closure: only relative local modules and builtins are allowed.
  const seen = new Set();
  async function imports(path) {
    if (seen.has(path)) return; seen.add(path);
    const source = await readFile(path, 'utf8');
    for (const m of source.matchAll(/(?:from\s+|import\s*\()['"]([^'"]+)['"]/g)) {
      const specifier = m[1]; if (specifier.startsWith('node:')) continue;
      assert.ok(specifier.startsWith('.'), `External dependency: ${specifier}`);
      const child = fileURLToPath(new URL(specifier, pathToFileURL(path)));
      assert.ok(!child.includes(`${join('adapters', 'dsh')}`)); await imports(child);
    }
  }
  await imports(resolve(candidate, 'tools/run.mjs'));
});
