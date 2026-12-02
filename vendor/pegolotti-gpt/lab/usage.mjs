// Provider-reported counts only. Reasoning is a subset of output, never added twice.
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
export function normalizeTokenUsage(provider, raw = {}) {
  const responsesUsage = provider === 'openai';
  const inputTokens = count(provider === 'typesafe' || responsesUsage ? raw.input_tokens : raw.prompt_tokens);
  const outputTokens = count(provider === 'typesafe' || responsesUsage ? raw.output_tokens : raw.completion_tokens);
  return { inputTokens, outputTokens,
    totalTokens: count(raw.total_tokens) ?? (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null),
    reasoningTokens: count((responsesUsage ? raw.output_tokens_details : raw.completion_tokens_details)?.reasoning_tokens),
    cachedInputTokens: count((responsesUsage ? raw.input_tokens_details : raw.prompt_tokens_details)?.cached_tokens) };
}
export function callsForRun(run, legacyProvider = 'unknown') {
  if (Array.isArray(run.calls)) return [...new Map(run.calls.filter(c => c?.id).map(c => [c.id, c])).values()];
  const attempts = Array.isArray(run.attempts) && run.attempts.length ? run.attempts : [{ index: 1, usage: run.usage, latencyMs: run.latencyMs, error: run.error }];
  return attempts.map((attempt, index) => ({ id: `${index === 0 && run.parentRunId ? run.parentRunId : run.id}:attempt:${index + 1}`,
    provider: run.provider || legacyProvider, model: run.model || 'unknown', requestedModel: run.model || 'unknown',
    stage: index ? 'repair' : 'basket', status: attempt.error || (!attempt.usage && run.error) ? 'error' : 'ok',
    createdAt: run.createdAt, latencyMs: attempt.latencyMs ?? null,
    usage: normalizeTokenUsage(run.provider || legacyProvider, attempt.usage || {}), reportedUsage: attempt.usage || null,
    legacy: true }));
}
const empty = () => ({ inputTokens: 0, outputTokens: 0, totalTokens: 0, reasoningTokens: 0, cachedInputTokens: 0,
  calls: 0, reportedCalls: 0, unknownUsageCalls: 0, unknownReasoningCalls: 0 });
function accumulate(target, call) {
  const u = call.usage || {}; target.calls++;
  if (u.inputTokens !== null && u.inputTokens !== undefined && u.outputTokens !== null && u.outputTokens !== undefined) target.reportedCalls++;
  else target.unknownUsageCalls++;
  if (u.reasoningTokens === null || u.reasoningTokens === undefined) target.unknownReasoningCalls++;
  for (const k of ['inputTokens', 'outputTokens', 'totalTokens', 'reasoningTokens', 'cachedInputTokens']) if (count(u[k]) !== null) target[k] += u[k];
}
export function summarizeUsage(calls = []) {
  const unique = [...new Map(calls.filter(c => c?.id).map(c => [c.id, c])).values()], total = empty(), providers = new Map();
  for (const call of unique) {
    accumulate(total, call);
    const provider = call.provider || 'unknown', model = call.model || call.requestedModel || 'unknown';
    if (!providers.has(provider)) providers.set(provider, { provider, ...empty(), models: new Map() });
    const p = providers.get(provider); accumulate(p, call);
    if (!p.models.has(model)) p.models.set(model, { model, ...empty() });
    accumulate(p.models.get(model), call);
  }
  return { ...total, byProvider: [...providers.values()].map(({ models, ...p }) => ({ ...p, byModel: [...models.values()] })),
    accounting: 'provider_reported', reasoningIncludedInOutput: true, deduplicatedCalls: unique.length };
}
export function annotateRunUsage(run, legacyProvider = 'unknown') {
  const calls = callsForRun(run, legacyProvider); return { ...run, calls, tokenUsage: summarizeUsage(calls) };
}
