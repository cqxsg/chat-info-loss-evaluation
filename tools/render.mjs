// Stable anchors refer to content events in the dataset.
import assert from 'node:assert/strict';
import { posix } from 'node:path';
const fence = text => {
  const matches = text.match(/`+/g) ?? [];
  const marker = '`'.repeat(Math.max(3, ...matches.map(x => x.length + 1)));
  return `${marker}\n${text}\n${marker}\n`;
};
export function render(events, title, attachments = [], path = 'transcript.md') {
  const parts = [`# ${title}\n\nMessages, tool interactions and context changes are shown in order. Event IDs link to the structured records in events.jsonl.\n`];
  for (const e of events) {
    parts.push(`\n<a id="${e.event_id}"></a>\n\n## ${e.index} · ${e.kind}${e.role ? ` · ${e.role}` : ''}${e.origin && e.origin !== e.role ? ` · ${e.origin}` : ''}\n\nEvent: ${e.event_id}\n`);
    if (e.tool) parts.push(`\nTool call: ${e.tool.call_id}${e.tool.name ? ` (${e.tool.name})` : ''}\n`);
    if (e.kind === 'tool_call') parts.push(`\n${fence(e.tool.arguments)}`);
    for (const block of e.content ?? []) {
      if (block.type === 'attachment') {
        const a = attachments.find(a => a.attachment_id === block.attachment_id); assert.ok(a, 'Missing attachment for reading view');
        parts.push(`\n[Attachment: ${block.attachment_id}](${posix.relative(posix.dirname(path), a.path)})\n`);
      }
      else if (block.type === 'tool_call') parts.push(`\n${block.name} · ${block.call_id}\n\n${fence(block.arguments)}`);
      else parts.push(`\n${block.type}\n\n${fence(block.text)}`);
    }
    const references = (label, ids) => { if (ids?.length) parts.push(`\n${label}: ${ids.map(id => '`' + id + '`').join(', ')}\n`); };
    references('Affected content', e.context?.affected_event_ids);
    references('Replaced messages', e.replaces_event_ids);
    references('Summary', e.summary_event_id ? [e.summary_event_id] : []);

  }
  return parts.join('');
}
