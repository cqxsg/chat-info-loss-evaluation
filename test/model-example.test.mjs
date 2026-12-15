import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { files, jsonBytes, readJson } from '../tools/common.mjs';
import { runEvaluation } from '../tools/run.mjs';
import { fixture } from './fixtures/dataset.mjs';

const example = fileURLToPath(new URL('../examples/model-run.json', import.meta.url));
const executor = fileURLToPath(new URL('../examples/model-executor.mjs', import.meta.url));
const checkModule = fileURLToPath(new URL('./fixtures/module.mjs', import.meta.url));
const reply = { model: 'test-model', choices: [{ message: { role: 'assistant', content: 'The retained context does not contain the label.' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } };

async function setup(t, respond = (_request, response) => response.end(JSON.stringify(reply)), options) {
  const f = await fixture(options), requests = [];
  const server = createServer(async (request, response) => {
    let text = ''; for await (const chunk of request) text += chunk;
    const entry = { path: request.url, method: request.method, authorization: request.headers.authorization, body: JSON.parse(text) };
    requests.push(entry);
    response.setHeader('Content-Type', 'application/json');
    respond(entry, response);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const prefix = `RECALL_EXAMPLE_${randomUUID().replaceAll('-', '')}`;
  process.env[`${prefix}_API_URL`] = `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
  process.env[`${prefix}_MODEL`] = 'test-model';
  t.after(async () => {
    delete process.env[`${prefix}_API_URL`];
    delete process.env[`${prefix}_MODEL`];
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await f.close();
  });
  let serial = 0;
  return { ...f, requests, prefix, async run(change = config => config, signal) {
    const config = await readJson(example);
    config.probe_id = f.probeId;
    config.executor.module = executor;
    config.executor.parameters.api_url_env = `${prefix}_API_URL`;
    config.executor.parameters.model_env = `${prefix}_MODEL`;
    delete config.executor.parameters.api_key_env;
    change(config);
    const configPath = join(f.workspace, `config-${++serial}.json`), output = join(f.workspace, `run-${serial}`);
    await writeFile(configPath, jsonBytes(config));
    const run = await runEvaluation({ dataset: f.root, configPath, output, signal });
    return { run, output };
  } };
}

test('model example reads environment configuration and saves an HTTP response without credentials', async t => {
  const f = await setup(t), before = await f.snapshot();
  const variable = 'RECALL_MODEL_EXAMPLE_TEST_KEY', old = process.env[variable];
  process.env[variable] = 'test-only-model-secret';
  t.after(() => { if (old === undefined) delete process.env[variable]; else process.env[variable] = old; });
  const { run, output } = await f.run(config => { config.executor.parameters.api_key_env = variable; });
  assert.equal(run.status, 'completed'); assert.equal(run.exit_code, 0);
  assert.equal(f.requests.length, 1);
  const sent = f.requests[0];
  assert.equal(sent.path, '/v1/chat/completions'); assert.equal(sent.method, 'POST');
  assert.equal(sent.authorization, 'Bearer test-only-model-secret');
  assert.equal(sent.body.model, 'test-model'); assert.equal(sent.body.stream, false);
  assert.deepEqual(run.input.selection, { kind: 'context' });
  assert.equal(sent.body.messages.length, 1);
  assert.equal(sent.body.messages[0].role, 'user');
  const prompt = sent.body.messages[0].content;
  const question = 'What was the label?';
  assert.equal(prompt.split(question).length, 2, 'Append the question exactly once');
  assert.ok(prompt.endsWith('\n\nQuestion:\n' + question));
  const visible = [{ role: 'assistant', origin: 'assistant', content: [{ type: 'text', text: 'Earlier planning answer' }] }];
  assert.deepEqual(JSON.parse(prompt.split('Context (JSON):\n')[1].split('\n\nQuestion:')[0]), visible);
  assert.deepEqual(await readJson(join(output, 'input/context.json')), { messages: visible });
  assert.doesNotMatch(JSON.stringify(sent.body), /hidden label was blue|FUTURE_SENTINEL|REFERENCE_SENTINEL|ANSWER_SENTINEL|recorded-tool|recorded-model|test-only-model-secret/);
  assert.deepEqual(await readJson(join(output, 'output/request.json')), sent.body);
  assert.deepEqual(await readJson(join(output, 'output/response.json')), reply);
  const result = await readJson(join(output, run.result));
  assert.equal(result.answer, reply.choices[0].message.content);
  assert.equal(result.finish_reason, 'stop'); assert.deepEqual(result.usage, reply.usage);
  for (const path of await files(output)) assert.doesNotMatch(await readFile(join(output, path), 'utf8'), /test-only-model-secret/);
  assert.deepEqual(await f.snapshot(), before);
});

test('text example rejects historical, recorded and attachment-bearing input before any HTTP call', async t => {
  const f = await setup(t, undefined, { visibleAttachment: true });
  for (const input of [{ kind: 'history' }, { kind: 'recorded', condition: 'off' }, { kind: 'context' }]) {
    const { run } = await f.run(config => { config.input = input; });
    assert.equal(run.status, 'failed');
    assert.match(run.error, input.kind === 'context' ? /attachment-capable/ : /requires context input/);
  }
  assert.equal(f.requests.length, 0);
});

test('missing endpoint or model environment values fail before contacting the endpoint', async t => {
  for (const field of ['api_url_env', 'model_env']) await t.test(field, async t => {
    const f = await setup(t), variable = `${f.prefix}_UNSET`;
    const { run } = await f.run(config => { config.executor.parameters[field] = variable; });
    assert.equal(run.status, 'failed'); assert.equal(f.requests.length, 0);
    assert.equal(run.error, `Set the ${variable} environment variable`);
  });
});

test('missing configured credentials fail before contacting the endpoint', async t => {
  const f = await setup(t), variable = 'RECALL_MODEL_EXAMPLE_UNSET_KEY';
  const old = process.env[variable]; delete process.env[variable];
  t.after(() => { if (old !== undefined) process.env[variable] = old; });
  const { run } = await f.run(config => { config.executor.parameters.api_key_env = variable; });
  assert.equal(run.status, 'failed'); assert.equal(f.requests.length, 0);
  assert.match(run.error, /Set the RECALL_MODEL_EXAMPLE_UNSET_KEY environment variable/);
});

test('HTTP errors and responses without an answer fail instead of producing a result', async t => {
  for (const mode of ['http', 'empty']) await t.test(mode, async t => {
    const f = await setup(t, (_request, response) => {
      response.statusCode = mode === 'http' ? 429 : 200;
      response.end(JSON.stringify(mode === 'http' ? { error: 'unavailable' } : { choices: [] }));
    });
    const { run, output } = await f.run();
    assert.equal(run.status, 'failed'); assert.equal(run.exit_code, 1);
    assert.match(run.error, mode === 'http' ? /HTTP 429/ : /message.content text/);
    await assert.rejects(stat(join(output, 'output/result.json')), { code: 'ENOENT' });
  });
});

test('request deadlines abort the pending HTTP request', async t => {
  const f = await setup(t, () => {});
  const { run } = await f.run(config => { config.executor.timeout_ms = 200; });
  assert.equal(run.status, 'timed_out'); assert.equal(run.exit_code, 1);
});

test('a failing before-request check prevents the HTTP call', async t => {
  const f = await setup(t);
  const { run } = await f.run(config => { config.checks = [{
    id: 'inspect-model-request', stage: 'before_request', module: checkModule,
    on_failure: 'stop', parameters: { status: 'failed' }
  }]; });
  assert.equal(run.status, 'stopped'); assert.equal(f.requests.length, 0);
  assert.equal(run.stopped_by, 'inspect-model-request');
});
