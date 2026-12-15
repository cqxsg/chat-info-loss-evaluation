import { docker } from './docker.mjs';
import { defineTool } from '@deepseek-ai/dsh-tools';

// The host never interprets model command text. Python receives JSON over stdin;
// Bash only runs inside the fixed container, without host mounts or credentials.
const WRAPPER = String.raw`import sys,json,subprocess,os,signal,threading
v=json.load(sys.stdin)
p=subprocess.Popen(['bash','-lc',v['command']],cwd=v['cwd'],stdout=subprocess.PIPE,stderr=subprocess.PIPE,start_new_session=True)
buffers=[bytearray(),bytearray()]; sizes=[0,0]
def drain(stream,i):
    while True:
        b=stream.read(8192)
        if not b: break
        sizes[i]+=len(b)
        buffers[i].extend(b[:max(0,32768-len(buffers[i]))])
threads=[threading.Thread(target=drain,args=(p.stdout,0)),threading.Thread(target=drain,args=(p.stderr,1))]
for t in threads: t.start()
timed_out=False
try: p.wait(timeout=v['timeout'])
except subprocess.TimeoutExpired: timed_out=True
# Reap descendants, including background commands which keep output pipes open.
try: os.killpg(p.pid,signal.SIGKILL)
except ProcessLookupError: pass
p.wait()
for t in threads: t.join()
print(json.dumps(dict(exitCode=p.returncode,stdout=buffers[0].decode('utf8','replace'),stderr=buffers[1].decode('utf8','replace'),timedOut=timed_out,truncated=any(s>32768 for s in sizes),outputBytes=sum(sizes))))
`;
export async function terminal(container, command, { timeout = 120, signal, cwd = '/app' } = {}) {
  let stopping;
  const stop = () => { stopping ??= docker(['kill', container], { timeout: 10000 }).catch(() => undefined); };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    if (signal?.aborted) throw new Error('terminal_cancelled');
    const r = await docker(['exec', '-i', container, 'python3', '-c', WRAPPER], { input: JSON.stringify({ command, timeout, cwd }), timeout: (timeout + 15) * 1000, signal });
    if (r.aborted || r.timedOut) { await docker(['kill', container]); throw new Error(r.aborted ? 'terminal_cancelled' : 'terminal_transport_timeout'); }
    if (r.code !== 0) throw new Error(`terminal_transport_error: ${r.stderr.slice(-1000)}`);
    return JSON.parse(r.stdout);
  } finally { signal?.removeEventListener('abort', stop); await stopping; }
}
export function terminalTool(container, { cwd = '/app', defaultTimeout = 120, maxTimeout = 120 } = {}) {
  if (!cwd.startsWith('/') || !Number.isInteger(defaultTimeout) || !Number.isInteger(maxTimeout) || defaultTimeout < 1 || maxTimeout < defaultTimeout || maxTimeout > 900) throw new Error('invalid_terminal_configuration');
  return defineTool({ name: 'terminal', description: `Execute a Bash command in the Linux task container. Working directory is ${cwd} on every call. Read, search, edit files and run programs using this tool. State in files persists; shell variables and cd do not. No internet. Output is capped at 64 KiB; narrow large reads. Background processes are stopped when a command finishes.`,
    parameters: { command: { type: 'string', required: true, description: 'Bash command to execute.' }, timeout_seconds: { type: 'integer', description: `Command timeout in seconds, 1 to ${maxTimeout}; default ${defaultTimeout}.` } },
    timeoutMs: (maxTimeout + 20) * 1000,
    output: { schema: { type: 'object', additionalProperties: false, properties: { exitCode: { type: 'integer', required: true }, stdout: { type: 'string', required: true }, stderr: { type: 'string', required: true }, timedOut: { type: 'boolean', required: true }, truncated: { type: 'boolean', required: true }, outputBytes: { type: 'integer', required: true } } }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    isConcurrencySafe: () => false,
    execute: (args, exec) => {
      if (Buffer.byteLength(args.command) > 65536) throw new Error('command_too_large');
      const timeout = args.timeout_seconds ?? defaultTimeout;
      if (!Number.isInteger(timeout) || timeout < 1 || timeout > maxTimeout) throw new Error('invalid_timeout');
      return terminal(container, args.command, { timeout, signal: exec.signal, cwd });
    },
  });
}
