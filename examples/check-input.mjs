import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

let input = ''; for await (const chunk of process.stdin) input += chunk;
const context = JSON.parse(input);
const probe = JSON.parse(await readFile(join(context.input_dir, 'probe.json'), 'utf8'));
console.log(JSON.stringify({ status: probe.question.trim() ? 'passed' : 'failed',
  message: probe.question.trim() ? 'Question is readable' : 'Question is empty', evidence: ['input/probe.json'] }));
