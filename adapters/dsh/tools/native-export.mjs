import assert from 'node:assert/strict';
import { digest, jsonBytes, keys } from '../../../tools/common.mjs';
import { caseContext } from './case-context.mjs';
import { firstInput } from './input.mjs';
import { nativeMessage, partialBlocks } from './projection.mjs';
import { checkEvents } from './v4-source.mjs';

const modelKeys = ['provider', 'model', 'maxTokens', 'reasoningEffort'];
const pick = (value, names) => Object.fromEntries(names.filter(k => Object.hasOwn(value, k)).map(k => [k, value[k]]));

// Preparation stays dependency-free. DSH itself validates these artifacts at import.
export function buildNativeCase(definition, sources, documents, policy) {
  const context = caseContext(definition, sources, documents, policy);
  const { privacy, ids, converted, resolveAttachment } = context;
  const bundles = {}, audit = [];
  for (const role of ['history', 'off', 'on']) {
    const source = context.sources[role]; checkEvents(source.events);
    const sessionId = role === 'history' ? definition.historyId : definition.runIds[role];
    const records = [], structural = [], events = [], positions = new Map(), coordinates = new Map(), before = [], occurrences = [];
    const attachments = context.attachments.map(a => ({ ...a, path: `attachments/${a.attachment_id}.bin` }));
    const headerUses = new Set(source.events.filter(e => e.type === 'developer/message' && e.data.headerSeq !== undefined).map(e => e.data.headerSeq));
    let latestHeader, latestHeaderSeq, rawTurn, rawStep, activeTurn, activeStep, compaction;
    let nextTurn = 1, nextStep = 1;
    const ref = seq => { assert.ok(positions.has(seq), `Missing native relation: ${sessionId}/${seq}`); return positions.get(seq); };
    const emit = (original, type, data, extra = {}, purpose) => {
      const seq = events.length;
      const convert = blocks => blocks.map((b, block_index) => {
        if (b.type !== 'attachment') return b;
        const a = attachments.find(a => a.attachment_id === b.id);
        assert.ok(a && a.media_type === b.mediaType, 'Unresolved native attachment');
        occurrences.push({ seq, block_index, attachment_id: a.attachment_id, ...(b.alt !== undefined ? { alt: b.alt } : {}) });
        return { type: 'file', attachment: { attachmentId: `sha256:${a.sha256}`, name: `${a.attachment_id}.bin`, bytes: a.bytes } };
      });
      if (type === 'user/message') data = { ...data, content: convert(data.content) };
      else if (data.message) data = { ...data, message: { ...data.message, content: convert(data.message.content) } };
      else if (type === 'compaction/summary') data = { ...data, summary: convert(data.summary) };
      else if (type === 'assistant/attempt') {
        const blocks = convert(data.stream.map(r => r.chunk.block));
        data.stream.forEach((r, i) => { r.chunk.block = blocks[i]; });
      }
      events.push({ type, seq, time: 0, data, ...extra });
      if (original) positions.set(original.seq, seq);
      if (purpose) structural.push({ seq, purpose });
      else records.push({ event_id: ids.eventRef(role, original.seq), seq });
      return seq;
    };
    const startTurn = () => {
      if (activeTurn !== undefined) return;
      assert.ok(rawTurn !== undefined, 'Content has no source turn');
      activeTurn = nextTurn++; nextStep = 1;
      emit(null, 'turn/start', { turn: activeTurn }, {}, 'lifecycle');
    };
    const startStep = () => {
      startTurn();
      if (activeStep !== undefined) return;
      assert.ok(rawStep !== undefined, 'Content has no source step');
      activeStep = nextStep++;
      coordinates.set(`${rawTurn}/${rawStep}`, { turn: activeTurn, step: activeStep });
      emit(null, 'step/start', { turn: activeTurn, step: activeStep }, {}, 'lifecycle');
    };
    const closeStep = () => {
      if (activeStep !== undefined) emit(null, 'step/end', { turn: activeTurn, step: activeStep }, {}, 'lifecycle');
      activeStep = undefined;
    };
    for (const e of source.events) {
      before.push(events.length);
      if (e.type === 'turn/start') { rawTurn = e.data.turn; continue; }
      if (e.type === 'step/start') { rawStep = e.data.step; continue; }
      if (e.type === 'step/end') { closeStep(); rawStep = undefined; continue; }
      if (e.type === 'turn/end') {
        closeStep();
        assert.equal(compaction, undefined, 'Open summary crosses a turn boundary');
        if (activeTurn !== undefined) emit(null, 'turn/end', { turn: activeTurn, reason: { kind: 'completed' } }, {}, 'lifecycle');
        activeTurn = undefined; rawTurn = undefined; continue;
      }
      if (e.type === 'compaction/end') {
        if (compaction) {
          assert.equal(e.data.compactionId, compaction.originalId);
          emit(null, 'compaction/end', { compactionId: compaction.id, turn: compaction.turn }, {}, 'compaction_boundary');
          compaction = undefined;
        }
        continue;
      }
      if (e.type === 'request/header') {
        keys(e.data.header, ['config', 'tools', 'adapterDefaults'], ['config'], `${sessionId}/${e.seq}: DSH request header`);
        keys(e.data.header.config, modelKeys, ['provider', 'model'], `${sessionId}/${e.seq}: DSH model configuration`);
        const header = privacy.clean({ config: pick(e.data.header.config, modelKeys),
          ...(e.data.header.tools?.length ? { tools: e.data.header.tools } : {}) });
        const series = e.data.reason === 'series' || e.data.startsSeries === true;
        if (JSON.stringify(header) !== JSON.stringify(latestHeader) || series || headerUses.has(e.seq)) {
          startTurn();
          latestHeaderSeq = emit(e, e.type, { header, reason: latestHeader ? series ? 'series' : 'change' : 'initial' }, {}, 'tool_configuration');
          latestHeader = header;
        } else positions.set(e.seq, latestHeaderSeq);
        continue;
      }
      if (!ids.selected[role].has(e.seq)) continue;
      const kind = ids.selected[role].get(e.seq);
      const replacement = e.type === 'tool/result' && e.surfaceOp !== 'append';
      if (replacement) startTurn();
      else if (['system/message', 'developer/message', 'assistant/message', 'assistant/attempt', 'tool/call', 'tool/result'].includes(e.type)) startStep();
      let data;
      if (nativeMessage(e)) {
        let message = privacy.clean(nativeMessage(e));
        if (message.source?.headerSeq !== undefined) message = { ...message, source: { ...message.source, headerSeq: ref(message.source.headerSeq) } };
        const owner = replacement ? coordinates.get(`${e.data.turn}/${e.data.step}`) : { turn: activeTurn, step: activeStep };
        if (replacement) assert.ok(owner, 'Replacement has no retained tool step');
        data = e.type === 'user/message' ? message : { ...owner, message };
        if (e.type === 'assistant/message') data.stream = [];
        if (e.type === 'developer/message' && e.data.headerSeq !== undefined) data.headerSeq = ref(e.data.headerSeq);
      } else if (kind === 'tool_call') data = { turn: activeTurn, step: activeStep, ...privacy.clean(pick(e.data, ['callId', 'name', 'arguments'])) };
      else if (kind === 'summary' || kind === 'prune') {
        if (kind === 'summary') {
          assert.equal(compaction, undefined);
          if (rawTurn !== undefined) startTurn();
          compaction = { originalId: e.data.compactionId, id: privacy.clean(e.data.compactionId), turn: activeTurn ?? null };
          emit(null, 'compaction/start', { compactionId: compaction.id, turn: compaction.turn }, {}, 'compaction_boundary');
        }
        const shadowedSeqs = e.data.shadowedSeqs.map(ref);
        data = { ...(kind === 'summary' ? privacy.clean(pick(e.data, ['compactionId', 'summary'])) : {}),
          shadowedSeqs, shadowedRange: { start: ref(e.data.shadowedRange.start), end: ref(e.data.shadowedRange.end) } };
      } else if (kind === 'attempt') {
        // Completed blocks are a deterministic content carrier, not the original transport.
        data = { turn: activeTurn, step: activeStep, stream: privacy.clean(partialBlocks(e)).map((block, index) =>
          ({ type: 'chunk', time: 0, chunk: { type: 'block-end', index, block } })) };
      } else assert.fail(`Native projection needs a rule: ${e.type}`);
      const extra = {};
      if (e.surfaceOp) {
        extra.surfaceOp = e.surfaceOp === 'append' ? 'append' :
          { op: 'replace', startSeq: ref(e.surfaceOp.startSeq), endSeq: ref(e.surfaceOp.endSeq) };
      }
      if (e.sourceEventSeqs) {
        const retained = e.sourceEventSeqs.filter(seq => positions.has(seq));
        extra.sourceEventSeqs = [...new Set(retained.map(ref))];
        assert.ok(extra.sourceEventSeqs.length, 'Native replacement lost its provenance');
      }
      emit(e, e.type, data, extra);
    }
    before.push(events.length);
    emit(null, 'session/end-seed', {}, {}, 'load_boundary');
    const header = { type: 'session', version: 4, id: sessionId, createdAt: 0, isSeeded: false, delegationDepth: 0 };
    const mapping = { format_version: 1, session_id: sessionId, history_id: definition.historyId, role,
      history_end_exclusive: before[ids.parentCount], records, structural_records: structural, attachments, attachment_occurrences: occurrences };
    if (role !== 'history') {
      const activity = source.events.slice(ids.parentCount).find(e => ['assistant/attempt', 'assistant/message', 'tool/call'].includes(e.type));
      const input = firstInput(definition, role, source.segments[0], ids, privacy, documents.question, converted[role], resolveAttachment);
      mapping.input_boundary = { end_exclusive: before[activity.seq], question_event_id: input.question_event_id };
    }
    const dataFiles = new Map([
      ['session.v4.jsonl', Buffer.from([header, ...events].map(e => JSON.stringify(e)).join('\n') + '\n')],
      ['mapping.json', jsonBytes(mapping)],
    ]);
    for (const [i, a] of attachments.entries()) dataFiles.set(a.path, context.attachmentSources[i].bytes);
    const manifest = { format_version: 1, session_id: sessionId, files: [...dataFiles].map(([path, bytes]) =>
      ({ path, bytes: bytes.length, sha256: digest(bytes) })) };
    dataFiles.set('export.json', jsonBytes(manifest));
    for (const [path, bytes] of dataFiles) {
      privacy.assertPublic(`${sessionId}/${path}`, 'native filename');
      privacy.assertPublic(bytes.toString(path.startsWith('attachments/') ? 'latin1' : 'utf8'), `${sessionId}/${path}`);
    }
    bundles[role] = { sessionId, header, events, mapping, files: dataFiles };
    audit.push({ role, originalEvents: source.events.length, publicContentEvents: records.length,
      structuralRecords: structural.length, nativeEvents: events.length });
  }
  return { bundles, context, audit: { sessions: audit, ...privacy.audit() } };
}
