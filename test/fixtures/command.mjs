import { spawn } from 'node:child_process';
import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

let input = ''; for await (const chunk of process.stdin) input += chunk;
const c = JSON.parse(input), mode = c.parameters.mode ?? (c.stage ? 'passed' : 'result');
await appendFile(join(c.output_dir, 'trace.jsonl'), JSON.stringify({ stage: c.stage ?? 'executor', status: c.run.status }) + '\n');
if (mode === 'hang') {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true, stdio: 'ignore' });
  await writeFile(join(c.output_dir, 'pids.json'), JSON.stringify([process.pid, child.pid]));
  setInterval(() => {}, 1000);
} else if (mode === 'throw') {
  throw new Error('fixture script error');
} else if (mode === 'malformed') {
  console.log('not a JSON check result');
} else if (c.stage) {
  console.log(JSON.stringify({ status: mode, message: 'fixture check', evidence: ['output/trace.jsonl'] }));
} else {
  if (mode !== 'missing') await writeFile(join(c.output_dir, 'result.json'), JSON.stringify({ answer: 'fixture answer',
    condition: c.condition, metadata: c.metadata, parameters: c.parameters, input_dir: c.input_dir }));
  console.log('fixture stdout'); console.error('fixture stderr');
  if (mode === 'nonzero') process.exitCode = 7;
}
