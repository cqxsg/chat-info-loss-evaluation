import { spawn } from 'node:child_process';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { jsonBytes } from './common.mjs';

async function terminate(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    // Only the process tree started by this invocation is targeted.
    const program = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    const code = await new Promise(resolve => {
      const killer = spawn(program, ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true, shell: false, stdio: 'ignore', timeout: 5000
      });
      killer.once('error', () => resolve(-1)); killer.once('close', resolve);
    });
    if (code !== 0 && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      throw new Error('Could not confirm process-tree termination');
    }
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') { child.kill('SIGKILL'); throw error; } }
  }
}

// Commands receive one JSON document on stdin. Logs are streamed to files, not buffered in memory.
export async function runCommand(spec, { cwd, context, stdout, stderr, signal, timeoutMs = 0 }) {
  const started = Date.now(), handles = [];
  const result = { status: 'failed', exit_code: null, signal: null, started_at: new Date(started).toISOString() };
  try {
    handles.push(await open(stdout, 'wx')); handles.push(await open(stderr, 'wx'));
    if (signal?.aborted) result.status = 'interrupted';
    else await new Promise(resolve => {
      let child, timer, stopping;
      const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); resolve(); };
      const stop = status => {
        if (stopping) return;
        result.status = status;
        stopping = terminate(child).catch(error => { result.cleanup_error = error.message; });
      };
      const abort = () => stop('interrupted');
      try {
        child = spawn(spec.command[0], spec.command.slice(1), {
          cwd, shell: false, windowsHide: true, detached: process.platform !== 'win32',
          stdio: ['pipe', handles[0].fd, handles[1].fd]
        });
      } catch (error) { result.error = error.message; finish(); return; }
      child.once('error', error => { result.error = error.message; });
      child.once('close', async (code, processSignal) => {
        result.exit_code = code; result.signal = processSignal;
        await stopping;
        if (!stopping) result.status = code === 0 && !result.error ? 'completed' : 'failed';
        finish();
      });
      child.stdin.on('error', error => {
        if (!['EPIPE', 'ERR_STREAM_DESTROYED'].includes(error.code)) result.error = error.message;
      });
      signal?.addEventListener('abort', abort, { once: true });
      if (timeoutMs) timer = setTimeout(() => stop('timed_out'), timeoutMs);
      if (signal?.aborted) abort();
      child.stdin.end(jsonBytes(context));
    });
  } finally {
    await Promise.all(handles.map(h => h.close()));
  }
  return { ...result, finished_at: new Date().toISOString(), duration_ms: Date.now() - started };
}
