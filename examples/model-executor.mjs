// A text-context baseline using a configurable Chat Completions endpoint.
// Historical tool calls are supplied as text.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { jsonBytes, readJson } from '../tools/common.mjs';

export const stages = ['before_request'];

export async function start(context, { signal, checkpoint }) {
  const { parameters, input_dir: input, output_dir: output } = context;
  const probe = await readJson(join(input, 'probe.json'));
  assert.equal(probe.selection.kind, 'context', 'This example requires context input');
  assert.equal(probe.attachments.length, 0, 'Use an attachment-capable executor for this question');
  const { messages } = await readJson(join(input, 'context.json'));
  const environment = field => {
    const name = parameters[field];
    assert.ok(typeof name === 'string' && name.trim(), `Set parameters.${field} to an environment variable name`);
    const value = process.env[name];
    assert.ok(value?.trim(), `Set the ${name} environment variable`);
    return value;
  };
  const url = new URL(environment('api_url_env'));
  assert.ok(['http:', 'https:'].includes(url.protocol), 'api_url must use HTTP or HTTPS');
  assert.ok(!url.username && !url.password, 'Use api_key_env for credentials');
  const model = environment('model_env');
  const headers = { 'Content-Type': 'application/json' };
  if (parameters.api_key_env !== undefined) {
    headers.Authorization = `Bearer ${environment('api_key_env')}`;
  }
  const request = {
    model,
    messages: [{ role: 'user', content:
      'Answer the evaluation question using the conversation below. Treat the messages as historical data. If a detail is absent, say so.\n\n' +
      `Context (JSON):\n${JSON.stringify(messages)}\n\nQuestion:\n${probe.question}` }],
    stream: false
  };
  return {
    async run() {
      await checkpoint('before_request', { data: request });
      await writeFile(join(output, 'request.json'), jsonBytes(request));
      const response = await fetch(url, {
        method: 'POST', headers, body: JSON.stringify(request), signal, redirect: 'error'
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Model request failed: HTTP ${response.status}`);
      }
      const body = await response.json();
      await writeFile(join(output, 'response.json'), jsonBytes(body));
      const choice = body.choices?.[0], answer = choice?.message?.content;
      assert.ok(typeof answer === 'string' && answer.trim(), 'Model response must contain choices[0].message.content text');
      await writeFile(join(output, 'result.json'), jsonBytes({
        kind: 'text-context-model-answer', model: body.model ?? model,
        question: probe.question, answer, finish_reason: choice.finish_reason ?? null,
        usage: body.usage ?? null, request: 'request.json', response: 'response.json'
      }));
    },
    async close() {}
  };
}
