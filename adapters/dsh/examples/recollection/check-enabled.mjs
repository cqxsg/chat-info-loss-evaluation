import { waitForServices } from '../../construction/services.mjs';

// Selected only by the recommended experiment, never by the adapter itself.
export default async function check({ runtime, signal }) {
  signal.throwIfAborted();
  await waitForServices(runtime.ctx, ['recallTools', 'recallReferences', 'recallCursors'], 10000, signal);
  signal.throwIfAborted();
  const present = ['recall_search', 'recall_read'].every(name => runtime.ctx.tools.get(name));
  return { status: present ? 'passed' : 'failed', message: present ? 'Recall tools are registered' : 'Recall tools are missing' };
}
