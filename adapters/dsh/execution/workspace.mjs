import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson } from '../../../tools/common.mjs';
import { docker } from '../construction/docker.mjs';
import { runCommand } from '../../../tools/process.mjs';

export async function restoreWorkspace(options, context, signal, selection) {
  const root = resolve(context.config_dir, options.root);
  const cases = await readJson(join(root, 'cases.json'));
  const probe = selection ? { history_id: selection.historyId, selection: {} } : await readJson(join(context.input_dir, 'probe.json'));
  const matches = Object.values(cases).filter(c => c.bindings.history === probe.history_id);
  assert.equal(matches.length, 1, 'Workspace preparation must contain this history binding');
  const selected = matches[0], condition = probe.selection.condition ?? 'off';
  const purpose = selection?.purpose ?? `question-${condition}`;
  const name = `recall-evaluation-${randomUUID()}`;
  const existing = await docker(['inspect', name]);
  assert.ok(existing.code !== 0 && /No such (object|container)/i.test(existing.stderr), 'Docker must be available and the task container name unused');
  const close = async () => {
    await docker(['rm', '-f', name]);
    const remaining = await docker(['inspect', name]);
    assert.ok(remaining.code !== 0 && /No such (object|container)/i.test(remaining.stderr), 'Could not confirm task container removal');
  };
  try {
    const script = fileURLToPath(new URL('../../../environments/portable_restore.py', import.meta.url));
    const stdout = join(context.output_dir, 'workspace-restore.stdout.log'), stderr = join(context.output_dir, 'workspace-restore.stderr.log');
    const result = await runCommand({ command: [options.python ?? 'python', script, selected.task, '--root', root,
      '--purpose', purpose, '--container-name', name, ...(options.offline ? ['--offline'] : [])] },
      { cwd: context.config_dir, context: {}, stdout, stderr, timeoutMs: options.timeout_ms ?? 600000, signal });
    assert.ok(result.status === 'completed', 'Task workspace restoration failed; see workspace-restore.stderr.log');
    const receipt = JSON.parse((await readFile(stdout, 'utf8')).trim().split(/\r?\n/).at(-1));
    assert.equal(receipt.container, name); assert.equal(receipt.source, purpose === 'baseline' ? selected.bindings.taskBaseline : selected.bindings.question[condition]);
    await writeFile(join(context.output_dir, 'workspace.json'), JSON.stringify(receipt, null, 2) + '\n');
    return { ...receipt, close };
  } catch (error) {
    try { await close(); }
    catch (cleanup) { throw new AggregateError([error, cleanup], `${error.message}; cleanup: ${cleanup.message}`); }
    throw error;
  }
}
