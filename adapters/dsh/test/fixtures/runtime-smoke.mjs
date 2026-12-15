import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setImmediate } from 'node:timers/promises';
import { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm';
import configure, { RECALL_USAGE } from '../../examples/recollection/setup.mjs';
import checkEnabled from '../../examples/recollection/check-enabled.mjs';
import { createRuntime } from '../../construction/runtime.mjs';
import { terminalTool } from '../../construction/terminal.mjs';
import { checkpointWriter } from '../../construction/checkpoint.mjs';

const text = value => ({ type: 'text', text: value });
const user = value => createUserMessage({ source: { kind: 'user' }, content: [text(value)] });
const secret = 'fixture-crane-4729';

async function seed(ctx, cwd) {
  const session = ctx.sessions.prepare('runtime-fixture', { meta: { cwd, delegationDepth: 0 } });
  const append = (type, data, intent) => session.append(type, data, intent);
  append('turn/start', { turn: 1 });
  append('step/start', { turn: 1, step: 1 });
  append('system/message', { turn: 1, step: 1, message: { id: 'fixture-system', role: 'system', source: { kind: 'system-prompt' },
    content: [] } }, { surfaceOp: 'append' });
  const original = append('user/message', { ...user(`The synthetic project's recall token is ${secret}.`), id: 'fixture-original' }, { surfaceOp: 'append' });
  append('step/end', { turn: 1, step: 1 });
  append('turn/end', { turn: 1, reason: { kind: 'completed' } });
  const compactionId = 'fixture-compaction';
  const start = append('compaction/start', { compactionId, turn: null });
  const summary = append('compaction/summary', { compactionId, summary: [text('A token was discussed.')], provider: 'fixture', model: 'fixture',
    shadowedRange: { start: original.seq, end: original.seq }, shadowedSeqs: [original.seq], shadowedTokenCount: 20 });
  append('user/message', { id: 'fixture-summary', role: 'user', source: { kind: 'compact-checkpoint', compactionId }, content: [text('A token was discussed.')] },
    { surfaceOp: { op: 'replace', startSeq: original.seq, endSeq: original.seq }, sourceEventSeqs: [start.seq, summary.seq, original.seq] });
  append('compaction/end', { compactionId, turn: null });
  const writer = await ctx.sessionPersistence.create(session.header);
  try { await writer.append(session.snapshotEvents()); await writer.flush(); } finally { await writer.close(); }
}

function* emit(block) {
  yield { type: 'block-start', index: 0, blockType: block.type };
  yield block.type === 'text' ? { type: 'text-delta', index: 0, text: block.text }
    : { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments };
  yield { type: 'block-end', index: 0, block };
  yield { type: 'finish', reason: { kind: block.type === 'text' ? 'stop' : 'tool-calls' } };
}

// Only provider responses are scripted; DSH dispatch, storage and plugin calls are real.
export async function runtimeSmoke({ root, container, cwd = '/tmp', reopen = false }) {
  const runtime = await createRuntime({ root, configure }), { ctx } = runtime;
  let handle, step = 0;
  const requests = [], results = [];
  class Script extends LlmAdapter {
    async resolveModel(provider, id) { return { provider, id, name: id, context: { contextWindow: 131072 }, systemPromptUpdate: 'in-history', toolUpdate: 'addition-only' }; }
    async *stream(options) {
      assert.equal(options.provider, 'evaluation-fixture');
      assert.notEqual(options.purpose, 'compaction', 'No generated summary is permitted');
      const current = step++;
      requests.push({ tools: options.tools.map(t => t.name), messages: options.messages.length });
      assert.deepEqual(requests.at(-1).tools.slice().sort(), ['recall_read', 'recall_search', 'terminal']);
      assert.ok(options.messages.some(m => m.content.some(b => b.text?.includes(RECALL_USAGE))), 'Recall guidance reaches the provider');
      if (current === 0 && !reopen) assert.ok(!JSON.stringify(options.messages).includes(secret), 'Compacted token leaked before retrieval');
      if (current > 0) {
        const message = options.messages.findLast(m => m.role === 'tool');
        assert.ok(message, 'Tool result must reach the next provider request');
        assert.equal(message.isError, false, JSON.stringify(message.content));
        const result = JSON.parse(message.content.filter(b => b.type === 'text').map(b => b.text).join('\n'));
        results.push({ call: message.toolCallId, isError: message.isError, result });
      }
      const call = (name, args) => emit({ type: 'tool-call', id: `fixture-${reopen ? 'reopen-' : ''}${current}`, name, arguments: JSON.stringify(args) });
      if (current === 0) { yield* call('recall_search', { action: 'search', mode: 'literal', patterns: ['recall token'], roles: ['user'], order: 'oldest' }); return; }
      if (current === 1) {
        assert.equal(results.at(-1).result.status, 'ok');
        const ref = results.at(-1).result.items[0].ref; assert.ok(ref);
        yield* call('recall_read', { action: 'read', ref }); return;
      }
      if (current === 2) {
        assert.equal(results.at(-1).result.status, 'ok'); assert.ok(JSON.stringify(results.at(-1).result).includes(secret));
        yield* call('terminal', { command: "printf 'fixture-terminal-ok'", timeout_seconds: 5 }); return;
      }
      if (current === 3) {
        assert.equal(results.at(-1).result.stdout, 'fixture-terminal-ok');
        yield* call('terminal', { command: "printf 'fixture-error' >&2; exit 7", timeout_seconds: 5 }); return;
      }
      if (current === 4) {
        assert.equal(results.at(-1).result.exitCode, 7); assert.equal(results.at(-1).result.stderr, 'fixture-error');
        yield* call('terminal', { command: 'sleep 30 & echo $! > fixture-background.pid; sleep 30', timeout_seconds: 1 }); return;
      }
      if (current === 5) {
        assert.equal(results.at(-1).result.timedOut, true);
        yield* call('terminal', { command: "pid=$(cat fixture-background.pid); state=$(ps -o stat= -p $pid); case \"$state\" in ''|Z*) printf 'fixture-reaped';; *) exit 8;; esac", timeout_seconds: 5 }); return;
      }
      assert.equal(current, 6); assert.equal(results.at(-1).result.stdout, 'fixture-reaped');
      yield* emit(text('Synthetic runtime wiring verified.'));
    }
  }
  try {
    assert.equal((await checkEnabled({ runtime: { ctx }, signal: new AbortController().signal })).status, 'passed');
    ctx.llm.registerAdapter(['evaluation-fixture'], new Script());
    ctx.tools.register(terminalTool(container, { cwd, defaultTimeout: 5, maxTimeout: 5 }));
    if (!reopen) await seed(ctx, root);
    await setImmediate();
    handle = await ctx.agents.resume({ resumeSessionId: 'runtime-fixture', agentOptions: { provider: 'evaluation-fixture', model: 'scripted' },
      setup(scope) { scope.tools.restrict({ allow: ['terminal', 'recall_search', 'recall_read'] }); } });
    handle.agent.followup(user('Recover the earlier token and exercise the terminal fixture.'));
    await handle.agent.whenIdle();
    assert.equal(step, 7, JSON.stringify(handle.agent.session.snapshotEvents().slice(-3)));
    assert.equal(await ctx.sessions.flush(handle.agent.session), true);
    const events = handle.agent.session.snapshotEvents();
    const calls = events.filter(e => e.type === 'tool/call' && e.data.callId.startsWith(reopen ? 'fixture-reopen-' : 'fixture-'));
    assert.equal(calls.length, 6);
    const report = { fixture: true, realModelRequests: 0, requests, results, persisted: true, reopened: reopen,
      versions: Object.fromEntries(await Promise.all(['@deepseek-ai/cordis', '@deepseek-ai/dsh-agent-loop'].map(async name => [name, JSON.parse(await readFile(new URL(import.meta.resolve(`${name}/package.json`)))).version]))) };
    await checkpointWriter(join(root, reopen ? 'reopened.json' : 'result.json'))(report);
    return report;
  } finally { await handle?.dispose(); await runtime.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [root, container, mode] = process.argv.slice(2);
  assert.ok(root && container && (!mode || mode === '--reopen'), 'Usage: runtime-smoke.mjs ABSOLUTE_ROOT CONTAINER [--reopen]');
  const report = await runtimeSmoke({ root: resolve(root), container, reopen: mode === '--reopen' });
  console.log(JSON.stringify({ passed: true, requests: report.requests.length, tools: report.results.length, reopened: report.reopened }));
}
