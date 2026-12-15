import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRuntime } from './runtime.mjs';
import { openSession } from './session.mjs';
import { createSimulator } from './simulator.mjs';
import { observe, publicEvents } from './observe.mjs';
import { terminalTool } from './terminal.mjs';
import { workspaceState } from './workspace.mjs';
import { restoreWorkspace } from '../execution/workspace.mjs';
import { digest, fileDigest, files, jsonBytes, localPath, readJson } from '../../../tools/common.mjs';
import { moduleUrl } from '../../../tools/hooks.mjs';
export const stages = ['after_start', 'before_request'];

export async function prepare(context) {
  let resume;
  try { resume = await readJson(join(context.input_dir, 'resume.json')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!resume) return { kind: 'dsh-construction', resumed: false };
  const parent = join(resume.parent, 'output'), state = await readJson(join(parent, 'resume-state.json'));
  assert.equal(state.resumable, true, state.reason ?? 'Parent does not end at a resumable boundary');
  const run = await readJson(join(resume.parent, 'run.json'));
  assert.equal(run.cleanup?.completed, true, 'Parent runtime has not completed cleanup');
  assert.equal(state.recipe_sha256, digest(await readFile(join(context.input_dir, 'construction.json'))), 'Resume recipe changed');
  const required = new Set(['native.json', 'result.json']);
  for (const item of state.files) {
    assert.ok(['native.json', 'result.json', 'simulator.json'].includes(item.path)
      || /^simulator-stream-\d+\.jsonl$/.test(item.path) || item.path.startsWith('workspace-state/') || item.path.startsWith('custom-state/'), 'Unexpected continuation artifact');
    const source = await localPath(parent, item.path);
    assert.equal(await fileDigest(source), item.sha256, `Changed parent artifact: ${item.path}`);
    required.delete(item.path);
  }
  assert.equal(required.size, 0, 'Incomplete continuation state');
  const destination = join(context.input_dir, 'parent'); await mkdir(destination);
  for (const item of state.files) {
    const target = await localPath(destination, item.path); await mkdir(dirname(target), { recursive: true });
    await copyFile(await localPath(parent, item.path), target);
  }
  await writeFile(join(destination, 'resume-state.json'), jsonBytes(state), { flag: 'wx' });
  return { kind: 'dsh-construction', resumed: true, parent_run_id: run.run_id, files: state.files.length };
}

export async function start(context, { signal, checkpoint }) {
  const recipe = await readJson(join(context.input_dir, 'construction.json')), options = context.parameters;
  const parent = join(context.input_dir, 'parent');
  let prior;
  try { prior = await readJson(join(parent, 'resume-state.json')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const root = join(context.output_dir, 'dsh'), cwd = join(root, 'cwd'); await mkdir(cwd, { recursive: true });
  const simulator = { ...recipe.simulator?.config, ...options.simulator };
  const spec = { mode: options.mode ?? 'configured', directory: context.output_dir, cwd,
    sessionId: prior?.session_id ?? `construction-${context.run_id}`, instruction: recipe.instruction, targetTurns: recipe.target_turns,
    model: options.agent ?? recipe.agent, limits: { ...recipe.limits, ...options.limits },
    simulatorBudget: Object.fromEntries(['inputTokens', 'outputTokens', 'requests', 'requestMs'].filter(k => simulator[k] !== undefined).map(k => [k, simulator[k]])),
    output: join(context.output_dir, 'result.json'), eventsOutput: join(context.output_dir, 'events.json'),
    ...(prior ? { resume: { kind: 'main', parentDirectory: parent, afterTurn: prior.after_turn, eventCount: prior.event_count, eventsSha256: prior.events_sha256 } } : {}) };
  assert.ok(Number.isSafeInteger(spec.limits.turns) && spec.limits.turns > 0);
  for (const key of ['wallMs', 'agentRequests', 'compactionRequests', 'inputTokens', 'outputTokens']) assert.ok(Number.isSafeInteger(spec.limits[key]) && spec.limits[key] > 0, `Invalid limit: ${key}`);
  let workspace, kernel, session, closed = false, settled = false;
  const close = async () => {
    if (closed) return; closed = true;
    const errors = [];
    for (const action of [() => session?.close(), () => kernel?.close(), () => workspace?.close()]) {
      try { await action(); } catch (error) { errors.push(error); }
    }
    await writeFile(join(context.output_dir, 'cleanup.json'), jsonBytes({ completed: !errors.length,
      errors: errors.map(e => e.message), ...(workspace ? { container: workspace.container } : {}) }));
    if (errors.length) throw new AggregateError(errors, 'Construction cleanup failed');
  };
  try {
    if (prior?.workspace) assert.ok(options.workspace, 'Resumed construction requires its saved workspace');
    if (options.workspace) {
      workspace = await restoreWorkspace(options.workspace, context, signal, { historyId: recipe.history_id, purpose: 'baseline' });
      if (prior) {
        assert.equal(prior.workspace, true, 'Cannot introduce a workspace into an existing conversation');
        await workspaceState('restore', join(parent, 'workspace-state'), workspace, options.workspace, context, recipe.task_id, signal);
      }
    }
    const setup = options.setup ? await import(moduleUrl(options.setup, context.config_dir)) : null;
    kernel = await createRuntime({ root, prompt: options.prompt, signal, configure: async services => {
      if (workspace) services.ctx.tools.register(terminalTool(workspace.container, { cwd: workspace.cwd, defaultTimeout: 300, maxTimeout: 900, ...options.terminal }));
      return setup?.default({ ...services, context, workspace });
    } });
    const custom = kernel.configured ?? {};
    if (prior) {
      const native = await readJson(join(parent, 'native.json'));
      assert.equal(digest(JSON.stringify(native.events)), prior.events_sha256);
      assert.equal(native.header.id, spec.sessionId);
      const writer = await kernel.ctx.sessionPersistence.create({ ...native.header, cwd });
      try { await writer.append(native.events); await writer.flush(); } finally { await writer.close(); }
      for (const name of await files(parent)) if (/^simulator-stream-\d+\.jsonl$/.test(name)) await copyFile(join(parent, name), join(context.output_dir, name));
    }
    session = await openSession(spec, { kernel, signal, checkpoint, configure: async () => ({
      agent: options.agent ?? custom.agent ?? spec.model,
      agentSetup(scope) {
        if (options.tools) scope.tools.restrict({ allow: options.tools });
        if (workspace) scope.systemPrompt.context({ name: 'construction-workspace', order: 0, interpolate: false, required: true,
          text: `Linux task container. Working directory: ${workspace.cwd}. Use terminal for task files. Files persist across turns. Internet is unavailable.` });
        custom.agentSetup?.(scope);
      },
      createDecider: custom.createDecider ?? (runtime => recipe.target_turns === 1
        ? async () => { throw new Error('Single-turn construction has no follow-up'); }
        : createSimulator({ ctx: runtime.ctx, spec, materials: recipe.simulator, config: simulator,
          signal: runtime.signal, budgets: runtime.budgets, checkpoint: runtime.checkpoint })),
      observe: custom.observe ?? (runtime => workspace
        ? observe({ ...runtime, container: workspace.container, cwd: workspace.cwd, baseCommit: recipe.workspace.base_commit })
        : { turn: runtime.turn, ...publicEvents(runtime.events, runtime.turn) }),
      dispatch: custom.dispatch, finish: custom.finish, close: custom.close, sessionReady: custom.sessionReady,
    }) });
    session.runtime.workspace = workspace;
    return { runtime: session.runtime, run: session.run, close, async settle() {
      if (settled) return; settled = true; await session.settle();
      // Capture after all model/tool activity has stopped, even on cancellation.
      if (workspace) await workspaceState('capture', join(context.output_dir, 'workspace-state'), workspace, options.workspace, context, recipe.task_id);
      const native = await readJson(join(context.output_dir, 'native.json')), trace = session.runtime.trace;
      let simulatorTrace;
      try { simulatorTrace = await readJson(join(context.output_dir, 'simulator.json')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      const turns = trace.controller?.turns ?? [], decisions = trace.controller?.decisions ?? [];
      const resumable = turns.length > 0 && turns.length < recipe.target_turns && turns.every((t, i) => t.turn === i + 1 && t.finish?.kind === 'stop')
        && decisions.length === turns.length - 1 && !simulatorTrace?.pendingDelivery
        && native.events.at(-1)?.type === 'turn/end' && native.events.at(-1).data.reason.kind === 'completed';
      const paths = (await files(context.output_dir)).filter(path => ['native.json', 'result.json', 'simulator.json'].includes(path)
        || /^simulator-stream-\d+\.jsonl$/.test(path) || path.startsWith('workspace-state/') || path.startsWith('custom-state/'));
      await writeFile(join(context.output_dir, 'resume-state.json'), jsonBytes({ format_version: 1, resumable,
        reason: resumable ? 'Completed partial history; no undelivered proposal' : 'Completed target or unfinished native turn/proposal',
        recipe_sha256: digest(await readFile(join(context.input_dir, 'construction.json'))), session_id: spec.sessionId,
        after_turn: turns.length, event_count: native.events.length, events_sha256: digest(JSON.stringify(native.events)), workspace: !!workspace,
        files: await Promise.all(paths.map(async path => ({ path, sha256: await fileDigest(await localPath(context.output_dir, path)) }))) }));
    } };
  } catch (error) { await close(); throw error; }
}
