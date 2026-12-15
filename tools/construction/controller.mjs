// Only this controller schedules user turns. The runtime owns one native session.
import assert from 'node:assert/strict';
export async function drive({ instruction, send, observe, decide, stopped = () => undefined, targetTurns, maxTurns = 24, state = {}, resume = false, persist = async () => {} }) {
  if (!Number.isInteger(targetTurns) || targetTurns < 1 || !Number.isInteger(maxTurns) || maxTurns < 1) throw new Error('Turn counts must be positive integers');
  if (resume) {
    assert.ok(state.turns?.length > 0 && state.turns.length < targetTurns, 'Resume requires a completed partial history');
    assert.ok(state.turns.every((t, i) => t.turn === i + 1 && t.finish?.kind === 'stop'), 'Cannot replay or skip an unfinished native turn');
    assert.equal(state.decisions.length, state.turns.length - 1, 'No undelivered decision may be inherited');
  } else { state.turns = []; state.decisions = []; }
  state.finishedNormally = false; state.targetTurns = targetTurns; delete state.termination;
  let message = instruction;
  const end = async reason => { state.termination = reason; state.finishedNormally = reason === 'turn_target_reached'; await persist(); return state; };
  const firstTurn = state.turns.length + 1;
  if (resume) {
    if (stopped()) return end(stopped());
    const decision = await decide(await observe(firstTurn - 1), state);
    state.decisions.push(decision); await persist();
    if (stopped()) return end(stopped());
    if (decision.action !== 'message' || typeof decision.message !== 'string' || !decision.message.trim()) return end('invalid_decision');
    message = decision.message;
  }
  for (let turn = firstTurn; turn <= maxTurns; turn++) {
    if (stopped()) return end(stopped());
    const row = { turn, message, startedAt: new Date().toISOString() }; state.turns.push(row); await persist();
    const result = await send(message, turn); Object.assign(row, result, { finishedAt: new Date().toISOString() }); await persist();
    if (stopped()) return end(stopped());
    if (result.finish?.kind !== 'stop') return end(result.finish?.kind === 'aborted' ? 'cancelled' : 'agent_failure');
    if (turn === targetTurns) return end('turn_target_reached');
    if (turn === maxTurns) return end('turn_budget');
    const observation = await observe(turn);
    if (stopped()) return end(stopped());
    const decision = await decide(observation, state); state.decisions.push(decision); await persist();
    if (stopped()) return end(stopped());
    if (decision.action !== 'message' || typeof decision.message !== 'string' || !decision.message.trim()) return end('invalid_decision');
    message = decision.message;
  }
  return end('turn_budget');
}
