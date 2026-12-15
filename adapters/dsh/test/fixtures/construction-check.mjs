import assert from 'node:assert/strict';
export default async function check({ runtime, parameters, checkpoint }) {
  assert.ok(runtime.ctx && runtime.agent);
  if (parameters.no_plugin) assert.equal(runtime.ctx.get('recallTools'), undefined);
  if (parameters.fail_kind && parameters.fail_kind === checkpoint?.kind) return { status: 'failed', message: 'Configured construction check failure' };
  return { status: 'passed', message: 'Configured construction check ran' };
}
