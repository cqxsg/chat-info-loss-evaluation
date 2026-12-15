import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { Session } from '@deepseek-ai/dsh-session';
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog';
import * as persistence from '@deepseek-ai/dsh-session-persistence-jsonl';
import { BlockAssembler, expandAssistantStream } from '@deepseek-ai/dsh-llm';
import { inside, plainPath } from '../../../tools/common.mjs';

import { nativeBlocks, parseNative, readNativeBundle } from './native-bundle.mjs';
import { nativePlan, publicNativeMessage, visibleNativeEvents } from './native-compare.mjs';
import { planResourceImport, resolveStoredAttachment } from './native-resources.mjs';
export { resolveStoredAttachment } from './native-resources.mjs';

export function checkNativeView(bundle, input) {
  validateNative(bundle.header, bundle.events);
  if (!input) return;
  const end = bundle.mapping.input_boundary.end_exclusive;
  const session = restoreSession(bundle.header, bundle.events, end), visible = visibleNativeEvents(bundle, end), plan = nativePlan(bundle);
  const derived = session.deriveMessages(); assert.equal(derived.length, visible.length);
  assert.deepEqual(derived.map((m, i) => publicNativeMessage(bundle, m, visible[i].seq, plan)), input.messages, 'DSH restored input messages differ');
  assert.deepEqual(session.requestHeader().config, input.model, 'DSH restored model differs');
  assert.deepEqual(session.requestHeader().tools ?? [], input.tools, 'DSH restored tools differ');
  assert.deepEqual(session.toolHistory(), input.tool_history, 'DSH restored tool history differs');
}

export function restoreSession(header, events, end = events.length) {
  assert.ok(Number.isSafeInteger(end) && end >= 0 && end <= events.length, 'Invalid native boundary');
  const prefix = structuredClone(events.slice(0, end));
  if (prefix.at(-1)?.type !== 'session/end-seed') prefix.push({ type: 'session/end-seed', seq: prefix.length, time: 0, data: {} });
  const inheritedEventCount = header.isSeeded ? prefix.findLastIndex(e => e.type === 'session/end-seed' && e.data.inherited === true) : 0;
  assert.ok(inheritedEventCount >= 0, 'Seeded session must identify its inherited boundary');
  return Session.fromRestore(header.id, prefix, structuredClone(header), inheritedEventCount, 'detached');
}

export function partialContent(event) {
  const assembler = new BlockAssembler();
  for (const { chunk } of expandAssistantStream(event.data.stream)) assembler.push(chunk);
  // Inspect the recorded attempt, including unexecuted, incomplete tool args.
  // interruptedBlocks() is a live-request finalization policy that drops them.
  return assembler.blocks();
}

export function validateNative(header, events) {
  const { type, ...metadata } = header;
  if (type !== undefined) assert.equal(type, 'session');
  const inheritedEventCount = header.isSeeded ? events.findLastIndex(e => e.type === 'session/end-seed' && e.data.inherited === true) : 0;
  const decoder = sessionFormatCatalog.createRestore(sessionFormatCatalog.encodeCurrentHeader(metadata, inheritedEventCount), { recovery: 'strict', validation: 'current' });
  for (const event of events) decoder.decodeRow(event);
  const restored = decoder.finish();
  assert.deepEqual(restored.events, events, 'Native codec changed exported records');
  for (const event of events) if (event.type === 'assistant/attempt')
    assert.deepEqual(partialContent(event), nativeBlocks(event), 'DSH partial block assembly differs');
  restoreSession(header, events);
}

export async function readNativeExport(directory) {
  const bundle = await readNativeBundle(directory);
  validateNative(bundle.header, bundle.events);
  return bundle;
}

async function withStore(root, action) {
  await plainPath(root);
  const ctx = new Context();
  const fork = ctx.plugin(persistence, { root, compression: 'none' });
  try { await fork.await(); return await action(ctx.sessionPersistence); }
  finally { await fork.dispose(); }
}

async function checkStoredFile(store, header, events) {
  const path = store.locate(header).path; await plainPath(path);
  const physical = parseNative(await readFile(path));
  assert.deepEqual(physical.header, header, 'Stored file metadata differs');
  // The backend can recover a valid prefix of a torn log. An import must not
  // mistake that prefix for an unchanged, complete destination.
  validateNative(physical.header, physical.events);
  assert.deepEqual(physical.events, events, 'Stored file differs from the recovered events');
}

export async function importNativeExport({ directory, root, cwd }) {
  assert.ok(isAbsolute(root) && isAbsolute(cwd), 'Specify absolute storage and working directories');
  root = resolve(root); cwd = resolve(cwd); directory = resolve(directory);
  assert.ok(!inside(directory, root) && !inside(root, directory), 'Source and store must be separate');
  assert.ok(!inside(directory, cwd), 'Working directory must be outside the export');
  await plainPath(root); await plainPath(cwd);
  const bundle = await readNativeExport(directory);
  const importResources = await planResourceImport(root, bundle);
  const header = { ...bundle.header, cwd };
  // Validate the entire candidate before touching the destination store.
  restoreSession(header, bundle.events);
  await mkdir(cwd, { recursive: true });
  return withStore(root, async store => {
    await plainPath(store.locate(header).path);
    const existing = await store.stat(header.id);
    if (existing) {
      assert.deepEqual(existing.header, header, 'Existing session metadata differs');
      const reader = await store.open(header.id, 'read');
      try {
        assert.deepEqual(reader.header, header, 'Existing session metadata differs');
        const { events } = await reader.read();
        await checkStoredFile(store, header, events);
        assert.deepEqual(events, bundle.events, 'Existing session content differs');
      } finally { await reader.close(); }
      await importResources();
      return { sessionId: header.id, events: bundle.events.length, reused: true };
    }
    await importResources();
    const writer = await store.create(header);
    try { await writer.append(bundle.events); await writer.flush(); }
    finally { await writer.close(); }
    return { sessionId: header.id, events: bundle.events.length, reused: false };
  });
}

export async function readStoredSession(root, id) {
  assert.ok(isAbsolute(root), 'Specify an absolute storage directory');
  return withStore(resolve(root), async store => {
    const reader = await store.open(id, 'read');
    try {
      const { events } = await reader.read();
      await checkStoredFile(store, reader.header, events);
      const attachments = new Map(events.flatMap(e => nativeBlocks(e).filter(b => b.type === 'file').map(b => [JSON.stringify(b.attachment), b.attachment])));
      for (const ref of attachments.values()) await resolveStoredAttachment(root, id, ref);
      return { header: structuredClone(reader.header), events };
    } finally { await reader.close(); }
  });
}
