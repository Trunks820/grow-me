import { createDecisionTree } from './tree.mjs';
import { createIdeaSheet, createPremisesSheet } from './ideas.mjs';
import { chapters, displayAnswer } from './topics.mjs';
import { publicError, assistantConnection, reviewComparison, gapTimeoutMs } from './presentation.mjs';
import {
  canRephrase,
  isDeferred,
  isReplaceableOnRephrase,
  isUnclear,
  isUnresolved,
  replacedQuestionIds,
  selectionValid,
  supersededBy
} from './answers.mjs';

const card = document.querySelector('#card'),
  dialog = document.querySelector('#node-dialog'),
  mascot = document.querySelector('#mascot'),
  planMascot = document.querySelector('#plan-mascot'),
  bubbleLink = document.querySelector('#bubble-link'),
  reminderButton = document.querySelector('#copy-reminder'),
  presencePanel = document.querySelector('#ai-presence'),
  presenceMascot = document.querySelector('#presence-mascot'),
  presenceImage = presenceMascot.querySelector('img'),
  presenceBubble = document.querySelector('#presence-bubble'),
  presenceCopy = document.querySelector('#presence-copy'),
  presenceReminder = document.querySelector('#presence-reminder'),
  presenceRetry = document.querySelector('#presence-retry'),
  deliveryPanel = document.querySelector('#round-delivery'),
  deliveryArt = document.querySelector('.delivery-art'),
  deliveryCopy = document.querySelector('#round-delivery-copy'),
  deliveryClock = document.querySelector('#round-delivery-clock'),
  deliveryRing = document.querySelector('.delivery-ring'),
  deliveryUndo = document.querySelector('#round-delivery-undo'),
  treeViewport = document.querySelector('.tree-viewport'),
  treeCanvas = document.querySelector('#tree-canvas'),
  completionMascot = document.querySelector('#completion-mascot'),
  sheetLayout = matchMedia('(max-width: 720px)'),
  reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const drafts = new Map(),
  working = new Map();
const deliveryDelay = 5000;
const replyDelay = 1500;
let delivery = null;
const bloomReplies = [
  '记下啦，这里又开了一朵花。',
  '收到，树又长了一点。',
  '这一题有答案了，花也开了。',
  '好呀，这朵花开得正好。'
];
const deferredReplies = [
  '记下了，先放一放。',
  '这题留着，想好了再回来。',
  '好，这里先按个暂停。',
  '先留个记号，回头再聊。'
];
let noteId = null,
  noteMode = 'read',
  noteRevision = null,
  noteBusy = false,
  noteFrame = 0,
  askNext = false,
  replyTimer = null,
  bloomReplyIndex = 0,
  deferredReplyIndex = 0,
  advanceId = null,
  lastAnsweredId = null,
  resumeDelivery = null;
let guidance = {};
let aiActivity = null,
  aiInstance = null,
  aiOpenedAt = performance.now(),
  assistantDisplay = 'inactive',
  presence = null,
  wakeTimer = null,
  reportedPause = false;
const pageId = crypto.randomUUID();
let state,
  draftsSaved = false,
  documentState = { phase: 'idle' },
  planRequested = false,
  ideasRequested = false,
  gapCheck = null,
  reviewer = null,
  busy = false,
  waitingSince = null,
  documentSince = null,
  documentKey = null,
  stopped = false,
  returnFocus = null,
  rendering = false,
  renderFailed = false,
  refreshSequence = 0,
  appliedRefresh = 0,
  messageTimer;
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
const message = (text, error = false) => {
  const n = document.querySelector('#message');
  clearTimeout(messageTimer);
  n.textContent = text ? publicError(text) : '';
  n.setAttribute('role', error ? 'alert' : 'status');
  if (text)
    messageTimer = setTimeout(() => {
      n.textContent = '';
    }, 8000);
};
const view = createDecisionTree(document.querySelector('#decision-tree'), {
  onNode: openNode,
  onFruit: openFruit,
  onCameraChange: syncNotePosition
});
// Bake a deterministic warm paper-grain tile once on startup instead of running a live fullscreen SVG feTurbulence filter.
(function bakePaperGrain() {
  const host = document.querySelector('.paper-grain');
  if (!host) return;
  try {
    const size = 128,
      tile = document.createElement('canvas');
    tile.width = tile.height = size;
    const ctx = tile.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(size, size),
      data = img.data;
    let s = 3;
    for (let i = 0; i < data.length; i += 4) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      const v = (s >>> 0) / 4294967295;
      data[i] = 102;
      data[i + 1] = 92;
      data[i + 2] = 77;
      data[i + 3] = Math.round(v * 23);
    }
    ctx.putImageData(img, 0, 0);
    host.style.backgroundImage = `url(${tile.toDataURL('image/png')})`;
  } catch {}
})();
// A visible, half-open question bud; branch geometry and the seeded renderer stay unchanged.
document.querySelector('#tree-bud').innerHTML =
  `<g transform="scale(1.4)"><path d="M0 6 Q1 3 0 1" fill="none" stroke="#827d58" stroke-width=".9"/>
<path d="M0 4 C-3 1 -3 -4 0 -7 C3 -4 3 1 0 4Z" fill="#f8eed9" stroke="#9b8663" stroke-width=".65"/>
<path d="M0 5 C-5 3 -6 -1 -5 -4 C-2 -4 0 0 0 5Z" fill="#c9b78d" stroke="#8e7e5e" stroke-width=".7"/>
<path d="M0 5 C5 3 6 -1 5 -4 C2 -4 0 0 0 5Z" fill="#e4d3ae" stroke="#8e7e5e" stroke-width=".7"/>
<path d="M-3 4 Q0 7 3 4" fill="none" stroke="#898261" stroke-width=".8"/></g>`;
const ready = n => {
  const prereqs =
    n.rephrases && !n.depends_on.includes(n.rephrases)
      ? [...n.depends_on, n.rephrases]
      : n.depends_on;
  return prereqs.every(id => state.nodes.find(p => p.id === id)?.status === 'answered');
};
const valid = (n, a) => ready(n) && selectionValid(n, a);
const openQuestions = () =>
  state.nodes.filter(n => n.round === state.current_round && n.status === 'pending');
const draftStorageKey = () => `grow-me:drafts:${state.session_id}`;

function readSavedDrafts() {
  try {
    return JSON.parse(localStorage.getItem(draftStorageKey()));
  } catch {
    return null;
  }
}
function removeStaleDrafts(saved) {
  if (saved?.revision < state.revision) {
    try {
      localStorage.removeItem(draftStorageKey());
    } catch {}
  }
}
function saveDrafts() {
  draftsSaved = false;
  const saved = readSavedDrafts();
  if (!drafts.size) {
    removeStaleDrafts(saved);
    return;
  }
  if (saved?.revision > state.revision) return;
  try {
    localStorage.setItem(
      draftStorageKey(),
      JSON.stringify({ revision: state.revision, answers: Object.fromEntries(drafts) })
    );
    draftsSaved = true;
  } catch {}
}
function restoreDrafts() {
  if (state.schema_version !== 2) return;
  const saved = readSavedDrafts();
  removeStaleDrafts(saved);
  if (saved?.revision !== state.revision || state.status !== 'active') return;
  for (const node of openQuestions()) {
    const answer = saved.answers?.[node.id];
    if (valid(node, answer)) {
      const { option_ids, text } = answer;
      drafts.set(node.id, {
        option_ids,
        text,
        ...(isDeferred(answer) ? { deferred: true } : {}),
        ...(isUnclear(answer) ? { unclear: true } : {})
      });
    }
  }
  draftsSaved = drafts.size > 0;
}

const reviews = () => state.nodes.filter(n => n.status === 'needs_review');
const roundCanSubmit = (pending = openQuestions()) =>
  state.schema_version === 2 &&
  state.status === 'active' &&
  !planRequested &&
  pending.length > 0 &&
  !reviews().length &&
  pending.every(n => valid(n, drafts.get(n.id)));
const isWaiting = () =>
  state?.schema_version === 2 &&
  state.status === 'active' &&
  state.nodes.every(n => n.status === 'answered');
const allSubmitted = () =>
  Boolean(state?.nodes.length) &&
  state.nodes.every(n => n.status === 'answered' && n.answer !== null);
const documentMatches = () =>
  documentState.source?.session_id === state.session_id &&
  documentState.source?.revision === state.revision;
const saveOffered = () =>
  documentState.phase === 'offered' && documentState.offered_revision === state.revision;
function navigationTarget() {
  if (state?.schema_version !== 2 || state.status !== 'active') return null;
  const review = reviews(),
    active = state.nodes.find(n => n.id === advanceId && ready(n));
  if (review.length)
    return active?.status === 'needs_review' ? active : (review.find(ready) ?? null);
  if (
    active?.status === 'pending' &&
    active.round === state.current_round &&
    (!drafts.has(active.id) || working.has(active.id))
  )
    return active;
  return openQuestions().find(n => !drafts.has(n.id) && ready(n)) ?? null;
}
function updateNavigation() {
  const targetId = noteId ?? navigationTarget()?.id;
  card.dataset.currentId = noteId ?? '';
  for (const flower of document.querySelectorAll('.tree-node')) {
    const current = flower.dataset.nodeId === targetId;
    flower.classList.toggle('is-current', flower.dataset.nodeId === noteId);
    flower.classList.toggle('is-next', current && !dialog.open);
    if (current) flower.setAttribute('aria-current', 'step');
    else flower.removeAttribute('aria-current');
  }
  const plan = card.querySelector('#request-plan');
  if (plan) plan.disabled = busy || noteMode === 'plan';
  const next = card.querySelector('#round-next');
  if (next) next.hidden = !navigationTarget();
  syncNotePosition();
}
function cancelAdvance() {
  clearTimeout(replyTimer);
  replyTimer = null;
  askNext = false;
}
function answerReply(node, answer) {
  if (isUnclear(answer)) return '好，我让 AI 换个说法再问你';
  if (isDeferred(answer)) return deferredReplies[deferredReplyIndex++ % deferredReplies.length];
  const option = node.options.find(option => option.id === answer.option_ids[0]);
  return node.reply ?? option?.reply ?? bloomReplies[bloomReplyIndex++ % bloomReplies.length];
}
function handleAnswer(node, answer) {
  cancelAdvance();
  resumeDelivery = null;
  lastAnsweredId = node.id;
  if (advanceId === node.id) advanceId = null;
  noteMode = 'reply';
  noteRevision = state.revision;
  dialog.dataset.mode = noteMode;
  const heading = el('h2', answerReply(node, answer));
  heading.id = 'node-question';
  heading.tabIndex = -1;
  document.querySelector('#node-body').replaceChildren(heading);
  document.querySelector('#node-actions').replaceChildren();
  askNext = true;
  replyTimer = setTimeout(finishAnswerReply, replyDelay);
  showNote();
}
function finishAnswerReply() {
  clearTimeout(replyTimer);
  replyTimer = null;
  if (noteRevision === state.revision && startRoundDelivery(noteId)) return;
  syncNotePosition();
}
function assistantStatus() {
  const writing =
    state?.status === 'complete' &&
    documentMatches() &&
    ['requested', 'generating'].includes(documentState.phase);
  if (state?.schema_version !== 2 || !((isWaiting() && !saveOffered()) || writing))
    return 'inactive';
  return assistantConnection(aiActivity, performance.now() - aiOpenedAt);
}
function isSleeping(status = assistantDisplay) {
  return status === 'paused' || status === 'connecting';
}
function hidePresence() {
  clearTimeout(wakeTimer);
  if (presencePanel.contains(document.activeElement)) reminderButton.focus({ preventScroll: true });
  presence = null;
  presencePanel.hidden = true;
}
function updatePresence(previousDisplay) {
  if (assistantDisplay === previousDisplay) return;
  if (isSleeping()) {
    clearTimeout(wakeTimer);
    const answered = state.nodes.filter(node => node.status === 'answered'),
      flowers = answered.filter(node => !isUnresolved(node.answer)),
      anchor = flowers.find(node => node.id === lastAnsweredId) ?? flowers.at(-1) ?? answered.at(-1);
    presence = { anchor: anchor?.id };
    presencePanel.dataset.mode = assistantDisplay;
    presenceMascot.dataset.nodeId = presence.anchor ?? '';
    presenceImage.src = '/mascot-sleep.svg';
    presenceMascot.disabled = false;
    presenceBubble.hidden = false;
    presenceRetry.hidden = true;
    presenceReminder.hidden = true;
    presenceReminder.value = '';
    presenceCopy.textContent = assistantDisplay === 'paused'
      ? 'AI 那边好像停下了，我先眯一会儿。点我叫醒'
      : 'AI 还没连上，我先眯一会儿。点我复制提醒';
    presencePanel.hidden = false;
  } else if (isSleeping(previousDisplay)) {
    const online = assistantConnection(aiActivity, Infinity) === 'connected';
    if (!online) {
      hidePresence();
      return;
    }
    if (presencePanel.contains(document.activeElement)) reminderButton.focus({ preventScroll: true });
    presencePanel.dataset.mode = 'wake';
    presenceImage.src = '/mascot-wake.svg';
    presenceMascot.disabled = true;
    presenceBubble.hidden = true;
    wakeTimer = setTimeout(hidePresence, 1000);
  }
}
function heartbeatNote() {
  const text = aiActivity?.heartbeat_active
    ? {
        questions: planRequested ? 'AI 正在准备保存' : 'AI 正在出题',
        code: 'AI 正在查代码',
        document: 'AI 正在写文档'
      }[aiActivity.heartbeat_activity]
    : null;
  return text ? '心跳报告：' + text : '';
}
function waitingHeader(title, progress) {
  if (!isSleeping()) card.append(el('h2', title, 'q'), el('p', progress, 'growth-status'));
  const note = el('p', heartbeatNote(), 'w');
  note.id = 'heartbeat-work';
  note.hidden = !note.textContent;
  card.append(note);
}

async function post(path, body) {
  if (stopped) throw Error('请先恢复原访谈，再继续操作。');
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...body, expected_session_id: state.session_id })
  });
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw Error('本机服务返回格式异常，请重试。');
  let result;
  try {
    result = await response.json();
  } catch {
    throw Error('本机服务返回格式异常，请重试。');
  }
  if (!response.ok) throw Error(publicError(result.error, '提交暂时失败，请重试。'));
  return result;
}
async function act(action) {
  if (busy) return false;
  busy = true;
  noteBusy = true;
  document
    .querySelectorAll('#card button,#node-dialog button,#node-dialog input,#node-dialog textarea')
    .forEach(b => (b.disabled = true));
  try {
    await action();
    message('');
    if (!stopped) await refresh(true);
    return true;
  } catch (error) {
    message(publicError(error.message) + '；已保留仍有效的草稿。', true);
    await refresh(true).catch(() => {});
    return false;
  } finally {
    busy = false;
    if (!stopped) render();
  }
}
function button(label, action, primary = false) {
  const b = el('button', label, primary ? 'primary' : '');
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}
const ideaSheet = createIdeaSheet({ el, button });
const premisesSheet = createPremisesSheet({ el, button });
let shownOffer = null;
function docAction(action, detail = {}) {
  return act(async () => {
    await post('/document/control', {
      action,
      ...detail,
      expected_revision: state.revision,
      job_id: documentState.job_id
    });
  });
}
function updateMeta() {
  const meta = document.querySelector('#meta'),
    replaced = replacedQuestionIds(state.nodes),
    nodes = state.nodes.filter(n => !replaced.has(n.id)),
    total = nodes.length,
    submitted = nodes.filter(n => n.status === 'answered'),
    done = submitted.length,
    deferred = submitted.filter(n => isDeferred(n.answer)).length,
    unclear = submitted.filter(n => isUnclear(n.answer)).length,
    review = reviews().length,
    complete = state.status === 'complete';
  // Topic first (what this tree is about), then where we are, then a hairline of progress.
  const progress = el('span', undefined, 'meta-progress');
  progress.append(
    el(
      'span',
      complete
        ? `共完成 ${new Set(state.nodes.map(n => n.round)).size} 轮`
        : `第 ${state.current_round} 轮`,
      'meta-round'
    )
  );
  if (!complete) progress.append(el('span', ' · 总轮数随回答确定', 'meta-note'));
  progress.append(el('span', ` · 已确认 ${done - deferred - unclear} / ${total}`));
  if (deferred) progress.append(el('span', ` · 待定 ${deferred}`));
  if (unclear) progress.append(el('span', ` · 没看懂 ${unclear}`, 'meta-unclear'));
  if (drafts.size) progress.append(el('span', ` · 本轮未提交 ${drafts.size}`, 'meta-draft'));
  if (review) progress.append(el('span', ` · 待复核 ${review}`, 'meta-review'));
  const bar = el('span', undefined, 'meta-bar');
  bar.setAttribute('aria-hidden', 'true');
  bar.style.setProperty('--done', String(total ? done / total : 0));
  bar.style.setProperty('--reach', String(total ? Math.min(1, (done + drafts.size) / total) : 0));
  meta.replaceChildren(el('span', state.topic, 'meta-topic'), progress, bar);
  meta.title = state.topic;
  meta.dataset.revision = String(state.revision);
  card.dataset.revision = String(state.revision);
}
function updateTree() {
  const finished =
    documentState.phase === 'offered' && documentState.offered_revision === state.revision;
  view.update(
    state,
    {
      drafts,
      currentId: noteId,
      waiting: isWaiting() && !finished && assistantDisplay === 'connected',
      finished,
      fruitStates: new Map(
        chapters(state).map(c => [
          c.id,
          documentMatches()
            ? (documentState.chapters?.find(x => x.id === c.id)?.status ??
              (documentState.phase === 'ready' ? 'ready' : 'generating'))
            : 'generating'
        ])
      )
    }
  );
  updateMeta();
  updateNavigation();
}
function inputs(n, host) {
  const saved = working.get(n.id) ?? drafts.get(n.id) ?? n.answer,
    value = saved && !isUnclear(saved) ? saved : { option_ids: [], text: '' };
  const form = el('form', undefined, 'question-form'),
    single = n.input === 'single_choice',
    defer = button('先待定，以后再说', () => saveAnswer({ ...read(), deferred: true }));
  defer.className = 'defer-answer';
  defer.disabled = busy || !ready(n);
  let read;
  if (n.input !== 'text') {
    const multiple = n.input === 'multi_choice',
      advice = guidance[n.id];
    let recommendation;
    if (advice) {
      const info = el('details', undefined, 'recommendation-info');
      recommendation = info;
      info.append(el('summary', '查看推荐'));
      if (advice.stale) info.append(el('p', '推荐依据已变／待复核，旧推荐已隐藏。', 'w'));
      else {
        info.append(
          el('p', 'AI 建议', 'recommendation-label'),
          el('p', advice.reason.replace(/^AI 建议[，,]不是你的决定[：:，,。\s]*/, ''), 'w')
        );
        const choices = el('ul', undefined, 'recommended-options');
        for (const option of n.options.filter(o => advice.option_ids.includes(o.id)))
          choices.append(el('li', option.label));
        info.append(choices);
        for (const source of advice.sources) {
          const line = el('p', undefined, 'recommendation-source');
          line.append(
            el('span', `根据你第 ${source.round} 轮说的“${source.answer}”，不对请改。`),
            button('回看依据', event => openNode(source.id, event?.currentTarget))
          );
          info.append(line);
        }
      }
    }
    const group = el('fieldset', undefined, 'choice-group'),
      legend = el('legend', multiple ? '选择一项或多项' : '选择一项', 'sr-only');
    group.append(legend);
    n.options.forEach((o, i) => {
      const label = el('label', undefined, 'option'),
        input = document.createElement('input');
      input.type = multiple ? 'checkbox' : 'radio';
      input.name = 'answer';
      input.value = o.id;
      input.checked = value.option_ids.includes(o.id);
      input.setAttribute('aria-label', o.label);
      input.dataset.exclusive = String(Boolean(o.exclusive));
      const copy = el('span', o.label, 'option-copy');
      if (advice && !advice.stale && advice.option_ids.includes(o.id)) {
        const badge = el('span', 'AI 建议', 'recommendation-badge');
        badge.id = `recommendation-${i + 1}`;
        input.setAttribute('aria-describedby', badge.id);
        copy.append(badge);
      }
      if (o.exclusive) copy.append(el('span', '与其他选项互斥', 'exclusive-hint'));
      label.append(input, copy);
      group.append(label);
      input.dataset.shortcut = String(i + 1);
    });
    let chosen = single ? value.option_ids[0] : undefined;
    group.addEventListener('click', event => {
      if (!single || !event.target.matches('input[type=radio]')) return;
      // Clicking the chosen option again clears it, so the note alone can become the answer.
      if (event.target.value === chosen) {
        event.target.checked = false;
        chosen = undefined;
        update();
        return;
      }
      saveAnswer(read());
    });
    group.addEventListener('change', event => {
      const input = event.target;
      if (!multiple || !input.checked) return;
      for (const other of group.querySelectorAll('input'))
        if (
          other !== input &&
          (input.dataset.exclusive === 'true' || other.dataset.exclusive === 'true')
        )
          other.checked = false;
    });
    const label = el('label', '补一句，或不选直接写你的想法', 'sr-only'),
      area = el('textarea', undefined, 'field note-field');
    area.id = 'answer-note';
    label.htmlFor = area.id;
    area.value = value.text;
    area.rows = 1;
    area.placeholder = '补一句；都不合适就不选，直接写想法';
    form.append(group, defer, label, area);
    if (recommendation) form.append(recommendation);
    read = () => ({
      option_ids: [...group.querySelectorAll('input:checked')].map(n => n.value),
      text: area.value
    });
  } else {
    const label = el('label', n.question, 'sr-only'),
      area = el('textarea', undefined, 'field');
    area.id = 'answer-text';
    label.htmlFor = area.id;
    area.value = value.text;
    area.placeholder = '写下你的想法';
    form.append(label, area);
    read = () => ({ option_ids: [], text: area.value });
  }
  const toolbar = el('div', undefined, 'actions'),
    confirm = el('button', '好了', 'primary'),
    answered = drafts.has(n.id) || n.answer !== null;
  confirm.type = 'submit';
  confirm.id = 'confirm-answer';
  if (n.input === 'text') toolbar.append(defer);
  toolbar.append(confirm);
  form.append(toolbar);
  // A single choice is confirmed by its option. 好了 shows up for the user's own words or an answer being changed.
  const offerConfirm = answer => !single || answered || answer.text.trim().length > 0;
  const rewordForm = el('form', undefined, 'reword-form'),
    where = el('textarea', undefined, 'field note-field'),
    label = el('label', '哪里没看懂？（可不填）'),
    ask = el('button', '请 AI 换个说法', 'primary'),
    reword = button('没看懂，换个说法', () => {
      rewordForm.hidden = !rewordForm.hidden;
      reword.setAttribute('aria-expanded', String(!rewordForm.hidden));
      update();
      positionNote(true);
      if (!rewordForm.hidden) where.focus();
    });
  reword.id = 'reword-question';
  rewordForm.id = 'reword-form';
  rewordForm.hidden = !(saved?.rewordOpen || isUnclear(saved));
  reword.setAttribute('aria-expanded', String(!rewordForm.hidden));
  reword.setAttribute('aria-controls', rewordForm.id);
  reword.disabled = ask.disabled = where.disabled = busy || !ready(n);
  where.id = 'reword-note';
  where.rows = 1;
  where.value = saved?.rewordText ?? (isUnclear(saved) ? saved.text : '');
  label.htmlFor = where.id;
  ask.type = 'submit';
  rewordForm.append(label, where, ask);
  rewordForm.addEventListener('submit', event => {
    event.preventDefault();
    saveAnswer({ option_ids: [], text: where.value, unclear: true });
  });
  const update = () => {
    if (rendering || !form.isConnected) return;
    const answer = read();
    working.set(n.id, { ...answer, rewordText: where.value, rewordOpen: !rewordForm.hidden });
    toolbar.hidden = !offerConfirm(answer);
    confirm.disabled = busy || !valid(n, answer);
  };
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  rewordForm.addEventListener('input', update);
  toolbar.hidden = !offerConfirm(read());
  confirm.disabled = busy || !valid(n, read());
  if (!ready(n)) {
    form.querySelectorAll('input,textarea').forEach(x => (x.disabled = true));
    host.append(el('p', '请先处理上游的黄叶，再回来作答。', 'review-note'));
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    saveAnswer(read());
  });
  function saveAnswer(answer) {
    if (busy || stopped || !valid(n, answer)) return;
    if (n.status === 'needs_review') saveReviewAnswer(n, answer);
    else {
      drafts.set(n.id, structuredClone(answer));
      saveDrafts();
      working.delete(n.id);
      handleAnswer(n, answer);
      message('');
      render();
      if (reducedMotion.matches && !isUnclear(answer) && roundCanSubmit()) finishAnswerReply();
    }
  }
  host.append(form, reword, rewordForm);
}
async function saveReviewAnswer(node, answer) {
  const ok = await act(async () => {
    await post('/decision', { id: node.id, expected_revision: state.revision, answer });
    lastAnsweredId = node.id;
  });
  if (ok && !stopped) {
    handleAnswer(node, answer);
    if (reducedMotion.matches && !isUnclear(answer) && roundCanSubmit()) finishAnswerReply();
  }
}
function allAnsweredText(nodes) {
  const unresolved = nodes.some(n => isUnresolved(drafts.get(n.id) ?? n.answer));
  return `${nodes.length} 题${unresolved ? '都答完了' : '都定了'}`;
}
// The basket is on its way, or Mochi's reply to the round's last answer is about to send it.
function deliveryUnderway() {
  return Boolean(delivery) || (noteMode === 'reply' && replyTimer !== null && roundCanSubmit());
}
function buildFlightKeyframes(dx, dy, { lift, maxTilt, landSquash = true }) {
  // Sample a true quadratic Bezier arc with an explicit S-curve speed profile so
  // takeoff, mid-air glide, deceleration, and soft cushion landing are all visible.
  const steps = 20,
    arriveAt = landSquash ? 0.9 : 1,
    cx = dx * 0.5,
    cy = dy * 0.5 - lift,
    frames = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps,
      // Smooth ease-in-out (blended smoothstep + cubic) — gentle start, buoyant mid-glide, soft stop.
      smooth = u * u * (3 - 2 * u),
      cubic = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2,
      p = smooth * 0.45 + cubic * 0.55,
      inv = 1 - p,
      x = inv * inv * dx + 2 * inv * p * cx,
      y = inv * inv * dy + 2 * inv * p * cy,
      arcBell = Math.sin(u * Math.PI),
      tilt = maxTilt * arcBell,
      sx = 1 + (u < 0.25 ? -0.04 * (1 - u / 0.25) : 0.025 * arcBell),
      sy = 1 + (u < 0.25 ? 0.05 * (1 - u / 0.25) : -0.025 * arcBell);
    frames.push({
      offset: Number((u * arriveAt).toFixed(4)),
      transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${tilt.toFixed(2)}deg) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`
    });
  }
  if (landSquash) {
    frames.push(
      { offset: 0.94, transform: 'translate(0px, 2px) scale(1.045, 0.955)' },
      { offset: 1, transform: 'none' }
    );
  } else {
    frames[frames.length - 1] = { offset: 1, transform: 'none' };
  }
  return frames;
}

function startRoundDelivery(id) {
  if (busy || stopped || !roundCanSubmit()) return false;
  resumeDelivery = null;
  const bud = visibleBud(id),
    round = state.nodes.filter(n => n.round === state.current_round);
  closeNote();
  delivery = { revision: state.revision, remaining: deliveryDelay, deadline: null, timer: null, raf: 0 };
  deliveryCopy.textContent = `这一轮 ${allAnsweredText(round)}，我送去给 AI 啦～`;
  deliveryPanel.hidden = false;
  if (!reducedMotion.matches && !document.hidden) {
    const end = deliveryArt.getBoundingClientRect(),
      x = bud ? bud.left + bud.width / 2 - (end.left + end.width / 2) : -56,
      y = bud ? bud.top - end.height / 2 - end.top : 24,
      dist = Math.hypot(x, y),
      lift = clamp(30 + dist * 0.14, 30, 68);
    deliveryArt.animate(buildFlightKeyframes(x, y, { lift, maxTilt: -7 }), {
      duration: 720,
      easing: 'linear'
    });
  }
  syncDeliveryClock();
  deliveryUndo.focus({ preventScroll: true });
  return true;
}
function cancelRoundDelivery() {
  if (!delivery) return;
  clearTimeout(delivery.timer);
  if (delivery.raf) cancelAnimationFrame(delivery.raf);
  delivery = null;
  deliveryArt.getAnimations().forEach(animation => animation.cancel());
  deliveryPanel.hidden = true;
}
function paintDeliveryRing() {
  if (!delivery) return;
  delivery.raf = 0;
  const rem = Math.max(0, (delivery.deadline ?? performance.now()) - performance.now());
  deliveryRing.style.setProperty('--remaining', `${rem / deliveryDelay}turn`);
  if (rem > 0 && !reducedMotion.matches && !document.hidden) {
    delivery.raf = requestAnimationFrame(paintDeliveryRing);
  }
}
function syncDeliveryClock() {
  if (!delivery) return;
  clearTimeout(delivery.timer);
  const now = performance.now();
  delivery.deadline ??= now + delivery.remaining;
  delivery.remaining = Math.max(0, delivery.deadline - now);
  if (!delivery.remaining) {
    submitRound();
    return;
  }
  delivery.timer = setTimeout(syncDeliveryClock, Math.min(100, delivery.remaining));
  const seconds = Math.ceil(delivery.remaining / 1000);
  const text = `${seconds} 秒后自动交`;
  if (deliveryClock.textContent !== text) deliveryClock.textContent = text;
  if (deliveryRing.textContent !== String(seconds)) deliveryRing.textContent = seconds;
  deliveryRing.style.setProperty('--remaining', `${delivery.remaining / deliveryDelay}turn`);
  if (!reducedMotion.matches && !document.hidden && !delivery.raf) {
    delivery.raf = requestAnimationFrame(paintDeliveryRing);
  }
}
async function submitRound() {
  const focusWaiting =
    document.activeElement === deliveryUndo ||
    document.activeElement?.id === 'round-submit' ||
    dialog.contains(document.activeElement);
  const deliveryRevision = delivery?.revision;
  cancelRoundDelivery();
  if (!busy && !stopped) settleDraftEdit();
  const pending = openQuestions();
  if (
    busy || stopped || !roundCanSubmit(pending) ||
    (deliveryRevision !== undefined && deliveryRevision !== state.revision)
  ) return;
  const answers = pending.map(n => ({ id: n.id, answer: drafts.get(n.id) }));
  const ok = await act(async () => {
    await post('/submit', { round: state.current_round, expected_revision: state.revision, answers });
    waitingSince = performance.now();
    closeNote();
  });
  if (!ok && drafts.size) openSummary();
  if (ok && focusWaiting && document.activeElement === document.body) {
    const heading = card.querySelector('h2');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }
}
function renderSummary(host) {
  const list = el('ul', undefined, 'summary-list');
  openQuestions()
    .filter(n => drafts.has(n.id))
    .forEach(n => {
      const row = el('li'),
        answer = drafts.get(n.id);
      row.append(
        el('div', n.question),
        el('div', displayAnswer(n, answer), 'answer'),
        button(isUnclear(answer) ? '回看这题' : isDeferred(answer) ? '回看待定题' : '回看这朵花', () =>
          openNode(n.id, nodeTarget(n.id))
        )
      );
      list.append(row);
    });
  const title = el('h2', `第 ${state.current_round} 轮 · 答案核对`, 'q');
  title.id = 'node-question';
  const draftHint = draftsSaved
    ? '本轮未提交 · 草稿已存于此浏览器。'
    : '本轮未提交 · 刷新或关闭可能丢失草稿。';
  host.append(title, list, el('p', draftHint, 'draft-hint'));
  const submit = button('交给 AI', submitRound, true);
  submit.disabled = busy || !roundCanSubmit();
  host.append(submit);
}
function planConfirmation(unanswered, confirm, cancel) {
  const question = el(
    'h2',
    unanswered
      ? `这一轮还有 ${unanswered} 题没答。没答的会记成「待定」，写进方案的「待确认」。现在就出方案吗？`
      : '这一轮都答完了。现在就出方案吗？'
  );
  question.id = 'node-question';
  question.tabIndex = -1;
  const actions = el('div', undefined, 'actions');
  actions.append(button('就先出方案', confirm, true), button('再答几题', cancel));
  return [question, actions];
}
function openPlanConfirmation(event) {
  if (busy || stopped || noteMode === 'plan') return;
  cancelRoundDelivery();
  resumeDelivery = null;
  settleDraftEdit();
  const pending = openQuestions();
  const answers = pending
    .filter(n => drafts.has(n.id))
    .map(n => ({ id: n.id, answer: drafts.get(n.id) }));
  const request = { round: state.current_round, expected_revision: state.revision, answers };
  const confirm = () =>
    act(async () => {
      await post('/request-plan', request);
      closeNote();
    });
  noteId = null;
  cancelAdvance();
  noteMode = 'plan';
  noteRevision = state.revision;
  returnFocus = event.currentTarget;
  dialog.dataset.mode = noteMode;
  delete dialog.dataset.nodeId;
  document.querySelector('#close-node').disabled = false;
  document.querySelector('#node-actions').replaceChildren();
  document
    .querySelector('#node-body')
    .replaceChildren(...planConfirmation(pending.length - answers.length, confirm, closeNote));
  showNote();
}
function gapAction(action) {
  return act(() => post('/gap-check', { action, expected_revision: state.revision }));
}
import { toolNames } from './agent-catalog.mjs';
// Never a model name: the first character of one is a letter or digit.
const OTHER_MODEL = '*';
const picker = el('dialog');
picker.id = 'review-picker';
picker.setAttribute('aria-labelledby', 'review-heading');
document.body.append(picker);
function reviewAction(action, detail = {}) {
  return act(() => post('/reviewer', {
    action, ticket: reviewer.ticket, expected_revision: state.revision, ...detail
  }));
}
function showPicker() {
  if (picker.open || dialog.open || reviewer?.stage !== 'pick' || stopped) return;
  const { host, options, invalidated } = reviewer;
  const title = el('h2', host ? '请谁来查漏？' : '当前对话用的是哪个助手？');
  title.id = 'review-heading';
  picker.replaceChildren(title);
  if (!host) {
    picker.append(el('p', '无法自动识别。请先确认主持访谈的助手，查漏将另开会话。'));
    for (const tool of [...Object.keys(toolNames), ...(reviewer.discovered || [])])
      picker.append(button(toolNames[tool] ?? tool, () => reviewAction('host', { host: tool })));
  } else {
    picker.append(el('p', '当前助手为 ' + (toolNames[host] ?? host) + '。查漏另开会话，最多补问三题。'));
    if (reviewer.explicitHost)
      picker.append(button('当前助手不是 ' + (toolNames[host] ?? host) + '？改选', () => reviewAction('rehost')));
    if (invalidated) picker.append(el('p', '原选择已失效，请重新选择。', 'review-warning'));
    const canChoose = options.some(o => o.ready);
    const form = el('form'), submit = el('button', '确认并查漏', 'primary');
    const hint = el('small', '', 'review-warning');
    const remember = el('input');
    const reuse = el('label', undefined, 'review-reuse');
    const comparison = name => reviewComparison(reviewer.hostModel, name);
    const differentFamily = name => comparison(name) === 'different_families';
    const rank = o => !o.ready ? 3 : o.models?.some(differentFamily) ? 0 : o.tool === host ? 2 : 1;
    remember.type = 'checkbox';
    remember.checked = true;
    // The default sends no model name; a listed or typed one is passed on as is.
    const models = el('select'), typed = el('input');
    models.disabled = true;
    models.append(new Option('请先选择审查者', ''));
    typed.type = 'text';
    typed.autocomplete = 'off';
    typed.maxLength = 96;
    typed.placeholder = '填写模型名';
    const custom = el('label', '模型名', 'review-model');
    custom.append(typed);
    custom.hidden = true;
    const effortField = el('label', '思考强度', 'review-model');
    const effort = el('select');
    effortField.append(effort);
    const labels = { none:'关闭', minimal:'极低', low:'低', medium:'中', high:'高', xhigh:'很高', max:'最大', ultra:'超高' };
    let selected;
    const chosenModel = () => models.value === OTHER_MODEL ? typed.value.trim() : models.value;
    const update = () => {
      const model = chosenModel();
      const rows = options.find(o => o.tool === selected)?.efforts;
      const levels = rows?.find(r => r.model === '*' || r.model === (models.value === '' ? 'default' : model))?.levels ?? [];
      effort.replaceChildren(new Option('工具默认', ''),
        ...levels.map(value => new Option(labels[value] + '（' + value + '）', value)));
      effort.disabled = !levels.length;
      effortField.hidden = !levels.length;
      custom.hidden = models.value !== OTHER_MODEL;
      const relation = comparison(model);
      const sameHost = selected === host;
      const gapOnly = sameHost || relation === 'same_label';
      reuse.hidden = gapOnly;
      hint.textContent = !selected ? '' : ({
        same_label: '模型名称相同，新会话也可能有相同盲区。',
        unknown: '无法确认是否与主持助手使用同一模型。',
        different_labels: '模型名称不同，仍可能有相同盲区。',
        different_families: '按名称判断，来自不同模型家族。'
      })[relation] + (gapOnly ? '仅用于本次查漏。' : '');
      submit.disabled = !selected ||
        (models.value === OTHER_MODEL && !/^[a-zA-Z0-9][a-zA-Z0-9._:+/-]{0,95}$/.test(model));
    };
    for (const option of [...options].sort((a, b) => rank(a) - rank(b))) {
      const label = el('label', undefined, 'review-option');
      const radio = el('input');
      radio.type = 'radio';
      radio.name = 'reviewer';
      radio.value = option.tool;
      radio.disabled = !option.ready;
      radio.addEventListener('change', () => {
        selected = option.tool;
        models.disabled = false;
        models.replaceChildren(new Option('默认（' + (toolNames[selected] ?? selected) + ' 自己选）', ''),
          ...(option.models ?? []).map(name => new Option(name + (differentFamily(name) ? ' · 推荐' : ''), name)),
          new Option('其他（自己填）', OTHER_MODEL));
        typed.value = '';
        update();
      });
      label.append(radio, el('span', toolNames[option.tool] ?? option.tool), el('small',
        option.ready && option.tool === host ? '当前工具 · 新会话' :
        option.ready && option.models?.some(differentFamily) ? '可选不同家族模型' :
        option.needsKey ? '需配置 DEEPSEEK_API_KEY' :
        option.acp || option.onUse ? '选用时检查只读权限' :
        option.detection === 'registered' ? '已登记 · 未开启只读查漏' :
        option.detection === 'acp' ? '编辑器已配置 · 未验证只读' :
        option.detection === 'package' ? '本机安装包 · 未验证只读' :
        option.detection === 'name' ? '名称匹配 · 未确认身份' :
        option.detection === 'desktop' ? '仅发现桌面应用 · 不能查漏' :
        option.detection ? '仅发现命令 · 不能查漏' :
        option.ready ? '已登录 · 支持只读' : option.readOnly ? '登录未确认' : '只读适配未就绪'));
      form.append(label);
    }
    picker.append(form);
    if (canChoose) {
      const field = el('label', '审查模型', 'review-model');
      models.addEventListener('change', () => {
        update();
        if (models.value === OTHER_MODEL) typed.focus();
      });
      typed.addEventListener('input', update);
      field.append(models);
      reuse.append(remember, '本次需求后续审查沿用此选择');
      form.append(field, custom, effortField, hint, reuse,
        el('p', '会把脱敏后的需求与已提交回答交给所选 AI，只读审查可能消耗额度。'), submit);
      update();
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (!submit.disabled) reviewAction('choose', {
          tool: selected, model: chosenModel(), effort: effort.value, remember: !reuse.hidden && remember.checked
        });
      });
    } else picker.append(el('p', '没有可用的只读审查者。请检查登录和只读权限后重新检测，或跳过。'));
    picker.append(button('重新检测', () => reviewAction('refresh')));
  }
  picker.append(button('跳过查漏，继续整理', () => gapAction('skip')));
  picker.showModal();
}
function renderWaiting() {
  card.append(el('p', `第 ${state.current_round} 轮 · 已提交`, 'k'));
  if (gapCheck === 'checking') {
    if (reviewer?.stage === 'pick') {
      card.append(button('选择查漏助手', showPicker, true),
        button('跳过查漏，继续整理', () => gapAction('skip')));
      return;
    }
    if (reviewer?.stage === 'failed') {
      const explanation = {
        cli_auth: reviewer.tool === 'dsh' ? '请在启动助手前配置 DEEPSEEK_API_KEY。' : '请先在所选工具里登录。',
        cli_quota: '当前额度不足或请求被限流。', cli_timeout: '等待超时，未重试。',
        cli_permission: '无法保证只读权限。', cli_version: '当前版本不支持只读查漏。',
        cli_changed: '程序已更新或位置变化，请重新核对。'
      }[reviewer.reason] ?? '没有收到完整的只读答复。';
      card.append(el('p', (toolNames[reviewer.tool] ?? reviewer.tool) + ' 查漏未完成。' + explanation, 'w'),
        button('跳过查漏，继续整理', () => gapAction('skip')));
      return;
    }
    const heading = {
      discover: '等待当前助手检测本机 AI…', chosen: '正在核对选择…',
      ready: '等待当前助手提交脱敏材料…', running: '正在用新会话查漏…', reviewed: '正在核实查漏意见…'
    }[reviewer?.stage];
    const name = reviewer?.tool ? (toolNames[reviewer.tool] ?? reviewer.tool) : '最多补问一轮';
    const limit = reviewer?.stage === 'running' ? ` · 单次调用限时 ${gapTimeoutMs(reviewer.effort) / 60_000} 分钟` : '';
    waitingHeader(heading || '正在查漏…', name + limit);
    const back = el('div');
    if (['chosen', 'ready'].includes(reviewer?.stage))
      back.append(button('改选', () => reviewAction('refresh')), '　');
    back.append(button('跳过查漏，继续整理', () => gapAction('skip')));
    if (!isSleeping()) card.append(' · ');
    card.append(elapsedLine(waitingSince), back);
    return;
  }
  waitingHeader(planRequested ? '正在准备保存…' : ideasRequested ? '正在整理核心想法…' :
    ['clear', 'skipped', 'unavailable', 'asked'].includes(gapCheck) ? '正在准备保存…' : '正在想下一轮的问题…', '生长中');
  card.append(elapsedLine(waitingSince), el('p', '可以点树上的题目回看或修改。', 'w'));
  if (assistantDisplay === 'connected') {
    const late = el(
      'p',
      planRequested ? '还在准备保存，可以先回看本轮回答' : '还在想，可以先回看本轮回答',
      'w'
    );
    late.id = 'long-wait';
    late.hidden = waitingSince === null || performance.now() - waitingSince <= 60000;
    card.append(late);
  }
  if (saveOffered()) {
    const hasIdeas = ideasRequested && state.core_ideas?.proposed?.length;
    const openIdeas = () => ideaSheet.open(state, detail => docAction('save', detail));
    const outcome = {
      clear: '查漏结束，没有需要补问的决定',
      asked: '本次补问已结束',
      unavailable: '查漏未完成，仍可保存',
      skipped: '已跳过查漏',
      stale: '回答有变动，原查漏结果已失效'
    }[gapCheck];
    card.replaceChildren(
      el('p', ideasRequested && !hasIdeas ? '没有需要额外确认的核心想法' : outcome || '访谈可保存', 'k'),
      el('h2', '这一棵树，可以结果了。', 'q'),
      el('p', '保存后这次访谈只读，接下来生成方案、开发清单与验收标准。', 'w'),
      hasIdeas ? button('确认核心想法', openIdeas, true) :
        button('保存并生成任务文档', () => docAction('save'), true)
    );
    if (hasIdeas && !dialog.open && !picker.open && shownOffer !== state.revision) {
      shownOffer = state.revision;
      openIdeas();
    }
    if (!planRequested && !ideasRequested) {
      const optional = el('div', '', 'save-options');
      if (!gapCheck || gapCheck === 'choice') {
        const check = button('新会话查漏', () => gapAction('start'));
        check.title = '用新会话检查已提交的回答，最多补问一轮';
        optional.append(check);
      }
      const ideas = button('核对核心想法', () => docAction('request_ideas'));
      ideas.title = '整理最重要的几条结论，逐条核对后保存。如需查漏，请先查漏。';
      optional.append(ideas);
      card.append(optional);
    }
  }
}
function elapsedLine(since) {
  const line = el('p', '', 'wait-elapsed');
  line.id = 'wait-elapsed';
  line.setAttribute('aria-live', 'off');
  line.dataset.since = String(since ?? performance.now());
  line.textContent = `已等待 ${Math.max(0, Math.floor((performance.now() - Number(line.dataset.since)) / 1000))} 秒`;
  return line;
}
function chapterList(sections) {
  const list = el('ol', undefined, 'chapters');
  list.setAttribute('role', 'list');
  sections.forEach((c, index) => {
    const li = el('li'),
      ready =
        documentMatches() &&
        (documentState.phase === 'ready' ||
          documentState.chapters?.some(x => x.id === c.id && x.status === 'ready')),
      row = el(ready ? 'a' : 'span', undefined, 'chapter-row'),
      title = el('span', c.title, 'chapter-title');
    row.append(el('span', String(index + 1), 'chapter-number'), title);
    if (ready) {
      row.href =
        '/document' +
        (documentState.phase === 'ready' ? '' : '?chapter=' + encodeURIComponent(c.id)) +
        '#' +
        c.anchor;
      row.target = '_blank';
      row.rel = 'noopener';
    } else
      title.append(
        el('span', documentState.phase === 'failed' ? ' · 待重试' : ' · 生成中', 'chapter-pending')
      );
    li.append(row);
    list.append(li);
  });
  return list;
}
function renderDocument() {
  const phase = documentState.phase,
    sections = chapters(state);
  if (phase !== 'ready') card.append(el('p', '已保存 · 只读', 'k'));
  if (phase === 'ready') {
    if (!documentMatches()) {
      card.append(
        el('h2', '正在同步任务文档…', 'q'),
        el('p', '正在核对当前访谈与文档的版本。', 'w')
      );
      return;
    }
    card.append(
      el('h2', '问过的，都结成了果。', 'q'),
      el('p', `${sections.length} 颗果子＝方案的 ${sections.length} 章，点果子或章名都能打开`, 'w'),
      chapterList(sections)
    );
    const actions = el('div', undefined, 'doc-actions');
    const link = el('a', '打开完整方案', 'doc-link');
    link.href = '/document';
    link.target = '_blank';
    link.rel = 'noopener';
    const download = el('a', '保存 HTML 文件', 'doc-secondary');
    download.href = '/document?download=1';
    download.download = 'task.html';
    actions.append(
      link,
      download,
      button(
        '结束预览',
        () =>
          act(async () => {
            await post('/document/control', { action: 'close', expected_revision: state.revision });
            stopped = true;
            closeEventStream();
            document.querySelector('#connection').textContent =
              '预览已结束；任务 HTML 已保存在本机。';
          }),
        false
      )
    );
    card.append(actions);
  } else if (phase === 'failed') {
    card.append(
      el('h2', '文档暂时没生成。', 'q'),
      el('p', publicError(documentState.error, '文档生成遇到问题，请重试。'), 'w'),
      chapterList(sections),
      button('重试生成文档', () => docAction('retry'), true),
      el('p', '答案已经保存，不用重新答。', 'w')
    );
  } else {
    const stage =
      {
        queued: '等待当前对话接手',
        drafting: '正在写方案',
        design: '正在整理设计方案',
        plan: '正在整理开发清单',
        acceptance: '正在整理验收标准',
        checking: '正在校验章节、引用和来源'
      }[documentState.stage] ?? '正在写方案';
    const done = documentState.chapters?.filter(c => c.status === 'ready').length ?? 0;
    waitingHeader('正在生成任务文档…', '生长中 · ' + stage);
    card.append(
      elapsedLine(documentSince),
      el('p', `已完成 ${done} / ${sections.length} 章；完成的章节可以先读。`, 'w'),
      chapterList(sections)
    );
    if (assistantDisplay === 'inactive' || assistantDisplay === 'connected')
      card.append(el('p', '答案已保存。若当前对话已中断，请回到原对话说“继续”。', 'w'));
  }
}
function renderRoundProgress(pending, review) {
  const round = state.nodes.filter(n => n.round === state.current_round),
    remaining = pending.filter(n => !drafts.has(n.id)).length,
    canSubmit = roundCanSubmit(pending),
    remainingText = canSubmit ? allAnsweredText(round) : `还剩 ${remaining} 题`,
    progress = el('div', undefined, 'round-progress'),
    dots = el('span', undefined, 'round-dots');
  dots.setAttribute('aria-hidden', 'true');
  for (const n of round) {
    const dot = el('span');
    dot.dataset.done = String(drafts.has(n.id) || n.status === 'answered');
    dots.append(dot);
  }
  const count = el('span', undefined, 'scene-count');
  count.append(
    el('span', `第 ${state.current_round} 轮 · `, 'round-label'),
    `${remainingText}${review.length ? ` · ${review.length} 题待复核` : ''}`
  );
  count.id = 'round-count';
  if (drafts.size) {
    const label = canSubmit ? '回看本轮答案' : '查看本轮草稿',
      summary = button('', openSummary);
    summary.id = 'round-summary';
    summary.title = label;
    summary.setAttribute('aria-label', label);
    summary.setAttribute('aria-describedby', count.id);
    summary.dataset.ready = String(canSubmit);
    summary.disabled = busy;
    summary.append(count, dots);
    progress.append(summary);
  } else progress.append(count, dots);
  card.append(progress);
  // A finished round always has a visible way to submit, even after its countdown was cancelled.
  if (canSubmit) {
    const submit = button('交给 AI', submitRound, true);
    submit.id = 'round-submit';
    submit.setAttribute('aria-label', '这一轮交给 AI');
    submit.disabled = busy;
    card.append(submit);
  } else if (navigationTarget()) {
    // However a bubble was closed, the bar keeps a way on to the question still waiting.
    const next = button('下一题', () => openNextQuestion(), true);
    next.id = 'round-next';
    next.setAttribute('aria-label', '打开下一道要答的题');
    next.disabled = busy;
    card.append(next);
  }
}
function render() {
  if (!state) return;
  rendering = true;
  renderFailed = false;
  try {
    if (delivery && (delivery.revision !== state.revision || !roundCanSubmit())) cancelRoundDelivery();
    const complete = state.status === 'complete',
      saved = complete && state.schema_version === 2 && allSubmitted(),
      previousDisplay = assistantDisplay,
      header = reminderButton.closest('header');
    assistantDisplay = assistantStatus();
    ideaSheet.sync(state, saveOffered() && !stopped);
    premisesSheet.sync(state, {
      editable: state.schema_version === 2 && state.status === 'active' && !stopped && !['choice', 'checking'].includes(gapCheck),
      onSave: (premises, expectedRevision) => act(async () => {
        await post('/premises', { expected_revision: expectedRevision ?? state.revision, premises });
      })
    });
    header.querySelector('#heartbeat-work')?.remove();
    reminderButton.classList.toggle('needs-attention', assistantDisplay === 'paused');
    card.replaceChildren();
    if (state.schema_version === 1) {
      card.append(
        el('p', 'v1 历史访谈 · 只读', 'k'),
        el('h2', '原来的回答，仍在这棵树上。', 'q'),
        el(
          'p',
          '可以点击花朵回看；未完成的旧访谈请用原 alpha 版本继续。不会自动迁移或补写历史理由。',
          'w'
        )
      );
      if (documentState.phase === 'ready') {
        const a = el('a', '打开原任务文档', 'doc-link');
        a.href = '/document';
        a.target = '_blank';
        a.rel = 'noopener';
        card.append(a);
      }
      card.append(
        button('结束预览', () =>
          act(async () => {
            await post('/document/control', { action: 'close', expected_revision: state.revision });
            stopped = true;
            closeEventStream();
            document.querySelector('#connection').textContent =
              '只读预览已结束；原访谈文件保持不变。';
          })
        )
      );
    } else if (complete) {
      if (saved) renderDocument();
      else
        card.append(
          el('p', '状态待核对', 'k'),
          el('h2', '保存状态与答案不一致。', 'q'),
          el(
            'p',
            `当前只有 ${state.nodes.filter(n => n.status === 'answered').length} / ${state.nodes.length} 题已提交。请回到原对话核对 tree.json。`,
            'w'
          )
        );
    } else {
      const pending = openQuestions(),
        review = reviews();
      if (pending.length || review.length) {
        renderRoundProgress(pending, review);
        const work = el('span', heartbeatNote(), 'question-work');
        work.id = 'heartbeat-work';
        work.hidden = !work.textContent;
        header.append(work);
      } else renderWaiting();
      if (!planRequested && !['choice','checking'].includes(gapCheck) && !review.length && !saveOffered()) {
        const plan = button('够了，先出方案', openPlanConfirmation);
        plan.id = 'request-plan';
        card.append(plan);
      }
    }
    if (reportedPause !== (assistantDisplay === 'paused')) {
      reportedPause = assistantDisplay === 'paused';
      post('/ai/telemetry', {
        event: reportedPause ? 'pause_shown' : 'pause_cleared',
        page_id: pageId,
        last_check_at: aiActivity?.last_check_at,
        expected_revision: state.revision,
        expected_instance_id: aiInstance
      }).catch(() => {});
    }
    completionMascot.hidden = !(saved && documentState.phase === 'ready' && documentMatches());
    card.dataset.scene =
      saved
        ? 'saved'
        : complete
          ? 'document'
          : openQuestions().length || reviews().length
            ? 'questions'
            : 'waiting';
    updateTree();
    if (document.querySelector('#ideas-sheet').open) ideaSheet.highlight();
    updatePresence(previousDisplay);
    if (dialog.open) {
      if (noteMode === 'plan') {
        if (noteRevision !== state.revision) closeNote();
        else dialog.querySelectorAll('button').forEach(b => (b.disabled = busy));
      } else if (noteMode === 'reply') {
        if (noteRevision !== state.revision) closeNote();
        else document.querySelector('#close-node').disabled = busy;
      } else if (!askNext && (noteRevision !== state.revision || noteBusy !== busy)) {
        if (noteId) renderNote();
        else if (noteMode === 'summary') renderSummaryNote();
      }
    }
    syncNotePosition();
  } catch (error) {
    renderFailed = true;
    card.replaceChildren(
      el('h2', '正在同步生长状态…', 'q'),
      el('p', '生长中', 'growth-status'),
      elapsedLine(state.status === 'complete' ? documentSince : waitingSince),
      el('p', '已提交答案仍在本机，将自动重新读取。', 'w')
    );
    message('页面状态正在同步，稍后会自动恢复。', true);
    console.error('State rendering failed');
  } finally {
    rendering = false;
  }
}
function nodeTarget(id) {
  return [...document.querySelectorAll('.tree-node')].find(n => n.dataset.nodeId === id);
}
function closeNote() {
  const trigger = returnFocus,
    closedId = noteId,
    // Closing Mochi's reply skips it. Closing a flower viewed during a delivery brings the basket back,
    // unless the page changed meanwhile; startRoundDelivery still requires a complete round.
    resume =
      (noteMode === 'reply' && replyTimer !== null && noteRevision === state?.revision) ||
      (noteMode === 'read' && resumeDelivery !== null && resumeDelivery === state?.revision);
  resumeDelivery = null;
  if (dialog.open) dialog.close();
  noteId = null;
  noteMode = 'read';
  cancelAdvance();
  returnFocus = null;
  mascot.getAnimations().forEach(animation => animation.cancel());
  mascot.setAttribute('hidden', '');
  bubbleLink.toggleAttribute('hidden', true);
  document.body.classList.remove('note-open');
  updateNavigation();
  const target = trigger?.isConnected ? trigger : document.getElementById(trigger?.id ?? '');
  target?.focus({ preventScroll: true });
  if (resume) startRoundDelivery(closedId);
}
function showNote() {
  const wasOpen = dialog.open,
    oldPlacement = dialog.dataset.placement,
    moved = !mascot.hasAttribute('hidden') && mascot.dataset.nodeId !== noteId,
    from = moved ? mascot.getBoundingClientRect() : null,
    heading = dialog.querySelector('#node-question');
  const image = noteMode === 'reply' ? '/mascot-bloom.svg' : '/mascot-ask.svg';
  if (mascot.getAttribute('src') !== image) mascot.src = image;
  planMascot.hidden = noteMode !== 'plan';
  dialog.dataset.placement = sheetLayout.matches ? 'sheet' : 'panel';
  if (!wasOpen) {
    heading.setAttribute('autofocus', '');
    dialog.show();
  }
  document.body.classList.add('note-open');
  dialog.scrollTop = 0;
  positionNote(true);
  if (!reducedMotion.matches) {
    let flightDuration = 0;
    if (from && !mascot.hasAttribute('hidden')) {
      mascot.getAnimations().forEach(animation => animation.cancel());
      const to = mascot.getBoundingClientRect(),
        dx = from.x - to.x,
        dy = from.y - to.y,
        dist = Math.hypot(dx, dy);
      if (dist > 1) {
        flightDuration = clamp(Math.round(420 + dist * 0.36), 440, 640);
        const lift = clamp(24 + dist * 0.14, 24, 64),
          maxTilt = Math.abs(dx) < 10 ? 0 : dx > 0 ? -6.5 : 6.5;
        mascot.animate(buildFlightKeyframes(dx, dy, { lift, maxTilt }), {
          duration: flightDuration,
          easing: 'linear'
        });
      }
    }
    dialog.getAnimations().forEach(animation => animation.cancel());
    bubbleLink.getAnimations().forEach(animation => animation.cancel());
    const slide = sheetLayout.matches && (!wasOpen || oldPlacement !== 'sheet'),
      bubbleDelay = flightDuration ? Math.round(flightDuration * 0.28) : 0,
      bubbleTiming = {
        duration: 230,
        delay: bubbleDelay,
        fill: bubbleDelay ? 'backwards' : 'none',
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
      };
    dialog.animate(
      [
        {
          opacity: bubbleDelay ? 0.01 : 0.25,
          transform: slide ? 'translateY(14px)' : 'scale(0.96) translateY(5px)'
        },
        { opacity: 1, transform: 'none' }
      ],
      bubbleTiming
    );
    if (!bubbleLink.hasAttribute('hidden'))
      bubbleLink.animate(
        [{ opacity: bubbleDelay ? 0.01 : 0.25 }, { opacity: 1 }],
        bubbleTiming
      );
  }
  heading.focus({ preventScroll: true });
  updateNavigation();
}
function editDraft(id) {
  const value = drafts.get(id);
  if (value) working.set(id, structuredClone(value));
  openNode(id, nodeTarget(id), 'edit');
}
// Closing a draft being changed keeps a valid change, such as a note added without 好了, and ends the change.
// A draft left at 没看懂 changes only through its own button. Returns whether a draft was being changed.
function settleDraftEdit() {
  const id = noteId,
    draft = drafts.get(id);
  if (noteMode !== 'edit' || !draft) return false;
  const n = state.nodes.find(n => n.id === id),
    edit = working.get(id);
  working.delete(id);
  if (advanceId === id) advanceId = null;
  if (n && edit && !isUnclear(draft)) {
    const answer = {
      option_ids: edit.option_ids,
      text: edit.text,
      ...(isDeferred(draft) ? { deferred: true } : {})
    };
    const sameIds =
      answer.option_ids.length === draft.option_ids.length &&
      answer.option_ids.every((id, i) => id === draft.option_ids[i]);
    if (valid(n, answer) && (answer.text !== draft.text || !sameIds)) {
      drafts.set(id, answer);
      saveDrafts();
      render();
    }
  }
  return true;
}
function openNode(id, trigger, mode) {
  if (busy || stopped) return;
  const n = state?.nodes.find(n => n.id === id);
  if (!n) return;
  // Pressing the flower being changed leaves the bubble as it is; leaving for another flower keeps the change.
  if (id === noteId && noteMode === 'edit' && dialog.open && !mode) return;
  settleDraftEdit();
  const interrupted = deliveryUnderway();
  cancelRoundDelivery();
  cancelAdvance();
  noteId = id;
  returnFocus = nodeTarget(id) ?? trigger;
  noteMode =
    mode ??
    (state.schema_version === 2 &&
    state.status === 'active' &&
    n.status === 'pending' &&
    !drafts.has(id)
      ? 'edit'
      : 'read');
  // Viewing pauses an automatic delivery and closing resumes it. Editing ends it; confirming the edit starts over.
  if (noteMode !== 'read') resumeDelivery = null;
  else if (interrupted) resumeDelivery = state.revision;
  // Changing an answered draft keeps the question the user was heading to.
  if ((noteMode === 'edit' || n.status === 'needs_review') && ready(n) && !drafts.has(id)) advanceId = id;
  renderNote();
  showNote();
}
async function modifyAnswer(id) {
  // Asking to change an answer ends a paused delivery, even if reopening it fails.
  resumeDelivery = null;
  if (drafts.has(id)) return editDraft(id);
  const n = state.nodes.find(n => n.id === id);
  if (!n) return;
  if (n.status !== 'needs_review') {
    const ok = await act(async () => {
      await post('/reopen', { id, expected_revision: state.revision });
    });
    if (
      !ok ||
      state.status !== 'active' ||
      state.nodes.find(n => n.id === id)?.status !== 'needs_review'
    )
      return;
  }
  openNode(id, nodeTarget(id), 'edit');
}
function renderNote() {
  const n = state.nodes.find(n => n.id === noteId);
  if (!n) {
    closeNote();
    return;
  }
  if (state.schema_version === 1 || state.status !== 'active' || n.status === 'answered')
    noteMode = 'read';
  const body = document.querySelector('#node-body'),
    actions = document.querySelector('#node-actions'),
    hadFocus = dialog.contains(document.activeElement);
  body.replaceChildren();
  actions.replaceChildren();
  const heading = el('h2', n.question);
  dialog.toggleAttribute('data-long', n.question.length > 32 || n.options.some(o => o.label.length > 28));
  heading.id = 'node-question';
  heading.tabIndex = -1;
  body.append(heading);
  const details = el('div', undefined, 'question-details');
  if (n.rationale) {
    const reason = el('details', undefined, 'question-reason');
    reason.append(el('summary', '为什么问这个'), el('p', n.rationale));
    details.append(reason);
  }
  const rephraseTarget = n.rephrases
    ? state.nodes.find(p => p.id === n.rephrases && p.answer)
    : null;
  const previous =
    state.nodes.find(
      p => p.id === lastAnsweredId && p.id !== n.id && (drafts.has(p.id) || p.status === 'answered')
    ) ??
    n.depends_on
      .map(id => state.nodes.find(n => n.id === id))
      .filter(n => n?.answer)
      .sort((a, b) => b.round - a.round)[0];
  if (previous && previous.id !== rephraseTarget?.id) {
    const text = displayAnswer(previous, drafts.get(previous.id) ?? previous.answer),
      aside = el('details', undefined, 'previous-answer'),
      summary = el('summary');
    summary.append(el('small', '上一句'), el('span', text, 'previous-excerpt'));
    aside.append(summary, el('blockquote', text));
    details.append(aside);
  }
  if (details.childElementCount) body.append(details);
  if (rephraseTarget) {
    const rawNote = rephraseTarget.answer.text.trim().replace(/\s+/g, ' '),
      excerpt = rawNote.length > 44 ? rawNote.slice(0, 44) + '…' : rawNote,
      currentAnswer = drafts.get(n.id) ?? n.answer,
      replaced = replacedQuestionIds(state.nodes),
      superseded = supersededBy(state.nodes);
    let notice;
    if (noteMode === 'edit') {
      if (isUnclear(rephraseTarget.answer)) {
        notice = `换个说法重问第 ${rephraseTarget.round} 轮那题${excerpt ? `：「${excerpt}」` : ''}。`;
      } else if (isReplaceableOnRephrase(rephraseTarget)) {
        notice = `这题定下后，会替换你第 ${rephraseTarget.round} 轮那句：「${excerpt}」`;
      } else if (canRephrase(rephraseTarget)) {
        notice = `接着你第 ${rephraseTarget.round} 轮那题细化，这题定下后原选保留，冲突处以这题为准${excerpt ? `（原句：「${excerpt}」）` : ''}。`;
      } else {
        notice = `接续自第 ${rephraseTarget.round} 轮那题${excerpt ? `（原句：「${excerpt}」）` : ''}。`;
      }
    } else if (n.status === 'needs_review') {
      notice = `待复核 · 尚未确认是否替代第 ${rephraseTarget.round} 轮那题${excerpt ? `（原句：「${excerpt}」）` : ''}。`;
    } else if (isDeferred(currentAnswer)) {
      notice =
        !drafts.has(n.id) && replaced.has(rephraseTarget.id)
          ? `待定 · 已承接第 ${rephraseTarget.round} 轮那题，将列入「还没定的」${excerpt ? `（原句：「${excerpt}」）` : ''}。`
          : `待定 · 尚未替代第 ${rephraseTarget.round} 轮那题${excerpt ? `（原句：「${excerpt}」）` : ''}。`;
    } else if (isUnclear(currentAnswer)) {
      notice =
        !drafts.has(n.id) && replaced.has(rephraseTarget.id)
          ? `仍没看懂 · 已承接第 ${rephraseTarget.round} 轮那题，等待下一轮换问${excerpt ? `（原句：「${excerpt}」）` : ''}。`
          : `仍没看懂 · 尚未替代第 ${rephraseTarget.round} 轮那题${excerpt ? `（原句：「${excerpt}」）` : ''}。`;
    } else if (drafts.has(n.id)) {
      notice = isReplaceableOnRephrase(rephraseTarget)
        ? `本轮提交后，会替换你第 ${rephraseTarget.round} 轮那句${excerpt ? `：「${excerpt}」` : ''}。`
        : canRephrase(rephraseTarget)
          ? `本轮提交后，第 ${rephraseTarget.round} 轮原选保留，冲突处以这题为准${excerpt ? `（原句：「${excerpt}」）` : ''}。`
          : `接续自第 ${rephraseTarget.round} 轮那题${excerpt ? `（原句：「${excerpt}」）` : ''}。`;
    } else if (replaced.has(rephraseTarget.id)) {
      notice = `已替换第 ${rephraseTarget.round} 轮那句${excerpt ? `：「${excerpt}」` : ''}。`;
    } else if (superseded.get(rephraseTarget.id)?.some(t => t.id === n.id)) {
      notice = `接续第 ${rephraseTarget.round} 轮那题细化，原选保留，冲突处以本题为准${excerpt ? `（原句：「${excerpt}」）` : ''}。`;
    } else {
      notice = `接续自第 ${rephraseTarget.round} 轮那题${excerpt ? `（原句：「${excerpt}」）` : ''}。`;
    }
    body.append(el('p', notice, 'rephrase-notice'));
  }
  if (n.status === 'needs_review')
    body.append(el('p', '上游或本题有改动，这个回答需要再确认。', 'review-note'));
  if (noteMode === 'edit') inputs(n, body);
  else {
    const answer = drafts.get(n.id) ?? n.answer,
      superseded = supersededBy(state.nodes).get(n.id),
      rounds = superseded?.length ? [...new Set(superseded.map(t => t.round))].join('、') : '',
      label = replacedQuestionIds(state.nodes).has(n.id)
        ? '已换个说法'
        : rounds
          ? `第 ${rounds} 轮已追问定案`
          : isUnclear(answer)
            ? '没看懂'
            : isDeferred(answer)
              ? '待定'
              : '已确认';
    body.append(el('p', displayAnswer(n, answer) || '尚未回答。', 'answer'));
    body.append(
      el(
        'p',
        drafts.has(n.id)
          ? '本轮草稿 · 尚未提交'
          : n.status === 'needs_review'
            ? '旧回答 · 待复核'
            : `第 ${n.round} 轮 · ${label}`,
        'draft-hint'
      )
    );
    if (state.schema_version === 2 && state.status === 'active')
      actions.append(button('改', () => modifyAnswer(n.id)));
  }
  if (
    state.schema_version === 2 &&
    state.status === 'active' &&
    n.status === 'needs_review' &&
    n.answer !== null
  ) {
    const keep = button(
      isUnclear(n.answer) ? '还是没看懂' : isDeferred(n.answer) ? '仍待定' : '仍然有效',
      () => saveReviewAnswer(n, n.answer)
    );
    keep.disabled = busy || !ready(n);
    actions.append(keep);
  }
  noteRevision = state.revision;
  noteBusy = busy;
  dialog.dataset.mode = noteMode;
  dialog.dataset.nodeId = n.id;
  if (busy) dialog.querySelectorAll('input,textarea,button').forEach(n => (n.disabled = true));
  else document.querySelector('#close-node').disabled = false;
  if (hadFocus) heading.focus({ preventScroll: true });
}
function renderSummaryNote() {
  const body = document.querySelector('#node-body');
  body.replaceChildren();
  document.querySelector('#node-actions').replaceChildren();
  renderSummary(body);
  document.querySelector('#node-question').tabIndex = -1;
  document.querySelector('#close-node').disabled = busy;
  noteRevision = state.revision;
  noteBusy = busy;
  dialog.dataset.mode = 'summary';
  delete dialog.dataset.nodeId;
}
function openSummary(event) {
  if (busy || stopped) return;
  cancelRoundDelivery();
  cancelAdvance();
  resumeDelivery = null;
  settleDraftEdit();
  noteId = null;
  noteMode = 'summary';
  returnFocus = event?.currentTarget ?? card.querySelector('#round-summary');
  renderSummaryNote();
  showNote();
}
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

function visibleBud(id) {
  const node = nodeTarget(id);
  if (node?.dataset.visible !== 'true') return null;
  const box = node.querySelector('.tree-hit').getBoundingClientRect(),
    frame = treeViewport.getBoundingClientRect();
  if (
    box.left >= frame.left && box.right <= frame.right &&
    box.top >= frame.top && box.bottom <= frame.bottom
  ) return box;
  return null;
}

function mascotPlace(bud, frame, size) {
  const gap = 5,
    center = bud.left + bud.width / 2,
    outward = center < frame.left + frame.width / 2 ? -1 : 1,
    left = frame.left + gap,
    right = frame.right - size - gap,
    x = clamp(center + outward * 10 - size / 2, left, right);
  if (bud.top - gap - size >= frame.top) return { x, y: bud.top - gap - size };
  if (bud.bottom + gap + size <= frame.bottom) return { x, y: bud.bottom + gap };
  const beside = outward === -1 ? bud.left - gap - size : bud.right + gap;
  return {
    x: beside >= left && beside <= right ? beside : outward === -1 ? bud.right + gap : bud.left - gap - size,
    y: clamp(bud.top + (bud.height - size) / 2, frame.top, frame.bottom - size)
  };
}

function positionPresence() {
  if (!presence) return;
  const frame = treeViewport.getBoundingClientRect(),
    size = presenceImage.width,
    bud = visibleBud(presence.anchor),
    spot = bud ? mascotPlace(bud, frame, size) : {
      x: frame.left + (frame.width - size) / 2,
      y: Math.max(frame.top, frame.bottom - size - 8)
    };
  presenceMascot.style.left = `${spot.x}px`;
  presenceMascot.style.top = `${spot.y}px`;
  if (sheetLayout.matches || presenceBubble.hidden) return;
  const width = presenceBubble.offsetWidth,
    height = presenceBubble.offsetHeight,
    center = spot.y + size / 2,
    toRight = spot.x + size + width <= frame.right,
    x = toRight ? spot.x + size : spot.x - width,
    y = clamp(center - height / 2, frame.top, frame.bottom - height);
  presenceBubble.dataset.side = toRight ? 'right' : 'left';
  presenceBubble.style.setProperty('--presence-left', `${x}px`);
  presenceBubble.style.setProperty('--presence-top', `${y}px`);
  presenceBubble.style.setProperty('--presence-tip', `${clamp(center - y, 12, height - 12)}px`);
}

function bubblePlace(bud, frame, mochi, size) {
  const ideal = dialog.offsetWidth,
    left = frame.left,
    right = frame.right,
    top = frame.top + 4,
    bottom = frame.bottom - 4,
    gap = 10,
    center = mochi.y + size * 0.67,
    edges = [
      { x: Math.min(mochi.x - gap, bud.left - gap), side: -1 },
      { x: Math.max(mochi.x + size + gap, bud.right + gap), side: 1 }
    ],
    outward = bud.left < left + frame.width / 2 ? -1 : 1,
    buds = [...treeCanvas.querySelectorAll('.tree-node[data-visible="true"]')]
      .filter(node => node.dataset.nodeId !== noteId)
      .map(node => node.getBoundingClientRect()),
    trunk = treeCanvas.querySelector('.tree-trunk')?.getBoundingClientRect(),
    controls = document.querySelector('.tree-controls').getBoundingClientRect(),
    matrix = treeCanvas.getScreenCTM(),
    branches = matrix
      ? view.getLayout().nodes.flatMap(n =>
          n.points.map(([x, y]) => ({ x: x * matrix.a + matrix.e, y: y * matrix.d + matrix.f }))
        )
      : [],
    candidates = [];
  function add(x, y, width, height, penalty, full) {
    const overlaps = b =>
      b && x < b.right + 4 && x + width > b.left - 4 && y < b.bottom + 4 && y + height > b.top - 4;
    // A squeezed bubble hides the choices behind a scrollbar; covering another bud is the lesser evil.
    const clipped = height < full - 1;
    const score =
      penalty +
      (clipped ? 1500 + (full - height) : 0) +
      1000 * (buds.filter(overlaps).length + Number(overlaps(controls))) +
      (overlaps(trunk) ? 35 : 0) +
      branches.filter(p => p.x > x && p.x < x + width && p.y > y && p.y < y + height).length +
      Math.abs(y + height / 2 - center) / 32;
    candidates.push({ x, y, width, maxHeight: height, score, clipped });
  }
  // offsetHeight is already capped by the CSS max-height; measure what the content really needs.
  const needed = () => dialog.scrollHeight + dialog.offsetHeight - dialog.clientHeight;
  const fullIdeal = needed();
  let customWidthSet = false;

  for (const edge of edges) {
    const room = edge.side === -1 ? edge.x - left : right - edge.x,
      width = Math.min(ideal, Math.floor(room));
    if (width < Math.min(dialog.hasAttribute('data-long') ? 352 : 212, ideal)) continue;
    let full = fullIdeal;
    if (width !== ideal) {
      dialog.style.setProperty('--bubble-width', width + 'px');
      customWidthSet = true;
      full = needed();
    } else if (customWidthSet) {
      dialog.style.removeProperty('--bubble-width');
      customWidthSet = false;
    }
    const height = Math.min(full, bottom - top),
      x = edge.side === -1 ? edge.x - width : edge.x,
      penalty = (ideal - width) / 9 + (edge.side === outward ? 0 : 2),
      obstacles = [...buds, controls].filter(b => b.right > x && b.left < x + width),
      positions = [center - height / 2, ...obstacles.flatMap(b => [b.top - height - 5, b.bottom + 5])];
    for (const y of positions) add(x, clamp(y, top, bottom - height), width, height, penalty, full);
  }

  if (customWidthSet) dialog.style.removeProperty('--bubble-width');
  const full = fullIdeal,
    width = ideal,
    x = clamp(mochi.x + (size - width) / 2, left, right - width),
    above = Math.min(bud.top, mochi.y) - gap,
    below = Math.max(bud.bottom, mochi.y + size) + gap;
  // Use the space above or below when a side would cover another bud.
  for (const [y, room] of [[null, above - top], [below, bottom - below]]) {
    if (room < 36) continue;
    const fit = Math.min(room, full);
    add(x, y ?? above - fit, width, fit, 32, full);
  }
  const best = candidates.sort((a, b) => a.score - b.score)[0],
    panel = Math.min(560, Math.max(96, (window.visualViewport?.height ?? innerHeight) - 158));
  // The fixed panel is the last resort: only when it shows more than the best bubble can.
  return best && (!best.clipped || best.maxHeight >= Math.min(full, panel)) ? best : null;
}

let lastNoteLayoutKey = '';
function positionNote(force = false) {
  const viewport = window.visualViewport;
  const vh = viewport?.height ?? innerHeight,
    vt = viewport?.offsetTop ?? 0;
  document.documentElement.style.setProperty('--visible-height', `${vh}px`);
  document.documentElement.style.setProperty('--visible-top', `${vt}px`);
  positionPresence();
  if (!dialog.open) {
    lastNoteLayoutKey = '';
    return;
  }

  // A bottom sheet on a short, wide screen can leave room for just the question title.
  const split = innerWidth >= 540 && innerWidth <= 960 && vh <= 520 &&
    dialog.hasAttribute('data-long') && ['edit', 'read'].includes(noteMode) &&
    card.dataset.scene === 'questions';
  const mobile = split || sheetLayout.matches;
  if (mobile) dialog.dataset.placement = split ? 'split' : 'sheet';
  const bud = noteId ? visibleBud(noteId) : null;
  if (!mobile) dialog.dataset.placement = bud ? 'bubble' : 'panel';
  mascot.toggleAttribute('hidden', !bud);
  bubbleLink.toggleAttribute('hidden', mobile || !bud);
  if (!bud) {
    lastNoteLayoutKey = '';
    return;
  }

  const frame = treeViewport.getBoundingClientRect(),
    size = mascot.width,
    mochi = mascotPlace(bud, frame, size);
  mascot.dataset.nodeId = noteId;
  mascot.style.left = mochi.x + 'px';
  mascot.style.top = mochi.y + 'px';
  if (mobile) {
    lastNoteLayoutKey = '';
    return;
  }

  const layoutSig = `${noteId}|${noteMode}|${state?.revision}|${Math.round(bud.left * 2)},${Math.round(bud.top * 2)}|${Math.round(frame.width)},${Math.round(frame.height)}|${dialog.scrollHeight}`;
  if (!force && layoutSig === lastNoteLayoutKey && dialog.dataset.placement === 'bubble') return;

  dialog.style.removeProperty('--bubble-max-height');
  dialog.style.removeProperty('--bubble-width');
  const place = bubblePlace(bud, frame, mochi, size);
  if (!place) {
    dialog.dataset.placement = 'panel';
    bubbleLink.setAttribute('hidden', '');
    lastNoteLayoutKey = '';
    return;
  }
  dialog.style.setProperty('--bubble-left', place.x + 'px');
  dialog.style.setProperty('--bubble-top', place.y + 'px');
  dialog.style.setProperty('--bubble-width', place.width + 'px');
  dialog.style.setProperty('--bubble-max-height', place.maxHeight + 'px');
  drawBubbleTail(dialog, place, { x: mochi.x + size / 2, y: mochi.y + size * 0.67 }, 18);
  lastNoteLayoutKey = `${noteId}|${noteMode}|${state?.revision}|${Math.round(bud.left * 2)},${Math.round(bud.top * 2)}|${Math.round(frame.width)},${Math.round(frame.height)}|${dialog.scrollHeight}`;
}
// One closed path: rounded body (radius r) with a small blunt tail that grows
// out of the side facing the mascot. No box-plus-triangle seams.
function drawBubbleTail(element, place, point, radius) {
  const w = element.offsetWidth,
    h = element.offsetHeight,
    x0 = place.x,
    y0 = place.y,
    x1 = x0 + w,
    y1 = y0 + h,
    r = Math.min(radius, h / 2, w / 2),
    half = 7;
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n)),
    f = n => Math.round(n * 10) / 10;
  const side =
    point.x < x0 && point.y >= y0 - 4 && point.y <= y1 + 4
      ? 'left'
      : point.x > x1 && point.y >= y0 - 4 && point.y <= y1 + 4
        ? 'right'
        : point.y < y0
          ? 'top'
          : point.y > y1
            ? 'bottom'
            : point.x < x0 + w / 2
              ? 'left'
              : 'right';
  const horizontal = side === 'left' || side === 'right';
  const c = horizontal
    ? { x: side === 'left' ? x0 : x1, y: clamp(point.y, y0 + r + half, y1 - r - half) }
    : { x: clamp(point.x, x0 + r + half, x1 - r - half), y: side === 'top' ? y0 : y1 };
  let dx = point.x - c.x,
    dy = point.y - c.y;
  const dist = Math.hypot(dx, dy) || 1;
  dx /= dist;
  dy /= dist;
  const len = clamp(dist - 26, 8, 70),
    tip = { x: c.x + dx * len, y: c.y + dy * len };
  // Traversal is clockwise: top L→R, right T→B, bottom R→L, left B→T.
  const along = { top: [1, 0], right: [0, 1], bottom: [-1, 0], left: [0, -1] }[side];
  const a = { x: c.x - along[0] * half, y: c.y - along[1] * half },
    b = { x: c.x + along[0] * half, y: c.y + along[1] * half };
  const blunt = 2.2,
    ta = { x: tip.x - along[0] * blunt, y: tip.y - along[1] * blunt },
    tb = { x: tip.x + along[0] * blunt, y: tip.y + along[1] * blunt };
  const tail = `L${f(a.x)} ${f(a.y)} Q${f(c.x + dx * len * 0.55 - along[0] * 1)} ${f(c.y + dy * len * 0.55 - along[1] * 1)} ${f(ta.x)} ${f(ta.y)} Q${f(tip.x + dx * 2)} ${f(tip.y + dy * 2)} ${f(tb.x)} ${f(tb.y)} Q${f(c.x + dx * len * 0.35 + along[0] * 2)} ${f(c.y + dy * len * 0.35 + along[1] * 2)} ${f(b.x)} ${f(b.y)} `;
  const t = side === 'top' ? tail : '',
    ri = side === 'right' ? tail : '',
    bo = side === 'bottom' ? tail : '',
    le = side === 'left' ? tail : '';
  const d = `M${f(x0 + r)} ${f(y0)} ${t}L${f(x1 - r)} ${f(y0)} Q${f(x1)} ${f(y0)} ${f(x1)} ${f(y0 + r)} ${ri}L${f(x1)} ${f(y1 - r)} Q${f(x1)} ${f(y1)} ${f(x1 - r)} ${f(y1)} ${bo}L${f(x0 + r)} ${f(y1)} Q${f(x0)} ${f(y1)} ${f(x0)} ${f(y1 - r)} ${le}L${f(x0)} ${f(y0 + r)} Q${f(x0)} ${f(y0)} ${f(x0 + r)} ${f(y0)} Z`;
  bubbleLink.querySelector('.bubble-tail-fill').setAttribute('d', d);
  bubbleLink.querySelector('.bubble-tail-edge').setAttribute('d', d);
  bubbleLink.dataset.target = noteId;
  bubbleLink.dataset.tipX = f(tip.x);
  bubbleLink.dataset.tipY = f(tip.y);
}
function syncNotePosition() {
  if (noteFrame) return;
  noteFrame = requestAnimationFrame(() => {
    noteFrame = 0;
    const advancing = askNext && replyTimer === null && !busy && !stopped;
    if (advancing) {
      const next = navigationTarget(),
        target = nodeTarget(next?.id);
      if (!next) {
        askNext = false;
        if (noteId && noteId === lastAnsweredId) {
          closeNote();
          card.querySelector('#round-summary[data-ready="true"]')?.focus({ preventScroll: true });
        }
      } else if (target?.dataset.visible === 'true') {
        if (!visibleBud(next.id)) document.querySelector('[data-tree-zoom=fit]').click();
        openNode(next.id, target, next.id === advanceId && working.has(next.id) ? 'edit' : undefined);
        return;
      }
    }
    positionNote();
    if (!stopped && ((advancing && askNext) || ((dialog.open || presence) && treeCanvas.dataset.growing === 'true')))
      syncNotePosition();
  });
}
function openFruit(fruit) {
  const ready =
    documentMatches() &&
    (documentState.phase === 'ready' ||
      documentState.chapters?.some(c => c.id === fruit.id && c.status === 'ready'));
  if (!allSubmitted() || !ready) {
    message('这个章节还在生成，完成后果子会成熟。');
    return;
  }
  window.open(
    '/document' +
      (documentState.phase === 'ready' ? '' : '?chapter=' + encodeURIComponent(fruit.id)) +
      '#' +
      fruit.anchor,
    '_blank',
    'noopener'
  );
}
// × on a flower you were only reading or changing: carry on with the question you left instead of
// leaving a bare tree. Escape still just closes and hands focus back to the flower.
function dismissNote() {
  const changed = !busy && !stopped && settleDraftEdit();
  if ((noteMode === 'read' || changed) && noteId !== null && openNextQuestion(noteId)) return;
  closeNote();
}
// Opens the question the user is heading to. A bud still growing is opened once it shows, as after an answer.
function openNextQuestion(skipId) {
  if (busy || stopped) return false;
  const next = navigationTarget(),
    target = next && next.id !== skipId ? nodeTarget(next.id) : null;
  if (!target) return false;
  if (target.dataset.visible !== 'true') {
    closeNote();
    askNext = true;
    syncNotePosition();
    return true;
  }
  if (!visibleBud(next.id)) document.querySelector('[data-tree-zoom=fit]').click();
  openNode(next.id, target, next.id === advanceId && working.has(next.id) ? 'edit' : undefined);
  return true;
}
document.querySelector('#close-node').addEventListener('click', dismissNote);
deliveryUndo.addEventListener('click', () => openSummary());
document.addEventListener('visibilitychange', syncDeliveryClock);
dialog.addEventListener('cancel', event => {
  event.preventDefault();
  if (busy) return;
  if (!stopped) settleDraftEdit();
  closeNote();
});
window.addEventListener('resize', syncNotePosition);
window.addEventListener('scroll', () => {
  if (dialog.open || presence) syncNotePosition();
});
window.visualViewport?.addEventListener('resize', syncNotePosition);
window.visualViewport?.addEventListener('scroll', syncNotePosition);
document.querySelector('.tree-controls').addEventListener('click', syncNotePosition);
const noteResize = new ResizeObserver(syncNotePosition);
noteResize.observe(treeViewport);
noteResize.observe(dialog);
noteResize.observe(presenceBubble);
reducedMotion.addEventListener('change', () => {
  for (const element of [mascot, dialog, bubbleLink, deliveryArt])
    element.getAnimations().forEach(animation => animation.cancel());
  if (reducedMotion.matches && replyTimer !== null && roundCanSubmit()) finishAnswerReply();
  syncNotePosition();
});
window.addEventListener('beforeunload', event => {
  if (state?.status === 'active' && (working.size || (drafts.size && !draftsSaved))) {
    event.preventDefault();
    event.returnValue = '';
  }
});
document.addEventListener('keydown', event => {
  if (picker.open || document.querySelector('#ideas-sheet').open || document.querySelector('#premises-sheet').open) return;
  if (!state || busy || stopped || event.defaultPrevented || event.isComposing) return;
  if (event.key === 'Escape') {
    // A held key must not skip Mochi's reply and then cancel the countdown it started.
    if (event.repeat) {
      event.preventDefault();
      return;
    }
    if (delivery) {
      event.preventDefault();
      openSummary();
    } else if (dialog.open) {
      event.preventDefault();
      settleDraftEdit();
      closeNote();
    }
    return;
  }
  if (
    (event.code === 'Space' || event.key === ' ') &&
    !dialog.open &&
    !event.target.matches('button,textarea,input,a,summary,[role=button]')
  ) {
    const summary = card.querySelector('#round-summary[data-ready="true"]');
    if (summary && !summary.disabled) {
      event.preventDefault();
      summary.click();
      return;
    }
  }
  if (!dialog.open || !dialog.contains(event.target)) return;
  if (noteMode === 'summary') {
    if (event.key === 'Enter' || event.code === 'Space') {
      const submit = dialog.querySelector('.primary');
      if (submit && !submit.disabled && event.target.id === 'node-question') {
        event.preventDefault();
        submit.click();
      }
    }
    return;
  }
  if (noteMode !== 'edit') return;
  const inText = event.target.matches('textarea,input[type=text]');
  if (inText) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      event.target.form?.requestSubmit();
    }
    return;
  }
  // A held key must not clear the chosen option and then choose and confirm it again.
  if (event.repeat && (/^[1-9]$/.test(event.key) || event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    return;
  }
  if (/^[1-9]$/.test(event.key)) {
    const input = dialog.querySelector(`[data-shortcut="${event.key}"]`);
    if (input && !input.disabled) {
      event.preventDefault();
      input.click();
      if (input.type === 'checkbox') input.focus();
    }
  } else if (
    event.key === 'Enter' &&
    event.target.matches('input[type=radio],input[type=checkbox]')
  ) {
    event.preventDefault();
    if (event.target.type === 'radio') event.target.click();
    else event.target.form?.requestSubmit();
  } else if (event.key === ' ' && event.target.matches('input[type=radio]:checked')) {
    // Chromium does not click a radio that is already checked, so Space alone would not clear it.
    event.preventDefault();
    event.target.click();
  } else if (event.key.startsWith('Arrow') && event.target.matches('input[type=radio]')) {
    const group = [...dialog.querySelectorAll('input[type=radio]:enabled')],
      step = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1,
      index = (group.indexOf(event.target) + step + group.length) % group.length;
    event.preventDefault();
    group[index]?.focus();
  }
});

let lastDocSequence = null,
  lastGuidanceRevision = null,
  eventSource = null,
  sseConnectTimer = null;

function closeEventStream() {
  clearTimeout(sseConnectTimer);
  sseConnectTimer = null;
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
}

function scheduleEventStream() {
  if (stopped || eventSource || sseConnectTimer || typeof EventSource === 'undefined') return;
  // Delay opening SSE slightly past initial load so automated networkidle checks settle cleanly.
  sseConnectTimer = setTimeout(() => {
    sseConnectTimer = null;
    if (stopped || eventSource) return;
    try {
      const es = new EventSource('/events');
      eventSource = es;
      es.addEventListener('change', () => {
        if (!stopped) refresh().catch(() => {});
      });
      es.addEventListener('error', () => {
        if (stopped) closeEventStream();
      });
    } catch {}
  }, 650);
}

window.addEventListener('beforeunload', closeEventStream);

async function refresh(force = false) {
  const sequence = ++refreshSequence;
  const fullFetch = force || !state || !aiInstance;
  let response, docResponse, progressResponse, adviceResponse;
  if (fullFetch) {
    [response, docResponse, progressResponse, adviceResponse] = await Promise.all([
      fetch('/state', { cache: 'no-store' }),
      fetch('/document/status', { cache: 'no-store' }),
      fetch('/progress', { cache: 'no-store' }),
      fetch('/guidance', { cache: 'no-store' })
    ]);
  } else {
    const etag = `"${aiInstance}:${state.revision}"`;
    [response, progressResponse] = await Promise.all([
      fetch('/state', { cache: 'no-store', headers: { 'if-none-match': etag } }),
      fetch('/progress', { cache: 'no-store' })
    ]);
    const headerDocSeq = progressResponse.headers.get('x-grow-me-doc-seq'),
      headerRev = progressResponse.headers.get('x-grow-me-revision'),
      headerInst = progressResponse.headers.get('x-grow-me-instance'),
      needDoc =
        headerDocSeq === null ||
        Number(headerDocSeq) !== lastDocSequence ||
        headerInst !== aiInstance,
      needAdvice =
        response.status !== 304 ||
        headerRev === null ||
        Number(headerRev) !== lastGuidanceRevision ||
        headerInst !== aiInstance;
    [docResponse, adviceResponse] = await Promise.all([
      needDoc ? fetch('/document/status', { cache: 'no-store' }) : Promise.resolve(null),
      needAdvice ? fetch('/guidance', { cache: 'no-store' }) : Promise.resolve(null)
    ]);
  }
  if (
    (!response.ok && response.status !== 304) ||
    !progressResponse.ok ||
    (docResponse && !docResponse.ok) ||
    (adviceResponse && !adviceResponse.ok)
  )
    throw Error('读取本机状态失败');
  const next = response.status === 304 ? state : await response.json(),
    progress = await progressResponse.json(),
    doc = docResponse ? await docResponse.json() : documentState,
    advice = adviceResponse ? await adviceResponse.json() : null;
  if (stopped) return;
  if (state && next.session_id !== state.session_id) {
    ideaSheet.sync(state, false);
    if (picker.open) picker.close();
    stopped = true;
    closeEventStream();
    cancelAdvance();
    cancelRoundDelivery();
    hidePresence();
    document
      .querySelectorAll(
        '#card input,#card button,#card textarea,#node-dialog input,#node-dialog button,#node-dialog textarea'
      )
      .forEach(n => (n.disabled = true));
    document.querySelector('#connection').textContent =
      '此地址已换成另一个访谈。请复制提醒，恢复原会话后继续。';
    return;
  }
  const instance = response.headers.get('x-grow-me-instance');
  if (
    !instance ||
    [docResponse, progressResponse, adviceResponse]
      .filter(Boolean)
      .some(r => r.headers.get('x-grow-me-instance') !== instance) ||
    progress?.session_id !== next.session_id ||
    progress.revision !== next.revision ||
    (advice && (advice.session_id !== next.session_id || advice.revision !== next.revision)) ||
    (docResponse && (doc.source?.session_id !== next.session_id || doc.source?.revision !== next.revision))
  )
    throw Error('状态正在变更，稍后重读');
  if (sequence < appliedRefresh || (state && next.revision < state.revision)) return;
  appliedRefresh = sequence;
  const changed = !state || next.revision !== state.revision,
    planChanged = planRequested !== Boolean(progress.plan_requested) ||
      ideasRequested !== Boolean(progress.ideas_requested),
    gapChanged = gapCheck !== (progress.gap_check ?? null),
    reviewerChanged = reviewer?.ticket !== progress.reviewer?.ticket,
    docChanged = docResponse
      ? JSON.stringify({ ...doc, server_now: 0 }) !==
        JSON.stringify({ ...documentState, server_now: 0 })
      : false;
  if (changed) {
    const old = state;
    // Another tab may have submitted the question still open here. Retire its
    // editor before rendering the final offer, without closing a user-opened history view.
    const submittedElsewhere = dialog.open && noteMode === 'edit' && noteId &&
      old?.nodes.some(n => n.id === noteId && n.status === 'pending') &&
      next.nodes.some(n => n.id === noteId && n.status === 'answered');
    const invalidated = new Set();
    for (const n of next.nodes) {
      const previous = old?.nodes.find(p => p.id === n.id);
      if (
        previous &&
        (JSON.stringify(previous.answer) !== JSON.stringify(n.answer) ||
          (n.status === 'needs_review' && previous.status !== 'needs_review'))
      )
        invalidated.add(n.id);
    }
    let count;
    do {
      count = invalidated.size;
      for (const n of next.nodes)
        if (
          n.depends_on.some(id => invalidated.has(id)) ||
          (n.rephrases && invalidated.has(n.rephrases))
        )
          invalidated.add(n.id);
    } while (count !== invalidated.size);
    for (const n of next.nodes)
      if (n.status === 'answered' || invalidated.has(n.id)) {
        drafts.delete(n.id);
        working.delete(n.id);
      }
    if (!old || old.current_round !== next.current_round) {
      if (!dialog.open) askNext = true;
      waitingSince = null;
    }
    state = next;
    if (submittedElsewhere) closeNote();
    if (!old) restoreDrafts();
    else if (state.schema_version === 2) saveDrafts();
  }
  if (docResponse) {
    documentState = doc;
    lastDocSequence = doc.sequence ?? null;
  }
  planRequested = Boolean(progress.plan_requested);
  ideasRequested = Boolean(progress.ideas_requested);
  gapCheck = progress.gap_check ?? null;
  reviewer = progress.reviewer ?? null;
  if (reviewerChanged && picker.open) picker.close();
  if (advice) {
    guidance = advice.recommendations;
    lastGuidanceRevision = advice.revision;
  }
  reminderButton.disabled = false;
  if (instance !== aiInstance) {
    aiInstance = instance;
    aiOpenedAt = performance.now();
  }
  aiActivity = progress.ai ?? null;
  scheduleEventStream();
  if (isWaiting()) {
    if (waitingSince === null || planChanged || gapChanged)
      waitingSince =
        performance.now() -
        (progress?.session_id === state.session_id &&
        progress.revision === state.revision &&
        progress.started_at !== null
          ? Math.max(0, progress.server_now - progress.started_at)
          : 0);
  } else waitingSince = null;
  const key = ['requested', 'generating'].includes(doc.phase)
    ? state.session_id + '/' + doc.job_id
    : null;
  if (key !== documentKey) {
    documentKey = key;
    documentSince = key
      ? performance.now() -
        Math.max(0, (doc.server_now ?? Date.now()) - (doc.started_at ?? Date.now()))
      : null;
  }
  document.querySelector('#connection').textContent =
    state.schema_version === 1
      ? 'v1 历史访谈 · 只读'
      : state.status === 'complete'
        ? allSubmitted()
          ? '已保存 · 本机文档预览'
          : '保存状态与答案待核对'
        : '已连接本机';
  if (
    changed ||
    planChanged ||
    (gapChanged && isWaiting()) ||
    reviewerChanged ||
    docChanged ||
    assistantDisplay !== assistantStatus() ||
    force ||
    renderFailed
  )
    render();
  if (reviewerChanged && reviewer?.stage === 'pick') showPicker();
  const note = document.querySelector('#heartbeat-work');
  if (note) {
    note.textContent = heartbeatNote();
    note.hidden = !note.textContent;
  }
}
async function poll() {
  if (stopped) return;
  try {
    await refresh();
  } catch (error) {
    if (!stopped) {
      document.querySelector('#connection').textContent =
        '连接已断开，正在重连；已提交答案仍在本机。';
      if (!state) message('暂时读不到问题，将自动重连。', true);
    }
  }
  if (!stopped) {
    // Once a saved interview is finalized & ready, back off idle polling dramatically.
    const settledComplete =
      state?.status === 'complete' &&
      (state.schema_version === 1 || (documentState.phase === 'ready' && documentMatches()));
    setTimeout(poll, settledComplete ? 5000 : 1000);
  }
}
async function copyReminder() {
  if (!state) return;
  const fromPresence = isSleeping() && !presencePanel.hidden && !dialog.open ? presence : null;
  const text =
    '请继续 grow-me。恢复后的第一步先运行一次 check.mjs，核对会话身份、实例和 revision，再做别的事；curl GET 不算轮询。服务若已停止，先按原启动回执重启原会话并立即运行 check.mjs。\n' +
    JSON.stringify({
      session_id: state.session_id,
      current_round: state.current_round,
      url: location.origin
    });
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {}
  if (fromPresence) {
    if (fromPresence !== presence || !isSleeping() || dialog.open) return;
    presenceCopy.textContent = copied
      ? '提醒已经复制好了。去跟 AI 的聊天窗口粘贴，喊它一声；它一回来，我就醒。'
      : '没能复制。请手动复制下面的提醒，去跟 AI 的聊天窗口粘贴。';
    presenceReminder.value = copied ? '' : text;
    presenceReminder.hidden = copied;
    presenceRetry.hidden = false;
    if (!copied) {
      presenceReminder.focus({ preventScroll: true });
      presenceReminder.select();
    }
    syncNotePosition();
  } else if (copied) {
    message('提醒已复制，去跟 AI 的聊天窗口粘贴。');
  } else {
    const body = document.querySelector('#node-body'),
      actions = document.querySelector('#node-actions'),
      heading = el('h2', '复制续接提醒');
    heading.id = 'node-question';
    heading.tabIndex = -1;
    settleDraftEdit();
    cancelAdvance();
    cancelRoundDelivery();
    resumeDelivery = null;
    noteId = null;
    noteMode = 'reminder';
    returnFocus = reminderButton;
    body.replaceChildren(heading);
    actions.replaceChildren();
    const field = el('textarea', undefined, 'field');
    field.readOnly = true;
    field.value = text;
    field.setAttribute('aria-label', '续接提醒');
    body.append(el('p', '复制下面的文字，粘回原对话。', 'w'), field);
    showNote();
    field.select();
  }
}
reminderButton.addEventListener('click', copyReminder);
presenceMascot.addEventListener('click', copyReminder);
presenceRetry.addEventListener('click', copyReminder);
setInterval(() => {
  const late = document.querySelector('#long-wait');
  if (late) late.hidden = waitingSince === null || performance.now() - waitingSince <= 60000;
  const elapsed = document.querySelector('#wait-elapsed');
  if (elapsed)
    elapsed.textContent = `已等待 ${Math.max(0, Math.floor((performance.now() - Number(elapsed.dataset.since)) / 1000))} 秒`;
}, 500);
poll();
