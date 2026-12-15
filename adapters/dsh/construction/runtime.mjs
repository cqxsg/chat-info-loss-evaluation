import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import Timer from '@deepseek-ai/cordis-plugin-timer';
import Agents from '@deepseek-ai/dsh-agent';
import AgentLoop from '@deepseek-ai/dsh-agent-loop';
import Llm from '@deepseek-ai/dsh-llm';
import Sessions from '@deepseek-ai/dsh-session';
import Projections from '@deepseek-ai/dsh-session-projection';
import Query from '@deepseek-ai/dsh-session-query';
import Prompt from '@deepseek-ai/dsh-system-prompt';
import Tools from '@deepseek-ai/dsh-tools';
import TokenMeter from '@deepseek-ai/dsh-token-meter';
import FileSystem from '@deepseek-ai/dsh-fs-local';
import * as persistence from '@deepseek-ai/dsh-session-persistence-jsonl';
import storage from '@deepseek-ai/dsh-storage';
import * as storageJson from '@deepseek-ai/dsh-storage-json';
import * as storageDomain from '@deepseek-ai/dsh-storage-domain';
import * as timeoutPolicy from '@deepseek-ai/dsh-tool-call-timeout-policy';

// Explicit composition: no profile loader, user configuration or model credentials.
// The caller owns the directory and any providers, agents and tool registrations.
export async function createRuntime({ root, configure, prompt = {}, signal }) {
  assert.ok(isAbsolute(root), 'Runtime root must be absolute');
  await mkdir(root, { recursive: true });
  const ctx = new Context(), forks = [];
  const mount = async (plugin, config) => { signal?.throwIfAborted(); const fork = ctx.plugin(plugin, config); forks.push(fork); await fork.await(); signal?.throwIfAborted(); return fork; };
  const close = async () => {
    const errors = [];
    for (const fork of forks.splice(0).reverse()) { try { await fork.dispose(); } catch (error) { errors.push(error); } }
    if (errors.length) throw new AggregateError(errors, 'DSH runtime cleanup failed');
  };
  try {
    await mount(Timer);
    await mount(Llm);
    await mount(Sessions);
    await mount(Projections);
    await mount(Prompt, { includeHarnessIdentity: false, includeRuntimeContext: false, ...prompt });
    await mount(Tools);
    await mount(Agents);
    await mount(persistence, { root: join(root, 'sessions'), compression: 'none' });
    await mount(Query);
    await mount(TokenMeter);
    await mount(FileSystem);
    await mount(storage);
    await mount(storageJson, { root: join(root, 'storages') });
    await mount(storageDomain, { backend: 'json' });
    await mount(timeoutPolicy);
    await mount(AgentLoop, { agents: [] });
    const configured = await configure?.({ ctx, mount, signal });
    signal?.throwIfAborted();
    return { ctx, close, configured };
  } catch (error) { await close(); throw error; }
}
