#!/usr/bin/env node
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { isAbsolute, resolve } from 'node:path';
import { importNativeExport, readNativeExport, readStoredSession, restoreSession } from './native-runtime.mjs';

const { values } = parseArgs({ options: { export: { type: 'string' }, store: { type: 'string' }, cwd: { type: 'string' },
  import: { type: 'boolean' }, check: { type: 'boolean' } }, strict: true });
try {
  assert.ok(values.export && values.store && values.cwd && Boolean(values.import) !== Boolean(values.check),
    'Usage: node tools/session.mjs --export DIRECTORY --store ABSOLUTE_DIRECTORY --cwd ABSOLUTE_DIRECTORY --import|--check');
  if (values.import) console.log(JSON.stringify(await importNativeExport({ directory: values.export, root: values.store, cwd: values.cwd })));
  else {
    assert.ok(isAbsolute(values.cwd), 'Specify an absolute working directory');
    const bundle = await readNativeExport(values.export);
    const stored = await readStoredSession(values.store, bundle.header.id);
    assert.deepEqual(stored.header, { ...bundle.header, cwd: resolve(values.cwd) });
    assert.deepEqual(stored.events, bundle.events, 'Stored records differ from the export');
    const session = restoreSession(stored.header, stored.events);
    const input = bundle.mapping.input_boundary && restoreSession(stored.header, stored.events, bundle.mapping.input_boundary.end_exclusive);
    console.log(JSON.stringify({ passed: true, sessionId: session.id, events: stored.events.length,
      messages: session.deriveMessages().length, ...(input ? { inputMessages: input.deriveMessages().length } : {}) }));
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
