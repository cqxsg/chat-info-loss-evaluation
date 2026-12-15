export function summarize(report, trace, events, simulator = null) {
  const requests = trace.requests ?? [], config = trace.compactionConfig, capacity = trace.modelInfo?.context?.contextWindow;
  const maxOutput = requests.find(r => r.kind === 'agent')?.maxTokens;
  const input = r => r.usage ? (r.usage.inputTokens ?? 0) + (r.usage.cacheReadTokens ?? 0) + (r.usage.cacheWriteTokens ?? 0) : null;
  const toolResults = events.filter(e => e.type === 'tool/result').map(e => {
    const message = e.data.message; let value;
    try { value = JSON.parse(message.content.find(b => b.type === 'text')?.text); } catch {}
    return { isError: !!message.isError, exitCode: value?.exitCode, timedOut: value?.timedOut, truncated: value?.truncated, outputBytes: value?.outputBytes };
  });
  const verification = report.verification;
  const correctnessStatus = !verification ? 'not_evaluated' : verification.status === 'infrastructure_failure' ? 'unknown_infrastructure_failure'
    : verification.status === 'independent_stall_checks_completed' ? verification.developmentChecks?.passed ? 'independent_checks_passed' : verification.developmentChecks?.acceptableWithKnownBaselineFailures ? 'known_baseline_failure_only' : 'independent_checks_failed'
    : verification.status === 'independent_python_checks_completed' ? verification.developmentChecks?.passed ? 'independent_checks_passed' : verification.developmentChecks?.noNewFailures ? 'known_baseline_failure_only' : 'independent_checks_failed'
    : ['independent_react_checks_completed', 'independent_go_checks_completed', 'independent_packages_checks_completed'].includes(verification.status) ? verification.developmentChecks?.passed ? 'independent_checks_passed' : 'independent_checks_failed'
    : verification.namedTests?.length === 0 ? 'legacy_checks_recorded' : verification.allNamedTestsExecutedAndPassed && !verification.failedPackages?.length && !verification.failedTests?.length ? 'legacy_targets_met' : 'legacy_targets_not_met';
  const reason = trace.termination ?? 'runtime_incomplete';
  const executionStatus = report.parentTermination === 'cancelled' ? 'cancelled' : report.error || report.summaryError || report.runtimeProcess?.timedOut || report.runtimeProcess?.truncated || verification?.status === 'infrastructure_failure' ? 'infrastructure_failure'
    : ['completed', 'turn_target_reached'].includes(reason) && report.runtimeProcess?.code === 0 ? 'normal_completion' : reason.includes('budget') ? 'budget_truncated' : reason.startsWith('simulator_') ? 'simulator_failure' : reason;
  return {
    mode: report.mode, task: report.task, directory: report.directory, revision: report.revision, dirtyAtStart: report.dirty,
    startedAt: report.startedAt, finishedAt: report.finishedAt, image: report.image, sessionId: trace.sessionId,
    sampleKind: report.mode === 'smoke' ? 'synthetic_plumbing' : 'real_task', executionStatus,
    finishedNormally: trace.finishedNormally === true && !report.parentTermination, termination: report.parentTermination ?? reason, error: report.error ?? trace.error ?? null,
    runtimeProcess: { code: report.runtimeProcess?.code, timedOut: report.runtimeProcess?.timedOut, truncated: report.runtimeProcess?.truncated },
    turns: trace.controller?.turns, decisions: trace.controller?.decisions, targetTurns: trace.controller?.targetTurns, datasetConversation: report.spec?.datasetConversation,
    completedTurns: trace.controller?.turns.filter(t => t.finish?.kind === 'stop').length,
    modelInfo: trace.modelInfo, compactionConfig: config, contextWindow: capacity, agentMaxOutput: maxOutput,
    thresholdTokens: capacity && maxOutput && config ? Math.floor(Math.min(capacity * config.thresholdRatio, capacity - maxOutput - config.headroomTokens)) : null,
    retainTokens: config?.retainTokens ?? (capacity && maxOutput && config ? Math.floor((capacity - maxOutput) * config.retainRatio) : null),
    compactionOverride: trace.compactionOverride ?? null,
    peakMeterTokens: Math.max(0, ...(trace.measurements ?? []).map(m => m.totalTokens)),
    peakProviderInputTokens: Math.max(0, ...requests.map(r => input(r) ?? 0)),
    requests: requests.length, agentRequests: requests.filter(r => r.kind === 'agent').length, compactionRequests: requests.filter(r => r.kind === 'compaction').length,
    compactionAttempts: trace.compactionAttempts, committedCheckpoints: trace.committedCheckpoints, successfulCompactions: trace.successfulCompactions,
    syntheticManualCompaction: !!trace.manualCompactionSmoke, usage: trace.usage, missingUsageRequests: requests.flatMap((r, i) => r.usage ? [] : [i + 1]),
    budgets: { initialMain: report.spec?.limits, effectiveMain: trace.limits, changes: trace.budgetChanges ?? [], events: trace.budgetEvents ?? [] },
    simulator: simulator ? { usage: simulator.usage, requests: simulator.requests.length, modelInfo: simulator.modelInfo,
      requestMetadata: simulator.requests.map(r => ({ turn: r.turn, attempt: r.attempt, modelInfo: r.modelInfo, config: r.config, prepared: r.prepared, stream: r.stream, finish: r.finish, error: r.error })),
      config: simulator.config, ...(simulator.intents ? { intents: simulator.intents } : {}), pendingDelivery: simulator.pendingDelivery, cost: simulator.cost ?? { available: false, reason: 'No independently verified price schedule; retain provider usage.' } } : null,
    toolResults, retryEvents: trace.retryEvents, transportDiagnostics: trace.transportErrors,
    contextTimeline: requests.map((r, i) => ({ request: i + 1, kind: r.kind, turn: r.turn, meterTokensBefore: trace.measurements.find(m => m.request === i + 1 && m.phase === `before-${r.kind}`)?.totalTokens, providerInputTokens: input(r), outputTokens: r.usage?.outputTokens ?? null, finish: r.finish?.kind })),
    artifacts: report.artifacts, verification: report.verification ?? null, cleanup: report.cleanup,
    correctnessStatus, officialJudge: 'not_run',
    compactionObservation: trace.manualCompactionSmoke ? 'synthetic_manual_compaction' : trace.successfulCompactions > 0 ? 'compacted' : executionStatus === 'normal_completion' ? 'completed_without_compaction' : 'incomplete_without_compaction',
  };
}
