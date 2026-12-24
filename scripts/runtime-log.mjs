import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

export class RuntimeLog {
  constructor(file, sessionId, instanceId) {
    Object.assign(this, { file, sessionId, instanceId });
    this.events = [];
    this.gapCheck = null;
    this.reviewer = null;
    this.gapTiming = null;
    this.discovered = new Map();
    const content = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (content && !content.endsWith('\n')) appendFileSync(file, '\n', 'utf8');
    for (const line of content.split(/\r?\n/)) {
      try {
        const e = JSON.parse(line);
        if (e.session_id !== sessionId) continue;
        this.trackGap(e);
        if (e.event === 'user_event' && Number.isSafeInteger(e.sequence)) this.events.push(e);
        if (e.event === 'gap_check') this.gapCheck = e;
        if (e.event === 'reviewer') this.reviewer = e.choice;
        if (e.event === 'user_event' && e.kind === 'gap_check')
          this.gapCheck = { status: 'checking', revision: e.revision };
        if (e.event === 'submission_discovered') this.discovered.set(e.sequence, e.at);
      } catch {
        /* A truncated final log line is not interview state. */
      }
    }
    this.sequence = Math.max(0, ...this.events.map(e => e.sequence));
  }
  // One optional review per session. Rebuild durations from the same events on restart.
  trackGap(e) {
    if ((e.event === 'user_event' && e.kind === 'gap_check') ||
        (e.event === 'gap_check' && e.status === 'checking'))
      this.gapTiming = { started_at: e.at };
    const t = this.gapTiming;
    if (!t || t.elapsed_ms != null) return;
    if (e.event === 'reviewer') {
      const stage = e.choice?.stage;
      if (stage === 'ready') {
        t.ready_at = e.at;
        t.selection_ms = Math.max(0, e.at - t.started_at);
      }
      if (stage === 'running') {
        t.run_at = e.at;
        if (t.ready_at != null) t.ready_to_run_ms = Math.max(0, e.at - t.ready_at);
      }
      if (['reviewed', 'failed'].includes(stage) && t.run_at != null) {
        t.returned_at = e.at;
        t.run_ms = Math.max(0, e.at - t.run_at);
      }
    }
    if ((e.event === 'gap_check' && ['clear','asked','skipped','unavailable'].includes(e.status)) ||
        (e.event === 'user_event' && e.kind === 'request_plan')) {
      t.elapsed_ms = Math.max(0, e.at - t.started_at);
      if (t.returned_at != null) t.after_return_ms = Math.max(0, e.at - t.returned_at);
    }
  }
  append(event, detail = {}, at = Date.now()) {
    const entry = {
      ...detail,
      event,
      at,
      at_iso: new Date(at).toISOString(),
      session_id: this.sessionId,
      instance_id: this.instanceId
    };
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, JSON.stringify(entry) + '\n', 'utf8');
    this.trackGap(entry);
    return entry;
  }
  user(kind, tree) {
    const e = this.append('user_event', {
      kind,
      sequence: ++this.sequence,
      revision: tree.revision,
      round: tree.current_round,
      ready_for_ai: tree.status === 'active' && tree.nodes.every(n => n.status === 'answered')
    });
    this.events.push(e);
    if (kind === 'gap_check') this.gapCheck = { status: 'checking', revision: e.revision };
    return e;
  }
  recordGapCheck(status, revision) {
    this.gapCheck = this.append('gap_check', { status, revision });
  }
  recordReviewer(choice, revision) {
    this.append('reviewer', { choice, revision });
    this.reviewer = choice;
  }
  after(sequence, revision) {
    return this.events.filter(
      e => e.sequence > sequence && (revision === undefined || e.revision > revision ||
        (['reviewer','request_ideas'].includes(e.kind) && e.revision === revision))
    );
  }
}
