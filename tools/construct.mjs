import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, inside, jsonBytes, readJson } from './common.mjs';
import { runConfigured } from './run.mjs';

export function validateRecipe(recipe) {
  assert.equal(recipe.format_version, 1);
  assert.ok(typeof recipe.history_id === 'string' && recipe.history_id);
  assert.ok(typeof recipe.instruction === 'string' && recipe.instruction.trim());
  assert.ok(Number.isSafeInteger(recipe.target_turns) && recipe.target_turns > 0);
  const turns = new Set();
  for (const stage of recipe.simulator?.stages ?? []) {
    assert.ok(Number.isSafeInteger(stage.targetTurn) && stage.targetTurn > 1 && stage.targetTurn <= recipe.target_turns);
    assert.ok(!turns.has(stage.targetTurn), 'Only one scheduled stage per turn'); turns.add(stage.targetTurn);
  }
  return recipe;
}
export async function runConstruction({ configPath, output, signal }) {
  return runConfigured({ configPath, output, signal, construction: true,
    dataset: fileURLToPath(new URL('../', import.meta.url)),
    prepare: async ({ config, base, input }) => {
      const path = resolve(base, config.recipe), recipe = validateRecipe(await readJson(path));
      assert.equal(recipe.history_id, config.history_id, 'Construction recipe identity mismatch');
      const bytes = jsonBytes(recipe);
      await mkdir(input); await writeFile(join(input, 'construction.json'), bytes, { flag: 'wx' });
      if (config.resume) {
        const parent = resolve(base, config.resume);
        assert.ok(!inside(parent, output) && !inside(output, parent), 'Resume must use a separate new directory');
        await writeFile(join(input, 'resume.json'), jsonBytes({ parent }), { flag: 'wx' });
      }
      return { kind: 'construction', history_id: config.history_id, recipe_sha256: digest(bytes), resumed: !!config.resume };
    } });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [configPath, output] = process.argv.slice(2);
  assert.ok(process.argv.length === 4, 'Usage: node tools/construct.mjs CONFIG NEW_DIRECTORY');
  const controller = new AbortController(), stop = () => controller.abort();
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  try { const run = await runConstruction({ configPath, output, signal: controller.signal }); console.log(JSON.stringify(run)); process.exitCode = run.exit_code; }
  finally { process.off('SIGINT', stop); process.off('SIGTERM', stop); }
}
