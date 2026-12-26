// Only operational messages pass here. Interview answers always retain their original text.
// Compare declared names only. Neither an application name nor a model alias proves independence.
export function reviewComparison(hostModel, model) {
  if (!hostModel || !model || hostModel === 'default' || model === 'default') return 'unknown';
  if (hostModel.toLowerCase() === model.toLowerCase()) return 'same_label';
  const family = value => {
    if (/^(?:gpt-|o[1-9](?:-|$))/i.test(value)) return 'gpt';
    if (/^(?:claude|sonnet|opus|haiku)(?:-|$)/i.test(value)) return 'claude';
    return /^(gemini|grok|deepseek|kimi|qwen)(?:-|$)/i.exec(value)?.[1].toLowerCase();
  };
  const a = family(hostModel), b = family(model);
  return a && b && a !== b ? 'different_families' : 'different_labels';
}

// Me's single gap review only. Never infer an effort level from a model name.
export function gapTimeoutMs(effort) {
  if (['xhigh', 'max', 'ultra'].includes(effort)) return 300_000;
  return effort === 'high' ? 180_000 : 120_000;
}

export function assistantSilenceSeconds(ai) {
  return (
    ai?.seconds_since_last_check ??
    ai?.seconds_since_last_heartbeat ??
    ai?.seconds_since_last_work ??
    null
  );
}
export function assistantConnection(ai, openedForMs) {
  if (ai?.heartbeat_active || ai?.work_active) return 'connected';
  const silence = assistantSilenceSeconds(ai);
  if (silence === null) return 'connecting';
  return silence * 1000 > (ai.short_query_timeout_ms ?? ai.timeout_ms) &&
    openedForMs > ai.timeout_ms
    ? 'paused'
    : 'connected';
}
export function publicError(value, fallback = '连接或生成暂时遇到问题，请重试。') {
  if (typeof value !== 'string') return fallback;
  const text = value.trim();
  if (
    !text ||
    text.length > 180 ||
    /[\r\n]/.test(text) ||
    /(?:^|\s)(?:event|data):|[{}<>]|stack\s*trace|\bat\s+\S+\s*\(/i.test(text)
  )
    return fallback;
  return text;
}
