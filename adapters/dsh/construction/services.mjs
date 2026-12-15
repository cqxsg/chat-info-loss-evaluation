export async function waitForServices(ctx, names, timeoutMs = 10000, signal) {
  let timer, fiber, abort;
  try {
    await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      timer = setTimeout(() => reject(new Error(`Services unavailable: ${names.join(', ')}`)), timeoutMs);
      fiber = ctx.inject(names, resolve);
    });
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); await fiber?.dispose(); }
}
