// Synthetic protocol example for any harness; it does not measure recall quality.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
let input = ''; for await (const chunk of process.stdin) input += chunk;
const context = JSON.parse(input), recipe = JSON.parse(await readFile(join(context.input_dir, 'construction.json'), 'utf8'));
const messages = [];
for (let turn = 1; turn <= recipe.target_turns; turn++) {
  messages.push({ role: 'user', content: turn === 1 ? recipe.instruction
    : recipe.simulator?.stages.find(s => s.targetTurn === turn)?.commonMessage ?? `Synthetic follow-up ${turn}.` });
  messages.push({ role: 'assistant', content: `Synthetic response ${turn}.` });
}
await writeFile(join(context.output_dir, 'result.json'), JSON.stringify({ history_id: context.history_id,
  kind: 'synthetic-construction-fixture', messages }, null, 2));
