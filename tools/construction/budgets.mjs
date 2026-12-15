// Host-only, monotonic changes; task containers never receive this file.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
export function continuationLimits(mode, overrides = {}) {
  assert.ok(overrides && typeof overrides === 'object' && !Array.isArray(overrides), 'Initial limits must be an object');
  const limits = { agentRequests: 50, compactionRequests: 2, inputTokens: 2000000, outputTokens: 64000, turns: 1, wallMs: mode === 'smoke' ? 120000 : 600000 };
  for (const [key, value] of Object.entries(overrides)) {
    assert.ok(['agentRequests', 'compactionRequests', 'inputTokens', 'outputTokens', 'wallMs'].includes(key), `Unsupported initial budget: ${key}`);
    assert.ok(Number.isSafeInteger(value) && value > 0, `Invalid initial budget: ${key}`);
    limits[key] = value;
  }
  return limits;
}
export function budgetControl(spec, { onUpdate } = {}) {
  const main = { ...spec.limits }, simulator = { inputTokens:4000000, outputTokens:100000, requests:Math.max(0,(spec.targetTurns-1)*2), requestMs:120000, ...spec.simulatorBudget }, changes = [];
  let revision = 0;
  const warned = new Set(), events = [];
  function observe(group, used) {
    const limits = group === 'main' ? main : simulator;
    for (const [key, value] of Object.entries(used)) {
      const limit = limits[key], id = `${group}.${key}:${limit}`;
      if (!(limit > 0) || value < limit * 0.8 || warned.has(id)) continue;
      warned.add(id);
      const event = { event:'budget_warning', group, key, used:value, limit, revision, at:new Date().toISOString() };
      events.push(event); console.log(JSON.stringify(event));
    }
  }
  function refresh(usage = {}) {
    let update;
    try { update = JSON.parse(readFileSync(join(spec.directory, 'budget-update.json'), 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return; throw e; }
    if (update.revision === revision) return;
    assert.ok(Number.isSafeInteger(update.revision) && update.revision > revision);
    assert.ok(typeof update.reason === 'string' && update.reason.trim());
    assert.ok(Object.keys(update).every(k=>['revision','reason','main','simulator'].includes(k)));
    const pending = [];
    for (const [group, allowed, current] of [
      ['main', ['wallMs','agentRequests','compactionRequests','inputTokens','outputTokens'], main],
      ['simulator', ['inputTokens','outputTokens','requests','requestMs'], simulator],
    ]) for (const [key, value] of Object.entries(update[group] ?? {})) {
      assert.ok(allowed.includes(key), `Unsupported budget: ${group}.${key}`);
      assert.ok(Number.isSafeInteger(value) && value > 0 && value >= (current[key] ?? 0), `Cannot lower ${group}.${key}`);
      pending.push({ group, key, before: current[key] ?? null, after: value });
    }
    for (const p of pending) (p.group === 'main' ? main : simulator)[p.key] = p.after;
    revision = update.revision;
    const change = { directory: spec.directory, revision, reason: update.reason, at: new Date().toISOString(), usage: structuredClone(usage), changes: pending };
    changes.push(change); onUpdate?.(change);
  }
  return { main, simulator, changes, events, refresh, observe };
}

export function budgetWatchdog(spec, elapsedBeforeChild = 0) {
  const budgets = budgetControl(spec);
  return () => { try { budgets.refresh(); } catch {} return Math.max(1,budgets.main.wallMs - elapsedBeforeChild) + 120000; };
}
