import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stat } from 'node:fs/promises';
import { keys, readJson } from './common.mjs';
import { runCommand } from './process.mjs';

export const stages = ['before_run', 'after_start', 'before_request', 'after_run'];
export function moduleUrl(specifier, base) {
  if (specifier.startsWith('file:')) return specifier;
  return pathToFileURL(specifier.startsWith('.') || isAbsolute(specifier)
    ? resolve(base, specifier) : createRequire(join(base, 'evaluation-config.json')).resolve(specifier)).href;
}

export function deadline(signal, timeoutMs = 0) {
  const controller = new AbortController();
  const follow = () => controller.abort(signal.reason);
  signal?.addEventListener('abort', follow, { once: true });
  if (signal?.aborted) follow();
  const timer = timeoutMs ? setTimeout(() => controller.abort(new DOMException('Execution deadline exceeded', 'TimeoutError')), timeoutMs) : undefined;
  return { signal: controller.signal, close() { clearTimeout(timer); signal?.removeEventListener('abort', follow); } };
}

// In-process modules receive an AbortSignal; asynchronous waits are bounded.
// Modules must cooperate with cancellation and must not block the JS event loop.
export function abortable(action, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    let abandoned = false;
    const abort = () => { abandoned = true; reject(signal.reason); };
    signal?.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(action).then(value => {
      signal?.removeEventListener('abort', abort);
      if (!abandoned) resolve(value);
    }, error => { signal?.removeEventListener('abort', abort); reject(error); });
  });
}

export class CheckStop extends Error {
  constructor(id) { super(`Stopped by check ${id}`); this.name = 'CheckStop'; this.checkId = id; }
}

function validateResult(value) {
  keys(value, ['status', 'message', 'evidence'], ['status', 'message'], 'check result');
  assert.ok(['passed', 'failed'].includes(value.status), 'Check must report passed or failed');
  assert.equal(typeof value.message, 'string');
  assert.ok(value.evidence === undefined || Array.isArray(value.evidence) && value.evidence.every(v => typeof v === 'string'), 'evidence must contain string references');
  return value;
}

export function createChecks({ checks = [], base, output, context, record, signal }) {
  let sequence = 0, stopId, tail = Promise.resolve();
  const observed = new Set();
  const save = async row => {
    if (!['passed', 'skipped'].includes(row.status) && row.on_failure === 'stop') stopId ??= row.id;
    await record(row);
  };
  async function stage(name, { runtime, data, unavailable = false, skipped, cancellation = signal } = {}) {
    for (const check of checks.filter(c => c.stage === name)) {
      observed.add(check.id);
      const row = { id: check.id, stage: name, on_failure: check.on_failure, status: 'error', message: '', evidence: [] };
      if (skipped || name !== 'after_run' && (stopId || cancellation?.aborted)) {
        row.status = 'skipped'; row.message = skipped ?? (stopId ? `Stopped by check ${stopId}` : 'Run interrupted');
      } else if (unavailable) {
        row.status = 'unavailable'; row.message = 'Executor does not expose the requested checkpoint';
      } else {
        const prefix = `logs/check-${String(++sequence).padStart(3, '0')}`;
        const payload = { ...context(check.parameters), stage: name, check_id: check.id, ...(data !== undefined ? { checkpoint: data } : {}) };
        try {
          if (check.module) {
            const limit = deadline(name === 'after_run' ? undefined : cancellation, check.timeout_ms ?? 30000);
            const started = Date.now();
            try {
              const value = await abortable(async () => {
                const module = await import(moduleUrl(check.module, base));
                assert.equal(typeof module.default, 'function', 'Check module must export a default function');
                return module.default({ ...payload, runtime, signal: limit.signal });
              }, limit.signal);
              Object.assign(row, validateResult(value));
            } catch (error) {
              row.status = limit.signal.aborted ? limit.signal.reason?.name === 'TimeoutError' ? 'timed_out' : 'interrupted' : 'error';
              row.message = error.message;
            } finally { limit.close(); row.duration_ms = Date.now() - started; }
          } else {
            row.stdout = `${prefix}.stdout.log`; row.stderr = `${prefix}.stderr.log`;
            row.execution = await runCommand(check, { cwd: resolve(base, check.cwd ?? '.'), context: payload,
              stdout: join(output, row.stdout), stderr: join(output, row.stderr), signal: name === 'after_run' ? undefined : cancellation,
              timeoutMs: check.timeout_ms ?? 30000 });
            if (row.execution.status !== 'completed') {
              row.status = ['timed_out', 'interrupted'].includes(row.execution.status) ? row.execution.status : 'error';
              row.message = row.execution.error ?? `Check process ${row.execution.status} (exit ${row.execution.exit_code})`;
            } else {
              assert.ok((await stat(join(output, row.stdout))).size <= 1024 * 1024, 'Check response exceeds 1 MiB');
              Object.assign(row, validateResult(await readJson(join(output, row.stdout))));
            }
          }
        } catch (error) { row.status = 'error'; row.message = error.message; }
      }
      await save(row);
    }
  }
  return {
    get stopId() { return stopId; },
    stage(name, options) { const current = tail.then(() => stage(name, options)); tail = current.catch(() => {}); return current; },
    async remaining(reason) {
      await tail;
      for (const check of checks) if (!observed.has(check.id)) await save({ id: check.id, stage: check.stage,
        on_failure: check.on_failure, status: reason ? 'skipped' : 'unavailable', message: reason ?? 'Configured checkpoint was never reached', evidence: [] });
    },
    assertContinue() { if (stopId) throw new CheckStop(stopId); signal?.throwIfAborted(); }
  };
}
