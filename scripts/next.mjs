// Project the existing receipt only. No command is executed here.
export function nextStep({ status, reviewer, document, plan_requested, ideas_requested, gap_check }) {
  const phase = reviewer?.stage ?? (status === 'document' ? document?.phase : status);
  const step = (waiting_for, reason = null, next_command = null) => ({ phase, waiting_for, reason, next_command });
  const check = 'node scripts/check.mjs --url <url> --session <session_id> --brief';
  const wait = step('human', null, check + ' --wait');
  if (phase === 'pick') return wait;
  if (reviewer) {
    if (phase === 'ready') return step('coordinator', 'REDACT_AND_AUTHORIZE',
      'node scripts/reviewer.mjs --url <url> --session <session_id> --run --reviewer <tool> --reviewer-model <model> --revision <revision> --instance <instance_id> --ticket <ticket>');
    if (phase === 'running') return step('executor', 'CHECK_ORIGINAL_RUN');
    if (phase === 'reviewed') return step('coordinator', 'VERIFY_ORIGINAL_RESULT', 'POST /gap-check ask|clear|unavailable');
    if (phase === 'failed') return step('coordinator', reviewer.reason, 'POST /gap-check unavailable');
    return step('coordinator', 'CHECK_SELECTION', check);
  }
  if (['waiting_for_user', 'waiting_for_save', 'review'].includes(status)) return wait;
  if (status === 'legacy_read_only' || ['ready', 'closed'].includes(phase)) return step('none');
  if (status === 'document') {
    if (phase === 'requested') return step('coordinator', null, 'POST /document/control claim');
    if (phase === 'failed') return wait;
    return step('coordinator', 'CHECK_DOCUMENT_JOB', 'GET /document/status');
  }
  if (plan_requested) return step('coordinator', 'PLAN_REQUESTED', 'POST /document/control offer');
  if (ideas_requested) return step('coordinator', 'IDEAS_REQUESTED', 'POST /document/control offer');
  return step('coordinator', 'ASSESS_ANSWERS', gap_check === 'enabled'
    ? 'POST /round | /gap-check start' : 'POST /round | /document/control offer');
}
