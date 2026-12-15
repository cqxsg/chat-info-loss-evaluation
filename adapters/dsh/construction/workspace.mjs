import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand } from '../../../tools/process.mjs';
export async function workspaceState(action, state, workspace, options, context, task, signal) {
  const log = action === 'restore' ? 'workspace-resume' : 'workspace-capture';
  const result = await runCommand({ command: [options.python ?? 'python',
    fileURLToPath(new URL('../../../environments/live_workspace.py', import.meta.url)), action,
    '--root', resolve(context.config_dir, options.root), '--task', task,
    '--container', workspace.container, '--image', workspace.image, '--state', state] },
    { cwd: context.config_dir, context: {}, signal, timeoutMs: options.timeout_ms ?? 600000,
      stdout: join(context.output_dir, `${log}.stdout.log`), stderr: join(context.output_dir, `${log}.stderr.log`) });
  assert.equal(result.status, 'completed', `Workspace ${action} failed; see ${log}.stderr.log`);
}
