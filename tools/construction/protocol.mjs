export class IntegrationError extends Error {
  constructor(code, message = code) { super(message); this.code = code; }
}

// Task quality is not a runtime admission check. Only an empty response
// cannot form a user turn; the simulator writes the user message directly.
export function validateDecision(raw) {
  if (typeof raw !== 'string' || !raw.trim()) throw new IntegrationError('simulator_empty_response', 'Write the next user message as nonempty plain text.');
  return { action: 'message', message: raw.trim() };
}
