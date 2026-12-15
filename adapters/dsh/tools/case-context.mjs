import assert from 'node:assert/strict';
import { attachmentMetadata } from '../../../tools/prepare-sample.mjs';
import { Privacy } from '../../../tools/privacy.mjs';
import { planProjection, projectEvents } from './projection.mjs';

// Both representations share discovery order, public identities and content selection.
export function caseContext(definition, inputSources, documents, policy) {
  const { attachments: attachmentSources = [], ...sources } = inputSources;
  const privacy = new Privacy(policy, definition.historyId);
  for (const alias of definition.privateAliases) privacy.add(alias.from, alias.to);
  for (const attachment of attachmentSources) privacy.add(attachment.sourceId, attachment.attachmentId);
  const ids = planProjection(definition, sources, privacy);
  for (const role of ['off', 'on']) {
    const source = sources[role];
    assert.deepEqual(source.events.slice(0, ids.parentCount), sources.history.events, 'Continuation prefix differs');
    const initial = source.segments[0].result.requests.find(r => r.kind === 'agent');
    privacy.discover(initial);
  }
  privacy.discover(documents);
  const attachments = attachmentMetadata(definition.historyId, attachmentSources);
  const resolveAttachment = block => {
    const i = attachmentSources.findIndex(a => a.attachmentId === block.id); assert.ok(i >= 0, 'Unregistered attachment');
    assert.equal(block.mediaType, attachments[i].media_type);
    return { type: 'attachment', attachment_id: attachments[i].attachment_id, media_type: block.mediaType, ...(block.alt ? { alt: block.alt } : {}) };
  };
  const converted = Object.fromEntries(Object.entries(sources).map(([role, source]) => [role, projectEvents(source, role, definition, ids, privacy, resolveAttachment)]));
  return { sources, attachmentSources, privacy, ids, attachments, resolveAttachment, converted };
}
