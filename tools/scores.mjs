import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogAt, readListed } from './load.mjs';
export async function scoreRows(root) {
  const catalog = await catalogAt(root), rows = [];
  for (const path of catalog.runs) {
    const run = await readListed(root, catalog, path, 'run');
    const scores = await readListed(root, catalog, run.scores, 'scores');
    const labels = {};
    for (const c of scores.criteria) labels[c.label] = (labels[c.label] ?? 0) + 1;
    rows.push({ probe_id: run.probe_id, condition: run.condition, labels });
  }
  return rows;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await scoreRows(resolve(process.argv[2] ?? dirname(fileURLToPath(new URL('../catalog.json', import.meta.url))))), null, 2));
}
