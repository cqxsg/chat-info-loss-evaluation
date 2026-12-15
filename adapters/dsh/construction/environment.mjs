import { mkdir, mkdtemp } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

// A clean process environment is configuration isolation, not a filesystem sandbox.
export async function createRunEnvironment(parent, { persistent = false, source = process.env } = {}) {
  if (!isAbsolute(parent)) throw new Error('Run parent must be absolute');
  await mkdir(parent, { recursive: true });
  const root = persistent ? parent : await mkdtemp(join(parent, 'run-'));
  const home = join(root, 'dsh-home'), agents = join(root, 'agents-home'), cwd = join(root, 'workspace');
  await Promise.all([home, agents, cwd].map(path => mkdir(path, { recursive: true })));
  const allowed = new Set(['path', 'pathext', 'systemroot', 'windir', 'comspec', 'temp', 'tmp', 'lang', 'lc_all']);
  const env = Object.fromEntries(Object.entries(source).filter(([key]) => allowed.has(key.toLowerCase())));
  Object.assign(env, { DSH_HOME: home, DSH_AGENTS_HOME: agents, DSH_TELEMETRY_DISABLED: '1', NO_COLOR: '1' });
  return { root, home, agents, cwd, env };
}
