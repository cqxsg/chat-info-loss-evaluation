import { spawn } from 'node:child_process';

export async function command(program, args, { input, timeout = 600000, env = process.env, maxBytes = 4 * 1024 * 1024, signal, cwd, onStdout } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { env, cwd, windowsHide: true, shell: false, stdio: 'pipe' });
    const chunks = { stdout: [], stderr: [] }, sizes = { stdout: 0, stderr: 0 };
    if (onStdout) child.stdout.on('data', onStdout);
    for (const name of Object.keys(chunks)) child[name].on('data', b => { const left = maxBytes - sizes[name]; if (left > 0) chunks[name].push(b.subarray(0, left)); sizes[name] += b.length; });
    let timedOut = false, aborted = false;
    const abort = () => { aborted = true; child.kill(); };
    const started = Date.now();
    const timer = typeof timeout === 'function'
      ? setInterval(() => { if (Date.now() - started >= timeout()) { timedOut = true; child.kill(); } }, 250)
      : setTimeout(() => { timedOut = true; child.kill(); }, timeout);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    child.once('error', e => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(e); });
    child.once('close', code => { clearTimeout(timer); signal?.removeEventListener('abort', abort); resolve({ code, timedOut, aborted, stdout: Buffer.concat(chunks.stdout).toString('utf8'), stderr: Buffer.concat(chunks.stderr).toString('utf8'), truncated: sizes.stdout > maxBytes || sizes.stderr > maxBytes }); });
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}

export const docker = (args, { host = process.env.DOCKER_HOST, ...options } = {}) => command('docker', [...(host ? ['--host', host] : []), ...args], options);

export async function checked(args, options) { const r = await docker(args, options); if (r.code !== 0 || r.timedOut || r.aborted || r.truncated) throw new Error(`docker ${args[0]} failed: ${r.stderr.slice(-2000)}`); return r.stdout.trim(); }

export async function createContainer(name, image, { cpus = 2, memoryMiB = 4096 } = {}) {
  return checked(['run', '-d', '--pull', 'never', '--name', name, '--network', 'none', '--cpus', String(cpus), '--memory', `${memoryMiB}m`, '--memory-swap', `${memoryMiB}m`, '--pids-limit', '256', image, 'sleep', 'infinity']);
}
