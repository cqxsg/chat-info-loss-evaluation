import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateRecipe } from '../tools/construct.mjs';
import { inside } from '../tools/common.mjs';
test('construction works outside the repository with a user command and no DSH or plugin', async t => {
  const root = await mkdtemp(join(tmpdir(), 'generic-construction-'));
  t.after(async () => { assert.ok(inside(tmpdir(), root)); await rm(root, { recursive: true, force: true }); });
  const source = fileURLToPath(new URL('../', import.meta.url));
  await cp(join(source, 'tools'), join(root, 'candidate/tools'), { recursive: true });
  await cp(join(source, 'examples/construct-command.mjs'), join(root, 'construct.mjs'));
  const recipe = { format_version: 1, history_id: 'any-task', instruction: 'Custom task', target_turns: 2 };
  await writeFile(join(root, 'recipe.json'), JSON.stringify(recipe));
  const configPath = join(root, 'config.json');
  await writeFile(configPath, JSON.stringify({ format_version: 1, history_id: 'any-task', condition: 'my-harness', recipe: './recipe.json',
    executor: { command: [process.execPath, './construct.mjs'] } }));
  const { runConstruction } = await import(pathToFileURL(join(root, 'candidate/tools/construct.mjs')));
  const run = await runConstruction({ configPath, output: join(root, 'result') });
  assert.equal(run.status, 'completed', JSON.stringify(run)); assert.deepEqual(run.check_summary, {});
  const result = JSON.parse(await readFile(join(root, 'result/output/result.json')));
  assert.equal(result.history_id, recipe.history_id); assert.equal(result.messages.length, 4); assert.equal(result.score, undefined);
  assert.throws(() => validateRecipe({ ...recipe, simulator: { stages: [{ targetTurn: 3 }] } }));
});
