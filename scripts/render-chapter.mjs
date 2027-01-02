import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fingerprint } from './document.mjs';
import { validateTree } from './model.mjs';
import {
  decisionText,
  followupNote,
  inFlightQuestionIds,
  isDeferred,
  isUnresolved,
  replacedQuestionIds,
  supersededBy
} from '../assets/answers.mjs';
import { chapterAnchor, chapterIdsByNode, chapters } from '../assets/topics.mjs';
import { isMain } from './entry.mjs';
import { normalizeTaskSpace } from './read-task.mjs';

const escape = value =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
// Work items cite confirmed answers by this ID in data-decisions.
// The last-round question that confirms the core ideas. Left unanswered it marks the ideas as not seen
// instead of becoming an open question for the loop.
export const CORE_IDEAS_NODE = 'core-ideas';

export const decisionId = id =>
  /^[a-z\d_-]+$/i.test(id) ? 'decided-' + id : 'decided~' + chapterAnchor(id);
export const premiseId = id => 'premise-' + id;
export const premiseDecisionText = (body, followup = '') =>
  ['开场前提（开场前已定）：' + body, followup].filter(Boolean).join('\n');

export function premisesCard(tree) {
  const list = tree?.premises ?? [];
  if (!list.length) return '';
  const items = list.map(item => {
    const hasDetail = typeof item.detail === 'string' && item.detail.trim().length > 0;
    const head = hasDetail
      ? `<p><span class="question-origin">开场前提</span> <strong data-field="question">${escape(item.title)}</strong></p>`
      : `<p><span class="question-origin" data-field="question">开场前已定前提</span></p>`;
    const body = hasDetail ? item.detail : item.title;
    return `<li id="${escape(premiseId(item.id))}" data-kind="decision" data-origin="premise">${head}<div class="frozen-answer" data-field="answer">${escape(body).replaceAll('\r', '&#13;')}</div></li>`;
  });
  return `<section id="pre-interview-premises" class="premises-card" data-premises-record="v2"><h3>开场前已定前提</h3><ul>${items.join('\n')}</ul></section>`;
}

// Expected confirmed decisions as chapter rendering emits them, keyed by decision ID.
export function expectedDecisionsForTree(tree, { chapterId = null } = {}) {
  const nodes = tree?.nodes ?? [],
    replaced = replacedQuestionIds(nodes),
    inFlight = inFlightQuestionIds(nodes),
    superseded = supersededBy(nodes),
    chapterOf = chapterIdsByNode(tree),
    selectedNodes = chapterId
      ? (chapters(tree).find(c => c.id === chapterId)?.nodes ?? [])
      : nodes.filter(node => !replaced.has(node.id));
  const map = new Map(
    selectedNodes
      .filter(node => !inFlight.has(node.id) && node.answer && !isUnresolved(node.answer))
      .map(node => {
        const choices = node.answer.option_ids.map(id =>
          normalizeTaskSpace(node.options.find(option => option.id === id).label)
        );
        const targets = superseded.get(node.id) ?? [];
        const followup = normalizeTaskSpace(followupNote(targets));
        return [
          decisionId(node.id),
          {
            question: normalizeTaskSpace(node.question),
            decision: decisionText(choices, node.answer.text, followup),
            choices,
            answer: node.answer.text,
            followup,
            supersededBy: targets.map(t => decisionId(t.id)),
            chapterAnchor: chapterAnchor(chapterOf.get(node.id))
          }
        ];
      })
  );
  if (!chapterId) {
    for (const item of tree?.premises ?? []) {
      const hasDetail = typeof item.detail === 'string' && item.detail.trim().length > 0;
      const body = hasDetail ? item.detail : item.title;
      map.set(premiseId(item.id), {
        question: hasDetail ? normalizeTaskSpace(item.title) : '开场前已定前提',
        decision: premiseDecisionText(body),
        choices: [],
        answer: body,
        followup: '',
        supersededBy: [],
        chapterAnchor: null
      });
    }
  }
  return map;
}
// Expected frozen source nodes (including pending/deferred transcripts) mapped to their chapter anchor.
export function expectedSourceNodesForTree(tree, { chapterId = null } = {}) {
  const nodes = tree?.nodes ?? [],
    replaced = replacedQuestionIds(nodes),
    chapterOf = chapterIdsByNode(tree),
    selectedNodes = chapterId
      ? (chapters(tree).find(c => c.id === chapterId)?.nodes ?? [])
      : nodes.filter(node => !replaced.has(node.id));
  return new Map(selectedNodes.map(node => [node.id, chapterAnchor(chapterOf.get(node.id))]));
}
export function renderChapter(status, tree, chapterId, explanation, { title } = {}) {
  validateTree(tree);
  if (
    tree.status !== 'complete' ||
    tree.nodes.some(n => n.status !== 'answered') ||
    !status.job_id ||
    !['requested', 'generating'].includes(status.phase)
  )
    throw Error('需要已保存冻结的访谈和当前生成任务');
  if (
    status.source?.session_id !== tree.session_id ||
    status.source.revision !== tree.revision ||
    status.source.digest !== fingerprint(tree)
  )
    throw Error('冻结来源不匹配');
  const chapter = chapters(tree).find(c => c.id === chapterId),
    binding = status.source.chapters.find(c => c.id === chapterId);
  if (
    !chapter ||
    !binding ||
    JSON.stringify(binding.node_ids) !== JSON.stringify(chapter.nodes.map(n => n.id))
  )
    throw Error('章节归属不匹配');
  if (
    typeof explanation !== 'string' ||
    !explanation.trim() ||
    /^\s*(?:event:|data:|\{)/.test(explanation)
  )
    throw Error('需要已写好的说明性 HTML');
  if (title !== undefined && (typeof title !== 'string' || !title.trim()))
    throw Error('章节标题需要一句可读的主题名');
  const deferredQuestions = [];
  const superseded = supersededBy(tree.nodes);
  const inFlight = inFlightQuestionIds(tree.nodes);
  const answers = chapter.nodes.map(node => {
    const pending = isDeferred(node.answer),
      unsettledFollowup = inFlight.has(node.id),
      notConfirmed = isUnresolved(node.answer) || unsettledFollowup,
      selected = node.answer.option_ids.map(id => node.options.find(option => option.id === id)),
      options = selected.length
        ? `<p><strong>${pending ? '你暂选' : '你选'}</strong></p><ul>${selected.map(option => `<li data-field="choice">${escape(option.label)}</li>`).join('')}</ul>`
        : '',
      note = node.answer.text
        ? `<p><strong>你的原话</strong></p><div class="frozen-answer" data-field="answer">${escape(node.answer.text).replaceAll('\r', '&#13;')}</div>`
        : '',
      targets = !notConfirmed ? (superseded.get(node.id) ?? []) : [],
      followupText = followupNote(targets),
      supersededAttr = targets.length
        ? ` data-superseded-by="${escape(targets.map(t => decisionId(t.id)).join(' '))}"`
        : '',
      followup = followupText
        ? `<p class="decision-followup" data-field="followup">${escape(followupText)}</p>`
        : '',
      state = pending || unsettledFollowup ? ' data-pending-answer="true"' : '',
      decision = notConfirmed
        ? ''
        : ` id="${escape(decisionId(node.id))}" data-kind="decision"${supersededAttr}`,
      label = pending
        ? ` <span class="question-origin">${node.id === CORE_IDEAS_NODE ? '没答，核心想法标了没看过' : '待定'}</span>`
        : unsettledFollowup
          ? ' <span class="question-origin">追问未定</span>'
          : '';
    if (pending && node.id !== CORE_IDEAS_NODE) deferredQuestions.push(node.question);
    return `<section data-source-node="${escape(node.id)}"${state}${decision}><p><strong>问</strong> <span data-field="question">${escape(node.question)}</span>${label}</p>${options}${note}${followup}</section>`;
  });
  const movedNotice =
    !answers.length && chapter.moved_to?.length
      ? `<p class="chapter-moved">本话题已在后续追问中并入：${chapter.moved_to
          .map(target => `<a href="#${escape(target.anchor)}">${escape(target.title)}</a>`)
          .join('、')}。</p>`
      : '';
  return {
    source: {
      session_id: tree.session_id,
      revision: tree.revision,
      digest: status.source.digest,
      job_id: status.job_id
    },
    view: 'chapter',
    chapter_id: chapterId,
    title: title?.trim() ?? binding.title,
    ...(deferredQuestions.length ? { deferred_questions: deferredQuestions } : {}),
    html: `<div class="writer-explanation">${explanation}</div>
${movedNotice}<details class="interview"><summary>访谈原话（${answers.length} 问）</summary>
<div class="interview-answers" data-interview-transcript="v2">${answers.join('\n')}</div></details>`
  };
}
if (isMain(import.meta.url)) {
  const args = process.argv.slice(2),
    value = name => args[args.indexOf(name) + 1];
  if (args.includes('--help'))
    console.log(
      'node scripts/render-chapter.mjs --context <status.json> --tree <tree.json> --chapter <root-id> [--title <topic-name>] --explanation <prose.html> --out <parts/chapter.json>\nOriginal answers are escaped and rendered directly from the frozen tree. AI supplies explanatory HTML only.'
    );
  else
    try {
      for (const key of ['--context', '--tree', '--chapter', '--explanation', '--out'])
        if (!args.includes(key) || !value(key)) throw Error(key + ' required');
      const result = renderChapter(
        JSON.parse(readFileSync(value('--context'), 'utf8')),
        JSON.parse(readFileSync(value('--tree'), 'utf8')),
        value('--chapter'),
        readFileSync(value('--explanation'), 'utf8'),
        { title: args.includes('--title') ? value('--title') : undefined }
      );
      const file = value('--out'),
        temp = file + '.' + process.pid + '.tmp';
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(temp, JSON.stringify(result, null, 2) + '\n', 'utf8');
      renameSync(temp, file);
      console.log(JSON.stringify({ file, chapter_id: result.chapter_id, source: result.source }));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
}
