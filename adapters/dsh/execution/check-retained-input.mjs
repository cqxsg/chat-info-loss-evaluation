import assert from 'node:assert/strict';

const taskMessages = messages => messages.filter(m => m.role !== 'system' && m.source?.kind !== 'tool-registry')
  .map(m => ({ role: m.role, content: m.content, ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}),
    ...(m.isError !== undefined ? { isError: m.isError } : {}) }));

// Explicit reproduction check. The driver never imports or enables it implicitly.
export default function check({ checkpoint, runtime }) {
  if (checkpoint.kind !== 'agent' || checkpoint.index !== runtime.requests.findIndex(r => r.kind === 'agent')) {
    return { status: 'passed', message: 'Retained-input comparison applies to the first agent request' };
  }
  assert.ok(runtime.input.expected_messages, 'Choose a recorded input for this comparison');
  assert.deepEqual(taskMessages(runtime.request.messages), taskMessages(runtime.input.expected_messages), 'Retained task messages differ from the selected recorded input');
  return { status: 'passed', message: 'Retained task messages match; system prompt, tools and model follow the selected runtime', evidence: ['input/dsh-input.json', 'output/requests.jsonl'] };
}
