import http from 'node:http';
import { once } from 'node:events';
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { isMain } from './entry.mjs';
import {
  InputError,
  assertWritable,
  validateTree,
  submitRound,
  updatePremises,
  editDecision,
  reopenDecision,
  publishRound,
  finish,
  roundResult
} from './model.mjs';
import { DocumentBridge } from './document.mjs';
import { readLoopFrame, upgradeReader } from './loop-progress.mjs';
import { InterviewProgress, HEARTBEAT_INTERVAL_MS } from './progress.mjs';
import { assistantConnection, assistantSilenceSeconds, gapTimeoutMs } from '../assets/presentation.mjs';
import { gapCheckContext, interviewContext } from './context.mjs';
import { recommendationReader } from './recommendations.mjs';
import { RuntimeLog } from './runtime-log.mjs';
import { changeReviewer, reviewPreference } from './review-choice.mjs';

// Chromium main: net/base/port_util.cc kRestrictedPorts, copied 2026-11-19 (excluding 0).
const BROWSER_RESTRICTED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102,
  103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465,
  512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993,
  995, 1719, 1720, 1723, 2049, 3659, 4045, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
  6697, 10080
]);
const PORT_ATTEMPTS = 10;

export function isBrowserRestrictedPort(port) {
  return BROWSER_RESTRICTED_PORTS.has(port);
}

export async function selectBrowserPort(bind, close) {
  for (let attempt = 0; attempt < PORT_ATTEMPTS; attempt++) {
    const port = await bind();
    if (!isBrowserRestrictedPort(port)) return port;
    await close();
  }
  throw new Error(
    `自动选端口连续 ${PORT_ATTEMPTS} 次都分配到浏览器会拒绝打开的端口，请重试或用 --port 指定其他端口。`
  );
}

async function main() {
  const arg = (key, fallback) => {
    const i = process.argv.indexOf(key);
    return i < 0 ? fallback : process.argv[i + 1];
  };
  const logFile = arg('--log-file');
  if (!logFile) return serve(arg, console);

  // Claim the startup log before binding. A spawn fallback may already own it.
  closeSync(openSync(logFile, 'wx'));
  const writeLog = line => appendFileSync(logFile, line + '\n', 'utf8');
  try {
    await serve(arg, { log: writeLog, error: writeLog });
  } catch (error) {
    writeLog(error.stack ?? error.message);
    process.exitCode = 1;
  }
}

async function serve(arg, output) {
  if (!arg('--state')) {
    output.error('Usage: node server.mjs --state <tree.json> [--port 0] [--wait-ms 25000]');
    process.exit(1);
  }
  const port = Number(arg('--port', 0));
  if (isBrowserRestrictedPort(port)) {
    output.error(`浏览器会拒绝打开这个端口（${port}），请换一个。`);
    process.exitCode = 1;
    return;
  }
  const stateFile = resolve(arg('--state')),
    waitMs = Number(arg('--wait-ms', 25000));
  if (!Number.isInteger(waitMs) || waitMs < 10 || waitMs > 300000)
    throw new Error('wait-ms must be 10..300000');
  let tree = validateTree(JSON.parse(readFileSync(stateFile, 'utf8'))),
    closing = false;
  const page = readFileSync(new URL('../assets/index.html', import.meta.url));
  const css = readFileSync(new URL('../assets/style.css', import.meta.url));
  const treeScript = readFileSync(new URL('../assets/tree.mjs', import.meta.url));
  const modules = new Map(
    ['app.mjs', 'ideas.mjs', 'topics.mjs', 'presentation.mjs', 'answers.mjs', 'agent-catalog.mjs'].map(name => [
      '/' + name,
      readFileSync(new URL('../assets/' + name, import.meta.url))
    ])
  );
  const mascotImages = new Map(
    ['ask', 'bloom', 'sleep', 'wake', 'favicon'].map(expression => {
      const name = `mascot-${expression}.svg`;
      return ['/' + name, readFileSync(new URL('../assets/' + name, import.meta.url))];
    })
  );
  const documentFile = resolve(
    arg('--document', resolve(dirname(stateFile), 'outputs', 'task.html'))
  );
  const waiters = new Set();
  const aiWaiters = new Set();
  const sseClients = new Set();
  const instanceId = randomUUID();
  let stateCache = { revision: -1, buf: null };
  let guidanceCache = { revision: -1, buf: null };
  function invalidateCaches() {
    stateCache = { revision: -1, buf: null };
    guidanceCache = { revision: -1, buf: null };
  }
  function broadcastChange(kind = 'state') {
    if (!sseClients.size || closing) return;
    const payload = `event: change\ndata: ${JSON.stringify({
      kind,
      revision: tree.revision,
      doc_sequence: documents?.sequence ?? 0,
      instance_id: instanceId
    })}\n\n`;
    for (const client of [...sseClients]) {
      if (client.destroyed || client.writableEnded) {
        sseClients.delete(client);
        continue;
      }
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  }
  const appVersion = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8')
  ).version;
  let documents;
  const runtimeLog = new RuntimeLog(
    stateFile + '.runtime-timings.jsonl',
    tree.session_id,
    instanceId
  );
  const progress = new InterviewProgress(() => tree, {
    log: runtimeLog,
    getPhase: () => documents?.phase,
    onUserEvent: () => {
      for (const waiter of aiWaiters)
        if (progress.eventsAfter(waiter.afterSequence, waiter.afterRevision).length)
          waiter.done('event');
      broadcastChange('user_event');
    }
  });
  const heartbeatSweep = setInterval(() => progress.sweep(), 1000);
  heartbeatSweep.unref();
  function save(next, cause = null) {
    validateTree(next);
    mkdirSync(dirname(stateFile), { recursive: true });
    const temp = `${stateFile}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', 'utf8');
    renameSync(temp, stateFile);
    tree = next;
    invalidateCaches();
    documents?.onMutation();
    progress.onMutation(cause);
    broadcastChange(cause ?? 'state');
    for (const waiter of [...waiters]) {
      const result = roundResult(tree, waiter.round);
      if (result) waiter.done(result);
    }
  }
  function gapCheck(data) {
    const status = progress.gapCheck;
    if (data.expected_revision !== tree.revision || tree.status !== 'active' || progress.planRequested)
      throw new InputError('访谈已变化或已要求先出方案，请丢弃查漏结果。', 409);
    if (data.action === 'enable') {
      if (status || documents.phase === 'offered')
        throw new InputError('已设置查漏或已到保存页，请先核对进度。', 409);
      // Enabling must not change the revision that browser-local drafts belong to.
      runtimeLog.recordGapCheck('enabled', tree.revision);
      broadcastChange('gap_check');
      return;
    }
    if (data.action === 'skip' && status === 'enabled') {
      runtimeLog.recordGapCheck('skipped', tree.revision);
      broadcastChange('gap_check');
      return;
    }
    if (tree.nodes.some(n => n.status !== 'answered'))
      throw new InputError('请先提交并复核全部问题。', 409);
    const fromOffer = documents.phase === 'offered';
    if (data.action === 'choose') {
      if (status || fromOffer) throw new InputError('收尾选择已变化，请重新短查。', 409);
      runtimeLog.recordGapCheck('choice', tree.revision);
      documents.control({ action: 'offer', expected_revision: tree.revision });
      broadcastChange('gap_check');
      return;
    }
    if (data.action === 'skip' && (status === 'choice' || (!status && fromOffer && tree.core_ideas))) {
      runtimeLog.recordGapCheck('skipped', tree.revision);
      if (!tree.core_ideas) documents.onMutation();
      progress.userEvent('reviewer');
      broadcastChange('gap_check');
      return;
    }
    if (data.action === 'start') {
      if (progress.ideasRequested) throw new InputError('已进入核心想法核对，不能重新查漏。', 409);
      if (!['choice', 'enabled'].includes(status) && (status || !fromOffer))
        throw new InputError('仅在收尾时查漏一次。', 409);
      // Withdraw an outstanding offer and invalidate old save requests before notifying the host.
      const next = { ...tree, revision: tree.revision + 1 };
      if (data.ideas !== undefined && !fromOffer) next.core_ideas = { proposed: data.ideas };
      save(next, fromOffer ? 'gap_check' : null);
      if (!fromOffer) {
        runtimeLog.recordGapCheck('checking', tree.revision);
        if (status === 'choice') progress.userEvent('reviewer');
        broadcastChange('gap_check');
      }
      progress.renewWorkLease();
      return;
    }
    if (status !== 'checking') throw new InputError('当前没有进行中的查漏。', 409);
    if (['ask', 'clear'].includes(data.action) && runtimeLog.reviewer?.stage !== 'reviewed')
      throw new InputError('尚未取得所选审查者的结果，可以跳过或标记不可用。', 409);
    if (data.action === 'ask') {
      if (!Array.isArray(data.nodes) || data.nodes.length < 1 || data.nodes.length > 3)
        throw new InputError('查漏只补问一轮，每轮 1–3 题。');
      save(publishRound(tree, data));
      runtimeLog.recordGapCheck('asked', tree.revision);
    } else {
      if (!['clear', 'unavailable', 'skip'].includes(data.action))
        throw new InputError('未知查漏操作。');
      runtimeLog.recordGapCheck(data.action === 'skip' ? 'skipped' : data.action, tree.revision);
      // No follow-up is pending. Return to save without generating a proposal.
      documents.control({ action: 'offer', expected_revision: tree.revision });
      if (data.action === 'skip') progress.userEvent('reviewer');
    }
    progress.renewWorkLease();
  }
  function requestPlan(data) {
    if (tree.status !== 'active' || progress.planRequested)
      throw new InputError('当前不能重复请求出方案。', 409);
    if (data.expected_revision !== tree.revision || data.round !== tree.current_round)
      throw new InputError('轮次或答案有变动，请重新确认。', 409);
    const open = tree.nodes.filter(n => n.status !== 'answered');
    if (open.some(n => n.round !== tree.current_round || n.status !== 'pending'))
      throw new InputError('请先提交以前的回答并复核黄叶。', 409);
    if (!Array.isArray(data.answers)) throw new InputError('answers must be an array');

    const pending = new Map(open.map(n => [n.id, n]));
    const drafts = new Map();
    for (const entry of data.answers) {
      if (!pending.has(entry?.id) || drafts.has(entry.id))
        throw new InputError('submit unique drafts for open questions of this round');
      drafts.set(entry.id, entry.answer);
    }
    const answers = [];
    function addAnswer(id) {
      const node = pending.get(id);
      if (!node) return;
      pending.delete(id);
      // A first round may contain dependencies within the same round.
      for (const dependency of node.depends_on) addAnswer(dependency);
      answers.push({
        id,
        answer: drafts.has(id) ? drafts.get(id) : { option_ids: [], text: '', deferred: true }
      });
    }
    for (const node of open) addAnswer(node.id);
    const next = answers.length
      ? submitRound(tree, { ...data, answers })
      : { ...tree, revision: tree.revision + 1 };
    delete next.core_ideas;
    save(next, 'request_plan');
  }
  function json(res, status, value) {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-grow-me-instance': instanceId
    });
    res.end(JSON.stringify(value));
  }
  function sessionFinished() {
    return tree.schema_version === 1 || ['ready', 'closed'].includes(documents.phase);
  }
  function waitForAiEvent(res, { afterSequence, afterRevision, ownerPid }) {
    const send = status => {
      if (status === 'event' && !res.destroyed && !res.writableEnded) progress.renewWorkLease();
      json(res, 200, { status });
    };
    if (closing) return send('service_closed');
    if (sessionFinished()) return send('session_finished');
    progress.reportCheck(ownerPid);
    if (progress.eventsAfter(afterSequence, afterRevision).length) return send('event');
    const cleanup = () => {
      clearTimeout(timer);
      aiWaiters.delete(waiter);
    };
    const waiter = {
      afterSequence,
      afterRevision,
      done(status) {
        cleanup();
        send(status);
      }
    };
    const timer = setTimeout(() => waiter.done('pending'), Math.min(waitMs, HEARTBEAT_INTERVAL_MS));
    aiWaiters.add(waiter);
    res.once('close', cleanup);
  }
  async function body(req) {
    if (!(req.headers['content-type'] ?? '').startsWith('application/json'))
      throw new InputError('use application/json', 415);
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 131072) throw new InputError('body too large', 413);
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new InputError('invalid JSON');
    }
  }
  function stop() {
    if (closing) return;
    closing = true;
    progress.close();
    clearInterval(heartbeatSweep);
    documents?.closeWaiters();
    for (const waiter of [...waiters])
      waiter.done({ status: 'closed', round: waiter.round, revision: tree.revision });
    for (const waiter of aiWaiters) waiter.done('service_closed');
    for (const client of [...sseClients]) {
      try {
        client.end();
      } catch {}
    }
    sseClients.clear();
    server.close();
    server.closeIdleConnections();
    setTimeout(() => server.closeAllConnections(), 1000).unref();
  }
  documents = new DocumentBridge({
    getTree: () => tree,
    save,
    file: documentFile,
    stop,
    onEvent: (event, detail) => runtimeLog.append(event, detail),
    onChange: () => broadcastChange('document')
  });
  if (tree.status === 'active' && (tree.core_ideas || progress.gapCheck === 'choice') &&
      !['checking', 'enabled'].includes(progress.gapCheck))
    documents.control({ action: 'offer', expected_revision: tree.revision });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy':
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'"
        });
        return res.end(page);
      }
      if (req.method === 'GET' && url.pathname === '/style.css') {
        res.writeHead(200, {
          'content-type': 'text/css; charset=utf-8',
          'cache-control': 'no-store'
        });
        return res.end(css);
      }
      if (req.method === 'GET' && url.pathname === '/tree.mjs') {
        res.writeHead(200, {
          'content-type': 'text/javascript; charset=utf-8',
          'cache-control': 'no-store'
        });
        return res.end(treeScript);
      }
      if (req.method === 'GET' && modules.has(url.pathname)) {
        res.writeHead(200, {
          'content-type': 'text/javascript; charset=utf-8',
          'cache-control': 'no-store'
        });
        return res.end(modules.get(url.pathname));
      }
      if (req.method === 'GET' && mascotImages.has(url.pathname)) {
        res.writeHead(200, {
          'content-type': 'image/svg+xml',
          'cache-control': 'no-cache'
        });
        return res.end(mascotImages.get(url.pathname));
      }
      if (req.method === 'GET' && url.pathname === '/events') {
        if (closing) return json(res, 503, { error: 'service closing' });
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store',
          connection: 'keep-alive',
          'x-grow-me-instance': instanceId
        });
        res.write(
          `event: ready\ndata: ${JSON.stringify({
            revision: tree.revision,
            doc_sequence: documents.sequence,
            instance_id: instanceId
          })}\n\n`
        );
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/document/status') {
        const status = documents.status();
        const preference = reviewPreference(runtimeLog.reviewer, tree.session_id);
        if (preference && ['asked', 'clear'].includes(runtimeLog.gapCheck?.status))
          status.reviewer_preference = preference;
        return json(res, 200, status);
      }
      if (req.method === 'GET' && url.pathname === '/progress') {
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'x-grow-me-instance': instanceId,
          'x-grow-me-revision': String(tree.revision),
          'x-grow-me-doc-seq': String(documents.sequence)
        });
        return res.end(JSON.stringify(progress.status()));
      }
      if (req.method === 'GET' && url.pathname === '/document/wait')
        return documents.wait(req, res, Number(url.searchParams.get('after') ?? 0), waitMs, json);
      if (req.method === 'GET' && url.pathname === '/document/loop-progress') {
        let frame = '';
        if (documents.phase === 'ready') {
          try { frame = readLoopFrame(documentFile); } catch { /* optional local progress */ }
        }
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
          'content-security-policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; frame-ancestors 'self'"
        });
        return res.end(frame);
      }
      if (req.method === 'GET' && url.pathname === '/document') {
        if (url.searchParams.has('resource')) {
          const resource = documents.resource(url.searchParams.get('resource'));
          res.writeHead(200, {
            'content-type': resource.type,
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            ...(resource.type === 'application/zip'
              ? {
                  'content-disposition':
                    "attachment; filename*=UTF-8''" + encodeURIComponent(resource.name)
                }
              : {})
          });
          return res.end(resource.content);
        }
        let content = url.searchParams.has('download')
          ? documents.read()
          : documents.html(url.searchParams.get('chapter'));
        if (!url.searchParams.has('download') && documents.phase === 'ready') {
          try { content = upgradeReader(content, documentFile); } catch { /* preserve the original offline view */ }
        }
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy':
            "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; frame-src 'self'; frame-ancestors 'none'",
          ...(url.searchParams.has('download')
            ? { 'content-disposition': 'attachment; filename="task.html"' }
            : {})
        });
        return res.end(content);
      }
      if (req.method === 'GET' && url.pathname === '/state') {
        const etag = `"${instanceId}:${tree.revision}"`;
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, {
            etag,
            'cache-control': 'no-store',
            'x-grow-me-instance': instanceId
          });
          return res.end();
        }
        if (stateCache.revision !== tree.revision || !stateCache.buf) {
          stateCache = { revision: tree.revision, buf: Buffer.from(JSON.stringify(tree)) };
        }
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          etag,
          'x-grow-me-instance': instanceId
        });
        return res.end(stateCache.buf);
      }
      if (req.method === 'GET' && url.pathname === '/guidance') {
        const etag = `"${instanceId}:${tree.revision}"`;
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, {
            etag,
            'cache-control': 'no-store',
            'x-grow-me-instance': instanceId
          });
          return res.end();
        }
        if (guidanceCache.revision !== tree.revision || !guidanceCache.buf) {
          const recommendation = recommendationReader(tree);
          guidanceCache = {
            revision: tree.revision,
            buf: Buffer.from(
              JSON.stringify({
                session_id: tree.session_id,
                revision: tree.revision,
                recommendations: Object.fromEntries(
                  tree.nodes
                    .filter(n => n.recommendation)
                    .map(n => [n.id, recommendation(n)])
                )
              })
            )
          };
        }
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          etag,
          'x-grow-me-instance': instanceId
        });
        return res.end(guidanceCache.buf);
      }
      if (req.method === 'GET' && url.pathname === '/recovery') {
        const ai = progress.status().ai;
        return json(res, 200, {
          session_id: tree.session_id,
          schema_version: tree.schema_version,
          revision: tree.revision,
          current_round: tree.current_round,
          instance_id: instanceId,
          app_version: appVersion,
          read_only: tree.schema_version === 1,
          state_file: stateFile,
          document_file: documentFile,
          timing_file: runtimeLog.file,
          document_phase: documents.phase,
          heartbeat_ids: [...progress.heartbeats.keys()],
          heartbeats: [...progress.heartbeats].map(([id, h]) => ({
            id,
            owner_pid: h.ownerPid,
            lease_until: h.leaseUntil,
            last_pulse_at: h.lastPulseAt
          })),
          ai
        });
      }
      if (req.method === 'GET' && url.pathname === '/context')
        return json(res, 200, interviewContext(tree));
      if (req.method === 'GET' && url.pathname === '/gap-check') {
        if (tree.status !== 'active' || progress.gapCheck !== 'checking' ||
            !['ready', 'running', 'reviewed'].includes(runtimeLog.reviewer?.stage))
          throw new InputError('请先选择并核对审查者。', 409);
        return json(res, 200, gapCheckContext(tree));
      }
      if (req.method === 'GET' && url.pathname === '/wait') {
        const round = Number(url.searchParams.get('round'));
        if (!Number.isInteger(round) || round < 1)
          throw new InputError('round must be a positive integer');
        const result = roundResult(tree, round);
        if (result) return json(res, 200, result);
        const waiter = {
          round,
          done: value => {
            clearTimeout(timer);
            waiters.delete(waiter);
            json(res, 200, value);
          }
        };
        const timer = setTimeout(
          () =>
            waiter.done({
              status: 'pending',
              round,
              revision: tree.revision,
              review_ids: tree.nodes.filter(n => n.status === 'needs_review').map(n => n.id)
            }),
          waitMs
        );
        waiters.add(waiter);
        res.on('close', () => {
          clearTimeout(timer);
          waiters.delete(waiter);
        });
        return;
      }
      if (req.method === 'POST') {
        const allowedOrigin = `http://127.0.0.1:${server.address().port}`;
        if (req.headers.origin && req.headers.origin !== allowedOrigin)
          throw new InputError('foreign origin', 403);
        const data = await body(req);
        if (tree.schema_version === 2 && data.expected_session_id !== tree.session_id)
          throw new InputError(
            'session changed; read /state and verify identity before writing',
            409
          );
        if (['/ai/check', '/ai/wait'].includes(url.pathname)) {
          if (
            data.expected_session_id !== tree.session_id ||
            data.expected_revision !== tree.revision ||
            data.expected_instance_id !== instanceId
          )
            throw new InputError('query identity or revision changed; repeat the short check', 409);
          for (const key of ['after_sequence', 'after_revision'])
            if (data[key] !== undefined && (!Number.isSafeInteger(data[key]) || data[key] < 0))
              throw new InputError('invalid event cursor', 400);
          if (
            data.owner_pid !== undefined &&
            (!Number.isSafeInteger(data.owner_pid) || data.owner_pid <= 0)
          )
            throw new InputError('invalid owner pid', 400);
          const cursor = {
            afterSequence: data.after_sequence ?? 0,
            afterRevision: data.after_revision,
            ownerPid: data.owner_pid
          };
          if (url.pathname === '/ai/wait') return waitForAiEvent(res, cursor);
          const checked = progress.checkIn(cursor);
          broadcastChange('ai_check');
          return json(res, 200, checked);
        }
        if (['/ai/heartbeat', '/ai/telemetry', '/ai/work'].includes(url.pathname)) {
          if (
            data.expected_session_id !== tree.session_id ||
            data.expected_revision !== tree.revision ||
            data.expected_instance_id !== instanceId
          )
            throw new InputError('runtime identity changed; repeat with current metadata', 409);
          if (url.pathname === '/ai/heartbeat') {
            if (
              typeof data.heartbeat_id !== 'string' ||
              !/^[a-zA-Z0-9-]{1,80}$/.test(data.heartbeat_id) ||
              !['pulse', 'stop'].includes(data.action ?? 'pulse')
            )
              throw new InputError('invalid heartbeat', 400);
            const existing = progress.heartbeats.get(data.heartbeat_id);
            // A cancelled review must not keep a later round looking active.
            if (data.action !== 'stop' && data.review_ticket !== undefined &&
                (progress.gapCheck !== 'checking' || runtimeLog.reviewer?.stage !== 'running' ||
                 data.review_ticket !== runtimeLog.reviewer.ticket)) {
              if (existing?.ownerPid === data.owner_pid) progress.endHeartbeat(data.heartbeat_id, 'requested');
              return json(res, 200, { active: false });
            }
            if (
              data.action !== 'stop' &&
              !progress.ended.has(data.heartbeat_id) &&
              (!Number.isSafeInteger(data.owner_pid) || data.owner_pid <= 0)
            )
              throw new InputError('heartbeat requires owner pid', 400);
            if (existing && data.action !== 'stop' && existing.ownerPid !== data.owner_pid)
              throw new InputError('heartbeat owner changed', 409);
            if (
              data.reason !== undefined &&
              !['requested', 'owner_exited', 'terminated'].includes(data.reason)
            )
              throw new InputError('invalid stop reason', 400);
            const ended = closing || sessionFinished();
            if (ended) progress.endHeartbeat(data.heartbeat_id, 'session_finished');
            const active =
              !ended &&
              progress.heartbeat(data.heartbeat_id, data.action, {
                // Only the verified running reviewer can get a longer lease, never a client-supplied duration.
                reviewTimeoutMs: data.action !== 'stop' && data.review_ticket !== undefined
                  ? gapTimeoutMs(runtimeLog.reviewer.effort) : 0,
                ownerPid: data.owner_pid,
                reason: data.reason
              });
            broadcastChange('heartbeat');
            return json(res, 200, {
              session_id: tree.session_id,
              revision: tree.revision,
              instance_id: instanceId,
              active,
              lease_until: progress.heartbeats.get(data.heartbeat_id)?.leaseUntil ?? null
            });
          }
          if (url.pathname === '/ai/telemetry') {
            if (
              !['pause_shown', 'pause_cleared'].includes(data.event) ||
              typeof data.page_id !== 'string' ||
              data.page_id.length > 80
            )
              throw new InputError('invalid UI timing', 400);
            const { ai, stage } = progress.status(),
              eligible =
                stage === 'thinking' || ['requested', 'generating'].includes(documents.phase);
            if (
              data.event === 'pause_shown' &&
              (!eligible ||
                assistantConnection(ai, Infinity) !== 'paused' ||
                data.last_check_at !== ai.last_check_at)
            )
              return json(res, 200, { recorded: false });
            runtimeLog.append(data.event, {
              revision: tree.revision,
              page_id: data.page_id,
              seconds_without_ai: assistantSilenceSeconds(ai)
            });
            return json(res, 200, { recorded: true });
          }
          if (
            typeof data.operation_id !== 'string' ||
            !/^[a-zA-Z0-9-]{1,80}$/.test(data.operation_id) ||
            !['start', 'end'].includes(data.action)
          )
            throw new InputError('invalid work timing', 400);
          if (data.action === 'start') {
            const targeted = data.targeted === true && data.final_round !== true;
            const pending = tree.nodes.some(n => n.round === tree.current_round && n.status === 'pending');
            if (
              tree.status !== 'active' ||
              progress.planRequested || documents.phase === 'offered' ||
              tree.nodes.some(n => n.status === 'needs_review') ||
              (targeted ? pending || progress.gapCheck === 'checking' : !pending || data.final_round !== true)
            )
              throw new InputError(
                'use targeted reads between rounds or final-round reads while answering',
                409
              );
            if (progress.work.has(data.operation_id))
              throw new InputError('work already started', 409);
            const mode = targeted ? 'fact' : 'final';
            progress.work.set(data.operation_id, { at: Date.now(), mode, revision: tree.revision });
            runtimeLog.append('code_read_start', {
              mode,
              revision: tree.revision,
              operation_id: data.operation_id
            });
          } else {
            const started = progress.work.get(data.operation_id);
            if (started === undefined) throw new InputError('unknown work operation', 409);
            runtimeLog.append('code_read_end', {
              revision: tree.revision,
              operation_id: data.operation_id,
              mode: started.mode,
              start_revision: started.revision,
              elapsed_ms: Date.now() - started.at,
              exit_code: Number.isInteger(data.exit_code) ? data.exit_code : null
            });
            progress.work.delete(data.operation_id);
          }
          return json(res, 200, { ok: true });
        }
        if (!(url.pathname === '/document/control' && data.action === 'close'))
          assertWritable(tree);
        if (url.pathname === '/reviewer' || url.pathname === '/ai/reviewer') {
          const fromHost = url.pathname === '/ai/reviewer';
          const current = progress.status().reviewer;
          if (!current || data.expected_revision !== tree.revision ||
              (fromHost && (req.headers.origin || data.expected_instance_id !== instanceId)))
            throw new InputError('查漏状态已变，请重新短查。', 409);
          const next = changeReviewer(current, data, fromHost);
          runtimeLog.recordReviewer(next, tree.revision);
          if (fromHost) progress.renewWorkLease();
          if (!fromHost) progress.userEvent('reviewer');
          broadcastChange('reviewer');
          return json(res, 200, { reviewer: next, gap_timing: runtimeLog.gapTiming });
        }
        if (url.pathname === '/gap-check') {
          gapCheck(data);
          return json(res, 200, { revision: tree.revision, gap_check: progress.gapCheck,
            ...(runtimeLog.gapTiming && { gap_timing: runtimeLog.gapTiming }) });
        }
        if (['choice','checking'].includes(progress.gapCheck) && ['/round', '/finish', '/premises'].includes(url.pathname))
          throw new InputError('请通过 /gap-check 提交本次结果或跳过查漏。', 409);
        if (url.pathname === '/document/control') {
          if (data.action === 'request_ideas') {
            if (req.headers.origin !== allowedOrigin) throw new InputError('请在访谈页面选择核对核心想法。', 403);
            if (tree.status !== 'active' || progress.planRequested || progress.ideasRequested ||
                data.expected_revision !== tree.revision || documents.phase !== 'offered' ||
                ['checking','enabled'].includes(progress.gapCheck))
              throw new InputError('当前无法开始核对，请刷新页面。', 409);
            if (!progress.gapCheck || progress.gapCheck === 'choice') runtimeLog.recordGapCheck('skipped', tree.revision);
            // An older interview may already have a draft. Otherwise withdraw
            // the save offer while the host prepares it, preserving the answers.
            if (!tree.core_ideas) documents.onMutation();
            progress.userEvent('request_ideas');
            broadcastChange('request_ideas');
            return json(res, 200, documents.status());
          }
          if (data.action === 'offer' && ['enabled', 'checking', 'choice'].includes(progress.gapCheck))
            throw new InputError('请先通过 /gap-check 开始或结束本次查漏。', 409);
          if (data.action === 'offer' && progress.ideasRequested && !progress.planRequested &&
              !tree.core_ideas && data.ideas === undefined) data.ideas = [];
          if (data.action === 'offer' && data.ideas !== undefined) {
            if (documents.phase === 'offered' && tree.core_ideas)
              throw new InputError('本版核心想法已提交，请等待用户确认。', 409);
            if (progress.planRequested || data.expected_revision !== tree.revision ||
                tree.status !== 'active' || tree.nodes.some(n => n.status !== 'answered'))
              throw new InputError('请按最新回答重新收尾，提前结束时不再发起确认。', 409);
            const reviewed = progress.gapCheck === 'clear';
            if (progress.ideasRequested && Array.isArray(data.ideas)) {
              const size = value => typeof value === 'string' ? Array.from(value).length : 0;
              if (data.ideas.some(i => size(i?.title) > 32 || size(i?.reason) > 60) ||
                  data.ideas.reduce((n,i) => n + size(i?.title) + size(i?.reason), 0) > 200)
                throw new InputError('请精简归纳。每条结论最多 32 字、理由最多 60 字，总计最多 200 字，保留用户原话。');
            }
            save({ ...tree, revision: tree.revision + 1, core_ideas: { proposed: data.ideas } });
            if (reviewed) runtimeLog.recordGapCheck('clear', tree.revision);
            data.expected_revision = tree.revision;
          }
          if (data.action === 'save' && data.confirm_ideas === true && req.headers.origin !== allowedOrigin)
            throw new InputError('请在访谈页面确认核心想法。', 403);
          if (data.action === 'save' && data.confirm_ideas === true && !progress.ideasRequested)
            throw new InputError('请先选择核对核心想法。', 409);
          if (data.action === 'save' && !progress.ideasRequested && req.headers.origin === allowedOrigin)
            data.omit_proposal = true;
          const result = documents.control(data);
          if (['save', 'retry'].includes(data.action)) progress.userEvent(data.action);
          else if (data.action !== 'close') progress.renewWorkLease();
          if (sessionFinished()) {
            // Ready ends AI waiting and heartbeats while the preview session stays open.
            if (documents.phase === 'closed') progress.close();
            else progress.closeHeartbeats();
            for (const waiter of aiWaiters) waiter.done('session_finished');
          }
          return json(res, 200, result);
        }
        if (url.pathname === '/submit') save(submitRound(tree, data), 'submit');
        else if (url.pathname === '/request-plan') requestPlan(data);
        else if (url.pathname === '/premises') {
          const next = updatePremises(tree, data);
          if (next !== tree) save(next, 'premises');
        }
        else if (url.pathname === '/decision') save(editDecision(tree, data), 'review');
        else if (url.pathname === '/reopen') save(reopenDecision(tree, data), 'reopen');
        else if (url.pathname === '/round') {
          if (tree.status === 'active' && progress.planRequested)
            throw new InputError('用户已确认先出方案，请进入保存流程。', 409);
          save(publishRound(tree, data));
          progress.renewWorkLease();
        } else if (url.pathname === '/finish') {
          save(finish(tree, { expected_revision: data.expected_revision }));
          for (const waiter of aiWaiters) waiter.done('session_finished');
          json(res, 200, { status: 'complete', revision: tree.revision });
          setImmediate(stop);
          return;
        } else throw new InputError('not found', 404);
        return json(res, 200, { ok: true, revision: tree.revision });
      }
      throw new InputError('not found', 404);
    } catch (error) {
      json(res, error instanceof InputError ? error.code : 500, { error: error.message });
    }
  });
  server.requestTimeout = 0;
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  const bind = async () => {
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
  };
  const close = promisify(server.close.bind(server));
  const reportError = error => {
    output.error(error.message);
    process.exitCode = 1;
  };
  let boundPort;
  try {
    boundPort = port === 0 ? await selectBrowserPort(bind, close) : await bind();
  } catch (error) {
    reportError(error);
    return;
  }
  server.on('error', reportError);
  if (!sessionFinished()) progress.renewWorkLease();
  output.log(
    JSON.stringify({
      url: `http://127.0.0.1:${boundPort}`,
      port: boundPort,
      pid: process.pid,
      instance_id: instanceId,
      app_version: appVersion,
      session_id: tree.session_id,
      schema_version: tree.schema_version,
      revision: tree.revision,
      current_round: tree.current_round,
      state_file: stateFile,
      document_file: documentFile
    })
  );
}

if (isMain(import.meta.url)) await main();
