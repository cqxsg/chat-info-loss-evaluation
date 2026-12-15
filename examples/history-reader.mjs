// A deterministic consumer of the command protocol, not an answer-quality evaluator.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

let input = ''; for await (const chunk of process.stdin) input += chunk;
const context = JSON.parse(input);
const probe = JSON.parse(await readFile(join(context.input_dir, 'probe.json'), 'utf8'));
const history = (await readFile(join(context.input_dir, 'history.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
const query = String(context.parameters.search_text ?? '').toLowerCase();
const matches = history.filter(e => (e.content ?? []).some(b => b.type === 'text' && b.text.toLowerCase().includes(query)));
await writeFile(join(context.output_dir, 'result.json'), JSON.stringify({
  kind: 'interface-example', question: probe.question, condition: context.condition,
  event_count: history.length, matched_event_ids: matches.map(e => e.event_id)
}, null, 2) + '\n');
console.log(`Read ${history.length} events; found ${matches.length} matching events.`);
