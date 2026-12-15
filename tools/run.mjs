import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileDigest, files, inside, jsonBytes, keys, localPath, plainPath, readJson } from './common.mjs';
import { inputSelection, prepareInput } from './prepare-input.mjs';
import { runCommand } from './process.mjs';
import { CheckStop, createChecks, deadline, moduleUrl, stages } from './hooks.mjs';

const text = (value, name) => assert.ok(typeof value === 'string' && value.trim() && !value.includes('\0'), `${name}: expected nonempty string`);
const object = (value, name) => assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${name}: expected object`);

export function validateRunConfig(config, { construction = false } = {}) {
  const identity = construction ? 'history_id' : 'probe_id';
  keys(config, ['format_version', identity, 'condition', ...(construction ? ['recipe', 'resume'] : ['input']), 'executor', 'checks', 'metadata'],
    ['format_version', identity, 'condition', 'executor', ...(construction ? ['recipe'] : [])], 'run config');
  assert.equal(config.format_version, 1);
  text(config[identity], identity); text(config.condition, 'condition');
  if (construction) { text(config.recipe, 'recipe'); if (config.resume !== undefined) text(config.resume, 'resume'); }
  else inputSelection(config.input);
  if (config.metadata !== undefined) object(config.metadata, 'metadata');
  const invocation = (spec, name, check = false) => {
    keys(spec, ['command', 'module', 'cwd', 'timeout_ms', 'parameters', ...(check ? ['id', 'stage', 'on_failure'] : [])], [], name);
    assert.equal(Number(spec.command !== undefined) + Number(spec.module !== undefined), 1, `${name}: choose command or module`);
    if (spec.module !== undefined) { text(spec.module, `${name}.module`); assert.equal(spec.cwd, undefined, 'Module paths use the config directory; cwd applies to commands'); }
    else {
      assert.ok(Array.isArray(spec.command) && spec.command.length, `${name}: command must be a nonempty argv array`);
      spec.command.forEach(arg => assert.ok(typeof arg === 'string' && !arg.includes('\0'), `${name}: invalid command argument`));
      text(spec.command[0], `${name}.command[0]`);
      if (spec.cwd !== undefined) text(spec.cwd, `${name}.cwd`);
    }
    if (spec.parameters !== undefined) object(spec.parameters, `${name}.parameters`);
    if (spec.timeout_ms !== undefined) assert.ok(Number.isSafeInteger(spec.timeout_ms) && spec.timeout_ms >= (check ? 1 : 0) && spec.timeout_ms <= 2147483647, `${name}: invalid timeout_ms`);
  };
  invocation(config.executor, 'executor');
  assert.ok(config.checks === undefined || Array.isArray(config.checks), 'checks must be an array');
  const ids = new Set();
  for (const check of config.checks ?? []) {
    invocation(check, 'check', true); text(check.id, 'check.id');
    assert.ok(!ids.has(check.id), 'Duplicate check id'); ids.add(check.id);
    assert.ok(stages.includes(check.stage), 'Unknown check stage');
    assert.ok(['record', 'stop'].includes(check.on_failure), 'Check requires on_failure: record or stop');
  }
  return structuredClone(config);
}

export async function runEvaluation({ dataset, configPath, output, signal }) {
  dataset = resolve(dataset);
  return runConfigured({ dataset, configPath, output, signal,
    prepare: ({ config, input }) => prepareInput(dataset, input, config.probe_id, config.input) });
}

// Shared lifecycle for evaluation and construction; neither branch loads a harness.
export async function runConfigured({ dataset, configPath, output, signal, construction = false, prepare }) {
  configPath = resolve(configPath); output = resolve(output);
  const config = validateRunConfig(await readJson(configPath), { construction }), base = dirname(configPath);
  if (dataset) assert.ok(!inside(dataset, output) && !inside(output, dataset), 'Run must be separate from dataset');
  await plainPath(output); await mkdir(output);
  await mkdir(join(output, 'logs')); await mkdir(join(output, 'output'));
  await writeFile(join(output, 'config.json'), jsonBytes(config), { flag: 'wx' });
  await writeFile(join(output, 'checks.jsonl'), '', { flag: 'wx' });
  const association = construction ? { history_id: config.history_id, kind: 'construction' } : { probe_id: config.probe_id };
  const run = { format_version: 1, run_id: randomUUID(), ...association, condition: config.condition,
    metadata: config.metadata ?? {}, started_at: new Date().toISOString(), status: 'preparing',
    input: null, execution: null, result: null, checks: 'checks.jsonl', check_summary: {} };
  const save = () => writeFile(join(output, 'run.json'), jsonBytes(run));
  const context = (parameters = {}) => ({ format_version: 1, run_id: run.run_id, ...association,
    condition: run.condition, metadata: run.metadata, input_dir: join(output, 'input'), output_dir: join(output, 'output'),
    config_dir: base, parameters, run: structuredClone(run) });
  const checks = createChecks({ checks: config.checks, base, output, context, signal, record: async row => {
    await appendFile(join(output, 'checks.jsonl'), JSON.stringify(row) + '\n');
    run.check_summary[row.status] = (run.check_summary[row.status] ?? 0) + 1; await save();
  } });
  let module, handle, limit;
  await save();
  try {
    run.input = await prepare({ config, base, input: join(output, 'input'), signal });
    if (config.executor.module) {
      module = await import(moduleUrl(config.executor.module, base));
      assert.equal(typeof module.start, 'function', 'Executor module must export start');
      assert.ok(Array.isArray(module.stages) && module.stages.every(s => ['after_start', 'before_request'].includes(s)), 'Executor module must declare its stages');
      if (module.prepare) {
        const adapterInput = await module.prepare({ ...context(config.executor.parameters), dataset, signal });
        run.input.adapter = adapterInput ?? null;
        run.input.prepared_files = await Promise.all((await files(join(output, 'input'))).map(async path => ({ path,
          sha256: await fileDigest(await localPath(join(output, 'input'), path)) })));
      }
    }
    run.status = 'ready'; await save();
    await checks.stage('before_run');
    for (const stage of ['after_start', 'before_request']) if (!module?.stages.includes(stage)) await checks.stage(stage, { unavailable: true });
    checks.assertContinue();
    run.status = 'running'; await save();
    if (module) {
      limit = deadline(signal, config.executor.timeout_ms ?? 0);
      run.execution = { kind: 'module', status: 'running', started_at: new Date().toISOString() };
      await save();
      const checkpoint = async (stage, { runtime, data } = {}) => {
        assert.ok(module.stages.includes(stage), 'Executor emitted an undeclared checkpoint');
        limit.signal.throwIfAborted(); await checks.stage(stage, { runtime, data, cancellation: limit.signal }); limit.signal.throwIfAborted(); checks.assertContinue();
      };
      handle = await module.start(context(config.executor.parameters), { signal: limit.signal, checkpoint });
      assert.ok(handle && typeof handle.run === 'function' && typeof handle.close === 'function', 'Executor must return run and close methods');
      limit.signal.throwIfAborted();
      if (module.stages.includes('after_start')) await checkpoint('after_start', { runtime: handle.runtime });
      await handle.run(); limit.signal.throwIfAborted();
      run.execution.status = 'completed'; run.status = 'completed';
    } else {
      run.execution = await runCommand(config.executor, { cwd: resolve(base, config.executor.cwd ?? '.'),
        context: context(config.executor.parameters), stdout: join(output, 'logs/executor.stdout.log'),
        stderr: join(output, 'logs/executor.stderr.log'), signal, timeoutMs: config.executor.timeout_ms ?? 0 });
      run.execution.stdout = 'logs/executor.stdout.log'; run.execution.stderr = 'logs/executor.stderr.log';
      run.status = run.execution.status;
    }
  } catch (error) {
    run.status = signal?.aborted ? 'interrupted' : error instanceof CheckStop ? 'stopped'
      : limit?.signal.aborted && limit.signal.reason?.name === 'TimeoutError' ? 'timed_out' : 'failed';
    run.error = error.message;
    if (error instanceof CheckStop) run.stopped_by = error.checkId;
    if (run.execution?.kind === 'module') { run.execution.status = run.status; run.execution.error = error.message; }
  }
  await save();
  try { await handle?.settle?.(); }
  catch (error) { run.status = 'failed'; run.error = `Executor settlement failed: ${error.message}`; }
  limit?.close();
  if (run.execution) {
    try { object(await readJson(await localPath(output, 'output/result.json')), 'executor result'); run.result = 'output/result.json'; }
    catch (error) {
      if (run.status === 'completed') { run.status = 'failed'; run.error = `Executor did not write a valid output/result.json: ${error.message}`; }
      else if (error.code !== 'ENOENT') run.result_error = error.message;
    }
  }
  run.finished_at = new Date().toISOString();
  if (run.execution?.kind === 'module') run.execution.finished_at = run.finished_at;
  await save();
  try {
    await checks.stage('after_run', { runtime: handle?.runtime });
    await checks.remaining(run.status === 'completed' ? undefined : `Execution ${run.status}`);
  } finally {
    if (handle) {
      try { await handle.close(); run.cleanup = { completed: true }; }
      catch (error) { run.cleanup = { completed: false, error: error.message }; }
    }
  }
  if (checks.stopId) run.stopped_by = checks.stopId;
  run.exit_code = run.status === 'completed' && !checks.stopId && run.cleanup?.completed !== false ? 0 : 1;
  await save(); return run;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dataset, configPath, output] = process.argv.slice(2);
  assert.ok(process.argv.length === 5 && dataset && configPath && output, 'Usage: node tools/run.mjs DATASET CONFIG NEW_DIRECTORY');
  const controller = new AbortController(), interrupt = () => controller.abort();
  process.on('SIGINT', interrupt); process.on('SIGTERM', interrupt);
  try { const run = await runEvaluation({ dataset, configPath, output, signal: controller.signal }); console.log(JSON.stringify(run)); process.exitCode = run.exit_code; }
  catch (error) { console.error(error.message); process.exitCode = 1; }
  finally { process.off('SIGINT', interrupt); process.off('SIGTERM', interrupt); }
}
