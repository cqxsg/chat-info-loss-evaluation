import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runConstruction } from '../../../tools/construct.mjs';
import { digest, files, inside, readJson, readJsonl } from '../../../tools/common.mjs';
const adapter = fileURLToPath(new URL('../', import.meta.url));
export const recipe = { format_version: 1, history_id: 'custom-history', instruction: 'Start the task.', target_turns: 4,
  agent: { provider: 'fixture-agent', model: 'arbitrary-agent', maxTokens: 1000 },
  limits: { turns: 4, wallMs: 60000, agentRequests: 30, compactionRequests: 10, inputTokens: 10000, outputTokens: 10000 },
  simulator: { protocol: 'Write the next user message.', background: 'SIMULATOR-ONLY BACKGROUND', stage_protocol: 'Use only the supplied stage.',
    stages: [{ id: 'initial', targetTurn: 2, commonMessage: 'Remember the early detail.' }, { id: 'revision', targetTurn: 4, commonMessage: 'Now revise the detail.' }],
    config: { provider: 'fixture-simulator', model: 'arbitrary-simulator', retries: 0, requestMs: 3000, historyTurns: 3,
      maxTokens: 1000, inputTokens: 10000, outputTokens: 10000, responseChars: 10000 } } };
async function scratch(t) {
  const root = await mkdtemp(join(tmpdir(), 'recall-construction-')); let seq = 0;
  t.after(async () => { assert.ok(inside(tmpdir(), root)); await rm(root, { recursive: true, force: true }); });
  await writeFile(join(root, 'recipe.json'), JSON.stringify(recipe));
  return { root, async run(parameters = {}, patch = {}, signal) {
    const configPath = join(root, `config-${++seq}.json`), output = join(root, `run-${seq}`);
    await writeFile(configPath, JSON.stringify({ format_version: 1, history_id: recipe.history_id, condition: 'my-method', recipe: './recipe.json',
      executor: { module: join(adapter, 'construction/driver.mjs'), timeout_ms: 10000, parameters: { setup: join(adapter, 'test/fixtures/construction-setup.mjs'), ...parameters } }, ...patch }));
    const run = await runConstruction({ configPath, output, signal });
    return { output, run, checks: await Array.fromAsync(readJsonl(join(output, 'checks.jsonl'))) };
  } };
}
const check = { id: 'internal-config', module: join(adapter, 'test/fixtures/construction-check.mjs'), on_failure: 'stop' };

test('configured construction isolates simulator background and future stages from the agent', async t => {
  const f = await scratch(t), r = await f.run({}, { checks: [{ ...check, stage: 'after_start', parameters: { no_plugin: true } }] });
  assert.equal(r.run.status, 'completed', JSON.stringify(r.run)); assert.equal(r.run.cleanup.completed, true);
  const trace = await readJson(join(r.output, 'output/result.json')), simulator = await readJson(join(r.output, 'output/simulator.json'));
  assert.deepEqual(trace.controller.turns.map(t => t.message), ['Start the task.', 'Remember the early detail.', 'Follow-up 3.', 'Now revise the detail.']);
  assert.ok(trace.requests.every(r => !r.system && !r.messages.some(m => m.role === 'system')));
  assert.ok(!JSON.stringify(trace.requests).includes('SIMULATOR-ONLY BACKGROUND'));
  assert.ok(!JSON.stringify(simulator.requests.slice(0, 2)).includes('Now revise the detail.'));
  assert.deepEqual(simulator.decisions.map(d => d.deliveredTurn), [2, 3, 4]);
  assert.equal(r.checks[0].status, 'passed'); assert.equal((await readJson(join(r.output, 'output/resume-state.json'))).resumable, false);
});
test('construction applies an explicit system prompt to the task model', async t => {
  const f = await scratch(t), personaPrefix = 'Keep track of changes to the task requirements.';
  const r = await f.run({ prompt: { personaPrefix } });
  assert.equal(r.run.status, 'completed', r.run.error);
  const { requests } = await readJson(join(r.output, 'output/result.json'));
  const prompt = requests[0].messages.find(m => m.role === 'system');
  assert.deepEqual(prompt.content, [{ type: 'text', text: personaPrefix }]);
});
test('resume preserves parent bytes, completed messages and simulator streams and sends remaining turns once', async t => {
  const f = await scratch(t), parent = await f.run({ limits: { turns: 2 } });
  assert.equal(parent.run.status, 'failed'); assert.equal(parent.run.cleanup.completed, true);
  assert.equal((await readJson(join(parent.output, 'output/resume-state.json'))).resumable, true);
  const paths = await files(parent.output), hashes = await Promise.all(paths.map(async p => digest(await readFile(join(parent.output, p)))));
  const resumed = await f.run({}, { resume: parent.output });
  assert.equal(resumed.run.status, 'completed', JSON.stringify(resumed.run));
  const before = await readJson(join(parent.output, 'output/result.json')), after = await readJson(join(resumed.output, 'output/result.json'));
  assert.deepEqual(after.requests.slice(0, before.requests.length), before.requests);
  assert.deepEqual(after.controller.turns.slice(0, 2), before.controller.turns);
  assert.equal(after.controller.turns.length, 4); assert.equal(after.resume.prefixVerified, true);
  const sim = await readJson(join(resumed.output, 'output/simulator.json'));
  assert.deepEqual(sim.decisions.map(d => d.deliveredTurn), [2, 3, 4]);
  for (const row of sim.requests) assert.ok((await readFile(join(resumed.output, 'output', row.stream.path))).length);
  assert.deepEqual(await Promise.all(paths.map(async p => digest(await readFile(join(parent.output, p))))), hashes);
  await writeFile(join(parent.output, 'output/native.json'), '{}');
  const corrupt = await f.run({}, { resume: parent.output }); assert.equal(corrupt.run.status, 'failed'); assert.match(corrupt.run.error, /Changed parent/);
});
test('explicit agent and simulator checks obey record/stop without fabricating success', async t => {
  const f = await scratch(t);
  for (const kind of ['agent', 'simulator']) for (const policy of ['record', 'stop']) {
    const r = await f.run({}, { checks: [{ ...check, stage: 'before_request', parameters: { fail_kind: kind }, on_failure: policy }] });
    assert.equal(r.run.status, policy === 'stop' ? 'stopped' : 'completed', JSON.stringify(r.run));
    assert.equal(r.run.cleanup.completed, true); assert.ok(r.checks.some(c => c.status === 'failed'));
    if (policy === 'stop') assert.equal((await readJson(join(r.output, 'output/result.json'))).finishedNormally, false);
  }
});
test('provider errors and cancellation retain partial native turns and refuse unsafe resume', async t => {
  const f = await scratch(t);
  for (const cancelled of [false, true]) {
    const controller = new AbortController();
    const timer = cancelled ? setTimeout(() => controller.abort(), 600) : null;
    const r = await f.run(cancelled ? { wait_turn: 1 } : { fail_turn: 2 }, {}, controller.signal); clearTimeout(timer);
    assert.equal(r.run.status, cancelled ? 'interrupted' : 'failed'); assert.equal(r.run.cleanup.completed, true);
    assert.equal((await readJson(join(r.output, 'output/resume-state.json'))).resumable, false);
    const resume = await f.run({}, { resume: r.output }); assert.equal(resume.run.status, 'failed');
  }
});

test('single-turn construction needs no simulator and a custom decider can resume its own state', async t => {
  const f = await scratch(t), custom = structuredClone(recipe); delete custom.simulator;
  await writeFile(join(f.root, 'recipe.json'), JSON.stringify({ ...custom, target_turns: 1 }));
  const single = await f.run(); assert.equal(single.run.status, 'completed', JSON.stringify(single.run));
  await writeFile(join(f.root, 'recipe.json'), JSON.stringify(custom));
  const parent = await f.run({ custom_decider: true, limits: { turns: 2 } });
  assert.equal((await readJson(join(parent.output, 'output/resume-state.json'))).resumable, true);
  const resumed = await f.run({ custom_decider: true }, { resume: parent.output });
  assert.equal(resumed.run.status, 'completed', JSON.stringify(resumed.run));
  assert.equal(await readJson(join(resumed.output, 'output/custom-state/counter.json')), 3);
});
