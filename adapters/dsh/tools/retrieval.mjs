import assert from 'node:assert/strict';

// Handles are dataset-local evidence labels; they are not executable DSH cursors.
export function retrievalReferences(events, condition, ids, privacy) {
  const records = new Map();
  const observe = (raw, e, status, target) => {
    assert.ok(privacy.mapping.has(raw), 'Unmapped retrieval handle');
    const handle = privacy.mapping.get(raw);
    const row = records.get(handle) ?? { handle, status: 'recorded-token', event_ids: [], occurrence_event_ids: [] };
    if (status === 'source-linked') row.status = status;
    else if (status === 'pagination-token' && row.status !== 'source-linked') row.status = status;
    if (target && !row.event_ids.includes(target)) row.event_ids.push(target);
    const occurrence = ids.eventRef(condition, e.seq);
    if (!row.occurrence_event_ids.includes(occurrence)) row.occurrence_event_ids.push(occurrence);
    records.set(handle, row);
  };
  const pattern = /\b(?:rr1\.|rr2_|rc[12]\.|r[sdf][123][._])[A-Za-z0-9_.-]+/g;
  for (const e of events.slice(ids.parentCount)) {
    if (!ids.selected[condition].has(e.seq)) continue;
    const serialized = JSON.stringify(e.data);
    for (const match of serialized.matchAll(pattern)) observe(match[0], e);
    if (e.type !== 'tool/result') continue;
    for (const block of e.data.message.content) {
      if (block.type !== 'text') continue;
      let payload; try { payload = JSON.parse(block.text); } catch { continue; }
      if (payload.nextCursor) observe(payload.nextCursor, e, 'pagination-token');
      for (const item of payload.items ?? []) if (item.ref && item.source) {
        const index = item.source.seq;
        assert.ok(Number.isSafeInteger(index) && index >= 0 && index < ids.parentCount, 'Out-of-history retrieval reference');
        observe(item.ref, e, 'source-linked', ids.eventRef(condition, index));
      }
    }
  }
  return [...records.values()];
}
