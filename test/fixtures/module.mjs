import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { channel } from 'node:diagnostics_channel';
const log = (context, value) => appendFile(join(context.output_dir, 'trace.jsonl'), JSON.stringify(value) + '\n');
export const stages = ['after_start', 'before_request'];
export async function start(context, { checkpoint, signal }) {
  const runtime = { identity: Symbol('custom harness'), calls: 0, live: true };
  await log(context, { stage: 'start' });
  return {
    runtime,
    async run() {
      try {
        channel('recall-evaluation/test/module-running').publish({ mode: context.parameters.mode });
        if (['hang', 'cancel'].includes(context.parameters.mode)) await setTimeout(60000, null, { signal });
        if (context.parameters.mode === 'throw') throw new Error('Module execution error');
        for (let index = 0; index < 2; index++) {
          await checkpoint('before_request', { runtime, data: { index } });
          runtime.calls++; await log(context, { stage: 'provider' });
        }
      } finally {
        await writeFile(join(context.output_dir, 'result.json'), JSON.stringify({ answer: 'custom module', calls: runtime.calls }));
      }
    },
    async close() {
      runtime.live = false; await log(context, { stage: 'close' });
      if (context.parameters.mode === 'cleanup-error') throw new Error('Module cleanup error');
    }
  };
}
export default async function check(context) {
  const { parameters, runtime, signal } = context;
  await log(context, { stage: context.stage, live: runtime?.live, opaque: typeof runtime?.identity === 'symbol', index: context.checkpoint?.index });
  if (parameters.mode === 'hang') await setTimeout(60000, null, { signal });
  if (parameters.mode === 'throw') throw new Error('Module check error');
  if (parameters.mode === 'invalid') return {};
  return { status: parameters.status ?? 'passed', message: 'Custom module check', evidence: ['output/trace.jsonl'] };
}
