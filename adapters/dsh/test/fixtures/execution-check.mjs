import assert from 'node:assert/strict';
export default function check({ runtime, parameters }) {
  assert.equal(runtime.agent.session.inheritedEventCount, runtime.input.inherited_event_count);
  if (parameters.custom_plugin) assert.equal(runtime.ctx.userSelectedPlugin.version, 'user-defined');
  if (parameters.no_plugin) {
    assert.equal(runtime.ctx.tools.get('recall_search'), undefined);
    assert.equal(runtime.ctx.tools.get('recall_read'), undefined);
  }
  return { status: parameters.fail ? 'failed' : 'passed', message: 'Explicit fixture check' };
}
