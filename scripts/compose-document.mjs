import { isMain } from './entry.mjs';
import { bindReader, readerAssets } from './loop-progress.mjs';
import { localUrl } from './runtime-client.mjs';
import { existsSync, readFileSync, writeFileSync, readdirSync, renameSync, mkdirSync, rmSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { isConfirmed, isDeferred } from '../assets/answers.mjs';
import { chapterAnchor } from '../assets/topics.mjs';
import { validateDocument } from './document.mjs';
import { ideasCard as frozenIdeasCard } from './ideas.mjs';
import { readTaskHtml } from './read-task.mjs';
import { isDeepStrictEqual } from 'node:util';
import { CORE_IDEAS_NODE, renderChapter, expectedDecisionsForTree, expectedSourceNodesForTree, premisesCard } from './render-chapter.mjs';
import { hasHtmlDecisionContract, taskDefinitions, validateTask } from './validate-task.mjs';

const escape = value =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;');
const partError = (file, detail) =>
  Error(file ? `分片 ${JSON.stringify(file)}：${detail}` : detail);
const frozenQuestions = tree =>
  new Map(
    (tree?.nodes ?? [])
      .filter(node => isDeferred(node.answer) && node.id !== CORE_IDEAS_NODE)
      .map(node => [node.id, node.question])
  );
const questionId = id =>
  /^[a-z\d_-]+$/i.test(id) ? 'deferred-' + id : 'deferred~' + chapterAnchor(id);
// Confirmed answers as the chapter transcript shows them, keyed by their decision ID.
const frozenDecisions = tree => expectedDecisionsForTree(tree);
// The user's chosen labels and own words. A feeling word inside them is the user's, not a vague criterion.
export const userWords = tree => [
  ...(tree?.nodes ?? []).flatMap(node => node.answer ? [
    ...(node.answer.option_ids ?? []).map(id => node.options?.find(option => option.id === id)?.label),
    node.answer.text
  ] : []),
  ...(tree?.premises ?? []).flatMap(item => [item.title, item.detail])
].filter(text => typeof text === 'string' && text.trim().length > 1);
// Dates on the page follow the clock of the machine that wrote the plan, with its UTC offset.
export function localStamp(date) {
  const pad = n => String(n).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const zone = (offset < 0 ? '-' : '+') + pad(Math.trunc(Math.abs(offset) / 60)) + ':' + pad(Math.abs(offset) % 60);
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return { day, text: `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}（UTC${zone}）` };
}
const questionOrigins = { user: '你提的', suggestion: 'AI 的建议', deferred: '待定的题' };

function pendingQuestions(status, chapterParts, tree, design) {
  const frozen = frozenQuestions(tree);
  const chapterQuestions = status.source.chapters.flatMap(chapter => {
    const part = chapterParts.get(chapter.id);
    const known = (chapter.node_ids ?? []).filter(id => frozen.has(id));
    const texts = new Set(known.map(id => frozen.get(id)));
    return [
      ...known.map(id => ({ id: questionId(id), text: frozen.get(id), anchor: chapter.anchor })),
      ...(part?.deferred_questions ?? [])
        .filter(question => !texts.has(question))
        .map((text, index) => ({
          id: `pending-${chapter.anchor}-${index + 1}`,
          text,
          anchor: chapter.anchor
        }))
    ];
  });
  return [...chapterQuestions, ...(design?.open_questions ?? [])];
}

function pendingList(questions) {
  if (!questions.length) return '';
  const items = questions.map(({ id, text, anchor, origin = 'deferred' }) => {
    const label = `<span class="question-origin" data-field="origin">${questionOrigins[origin]}</span>`;
    const body = anchor ? `<a href="#${escape(anchor)}">${escape(text)}</a>` : escape(text);
    return `<li id="${escape(id)}" data-kind="question" data-question-origin="${origin}">${label} ${body}</li>`;
  });
  return `<ul class="pending-list">${items.join('\n')}</ul>`;
}

function checkDesign(part, status, file) {
  for (const key of ['position', 'next']) {
    if (part[key] !== undefined && (typeof part[key] !== 'string' || !part[key].trim()))
      throw partError(file, `${key} 需要一句话`);
  }
  if (part.open_questions === undefined) return part;
  if (!Array.isArray(part.open_questions)) throw partError(file, 'open_questions 需要待定事项列表');
  const open_questions = part.open_questions.map(question => {
    if (
      typeof question?.id !== 'string' || !/^\S+$/.test(question.id) ||
      typeof question.text !== 'string' || !question.text.trim() ||
      typeof question.origin !== 'string' || !Object.hasOwn(questionOrigins, question.origin)
    ) throw partError(file, 'open_questions 每项需要 id、text 和有效的 origin');
    const chapter = status.source.chapters.find(c => c.id === question.chapter_id);
    if (question.chapter_id !== undefined && !chapter)
      throw partError(file, 'open_questions 关联了不存在的章节');
    return { id: question.id, text: question.text, origin: question.origin, anchor: chapter?.anchor };
  });
  return { ...part, open_questions };
}

function acceptanceTable(html) {
  if (!/^\s*<tr[\s>]/i.test(html)) return html;
  return `<div class="table-wrap" role="region" aria-labelledby="verification-title" tabindex="0">
<table class="acceptance-table"><thead><tr><th scope="col">验什么</th><th scope="col">怎么做</th><th scope="col">应该看到</th><th scope="col">结论</th></tr></thead>
<tbody>${html}</tbody></table></div>`;
}

export function composeDocument(status, parts, { preview = false, tree = null, files = [] } = {}) {
  if (!status.job_id || !['requested', 'generating'].includes(status.phase))
    throw Error('需要当前冻结访谈的生成任务');
  const views = new Map(),
    chapterParts = new Map();
  for (const [index, part] of parts.entries()) {
    const file = files[index];
    if (!part?.source || typeof part.source !== 'object' || Array.isArray(part.source))
      throw partError(file, 'source 必须是分片来源对象');
    for (const key of ['session_id', 'revision', 'digest', 'job_id']) {
      if (!Object.hasOwn(part.source, key)) throw partError(file, `缺少 source.${key}`);
      if (part.source[key] !== (key === 'job_id' ? status.job_id : status.source[key]))
        throw partError(file, `source.${key} 与当前生成任务不符，分片已过期`);
    }
    if (
      typeof part.html !== 'string' ||
      !part.html.trim() ||
      /^\s*(?:event:|data:|\{)/.test(part.html)
    )
      throw partError(file, 'html 必须是已写好的 HTML 正文');
    if (part.view === 'chapter') {
      if (
        !status.source.chapters.some(c => c.id === part.chapter_id) ||
        chapterParts.has(part.chapter_id)
      )
        throw partError(file, 'chapter_id 对应的章节不存在或重复');
      if (
        part.deferred_questions !== undefined &&
        (!Array.isArray(part.deferred_questions) ||
          part.deferred_questions.some(
            question => typeof question !== 'string' || !question.trim()
          ))
      )
        throw partError(file, 'deferred_questions 需要问题文本');
      chapterParts.set(part.chapter_id, part);
    } else {
      if (!['design', 'plan', 'acceptance'].includes(part.view) || views.has(part.view))
        throw partError(file, 'view 对应的视图不存在或重复');
      views.set(part.view, part.view === 'design' ? checkDesign(part, status, file) : part);
    }
  }
  if (!preview && (views.size !== 3 || chapterParts.size !== status.source.chapters.length))
    throw Error('最终文档需要三个视图和全部章节');
  const design = views.get('design'),
    pending = '<p class="small">本部分仍在生成；完成的主题章节已可阅读。</p>';
  const chapters = status.source.chapters.map(chapter => ({
    anchor: escape(chapter.anchor),
    title: escape(chapterParts.get(chapter.id)?.title ?? chapter.title),
    part: chapterParts.get(chapter.id)
  }));
  const chapterHtml = chapters.map(({ anchor, title, part }) =>
    `<article id="${anchor}" class="chapter"${part ? ' data-chapter-ready="true"' : ''}><h3>${title}</h3>${part?.html ?? pending}</article>`
  ).join('\n');
  const decisions = pendingList(pendingQuestions(status, chapterParts, tree, design)) + (design?.decisions ?? '');
  // The core ideas card opens the design view, ahead of the chapters.
  const designPart = design?.html ?? pending;
  const ideasCard = designPart.match(/<section\b[^>]*\bdata-kind=(["']?)ideas\1[\s>][^>]*>?[\s\S]*?<\/section>/)?.[0] ?? '';
  if (tree?.core_ideas && ideasCard) throw Error('核心想法由冻结记录生成，请移除手写卡片');
  if (tree?.premises?.length && /\bdata-premises-record\b/.test(designPart))
    throw Error('开场前提由冻结记录生成，请移除手写卡片');
  const designHtml = (tree?.core_ideas ? frozenIdeasCard(tree) : ideasCard) +
    (tree?.premises?.length ? premisesCard(tree) : '') +
    chapterHtml + designPart.replace(ideasCard, '');
  const plan = views.get('plan')?.html ?? pending;
  const acceptance = acceptanceTable(views.get('acceptance')?.html ?? pending);
  const definitions = taskDefinitions(decisions + designHtml + plan + acceptance);
  const pendingCount = definitions.filter(entry => entry.kind === 'question').length;
  const pendingTitle = `还没定的（${pendingCount} 件）`;
  const numberIndex = definitions.filter(entry => entry.id && /^(?:R|AC|W)\d+$/.test(entry.id))
    .map(({ id, name }) => `<li><code>${escape(id)}</code> <a href="#${escape(id)}">${escape(name || '查看定义')}</a></li>`)
    .join('\n');
  const started = new Date(status.started_at ?? Date.now());
  const generatedAt = started.toISOString();
  const local = localStamp(started);
  // Embed the reading aids only once, in the portable final HTML.
  const values = {
    MAPCSS: preview ? '' : readerAssets('css'),
    MAPJS: preview ? '' : readerAssets('js'),
    TITLE: escape(design?.title ?? tree?.topic ?? '需求梳理记录'),
    REVISION: 'source-' + status.source.revision,
    UPDATED: escape(design?.updated ?? local.day),
    SUMMARY: escape(
      design?.summary ??
        (preview ? '正在生成；已完成章节可以先阅读。' : '本次访谈的回答与方案记录。')
    ),
    POSITION: escape(design?.position ?? (preview ? '文档生成中，尚未完成最终校验。' : '全文已组装，验收状态以正文为准。')),
    NEXT: escape(design?.next ?? (preview ? '可从树上的成熟果子打开已完成主题。' : '阅读方案、开发清单与验收标准。')),
    PENDINGTITLE: pendingTitle,
    PENDINGHIDDEN: pendingCount || decisions.trim() ? '' : ' hidden',
    PENDINGSUMMARY: pendingCount ? '<a href="#decisions">查看待定事项</a>' : '目前没有列出的待定事项。',
    PREVIEWNOTE: preview ? '<p class="small">章节预览。全文校验通过后可以生成任务包。</p>' : '',
    DECISIONS: decisions || '<p>目前没有列出的待定事项。</p>',
    DIRECTORY: chapters.map(({ anchor, title }) => `<a class="toc-section" href="#${anchor}">${title}</a>`).join('\n'),
    DESIGN: designHtml,
    PLAN: plan,
    ACCEPTANCE: acceptance,
    SESSION: escape(status.source.session_id),
    VERSION: escape(status.source.revision),
    GENERATED: generatedAt,
    GENERATEDTEXT: local.text,
    NUMBERS: numberIndex ? `<ul class="number-index">${numberIndex}</ul>` : '<p>目前没有编号。</p>'
  };
  let html = readFileSync(new URL('../assets/writer-shell.html', import.meta.url), 'utf8').replace(
    /\{\{([A-Z]+)\}\}/g,
    (_, key) => values[key] ?? ''
  );
  const hasModernDecisions =
    chapters.some(({ part }) => hasHtmlDecisionContract(part?.html ?? '')) ||
    Boolean(tree?.nodes?.some(n => n.rephrases));
  const attrs = ` data-source-session="${escape(status.source.session_id)}" data-source-revision="${status.source.revision}" data-source-digest="${escape(status.source.digest)}" data-source-job="${escape(status.job_id)}" data-handoff-format="2"${hasModernDecisions ? ' data-decision-contract="v2"' : ''}${preview ? ' data-generating="true"' : ''}`;
  html = html.replace('<main data-task-record', '<main' + attrs + ' data-task-record');
  if (preview) {
    // Pending references are visibly pending anchors, never pretend requirement/acceptance entries.
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(x => x[1]));
    const missing = [...new Set([...html.matchAll(/\shref="#([^"]+)"/g)].map(x => x[1]))].filter(
      id => !ids.has(id)
    );
    html = html.replace(
      '<section id="plan-view"',
      missing.map(id => `<p id="${escape(id)}" class="small">相关内容仍在生成。</p>`).join('') +
        '<section id="plan-view"'
    );
  }
  return { html, ready_chapters: [...chapterParts.keys()], views: [...views.keys()] };
}

function validateHandoff(file, tree, jobId) {
  validateDocument(file, tree, jobId);
  const html = readTaskHtml(file);
  const expectedQuestions = [...frozenQuestions(tree)].map(([id, question]) => [
    questionId(id),
    question
  ]);
  const expectedDecisions = frozenDecisions(tree);
  const hasDecisionContract = hasHtmlDecisionContract(html);
  const requiredDecisionIds = hasDecisionContract
    ? new Set(expectedDecisions.keys())
    : new Set([...expectedDecisions.keys()].filter(id => id.startsWith('premise-')));
  const report = validateTask(html, {
    handoff: true,
    expectedQuestions,
    expectedDecisions,
    userWords: userWords(tree),
    requiredDecisionIds,
    requiredSourceNodes: hasDecisionContract ? expectedSourceNodesForTree(tree) : null
  });
  if (!report.valid) throw Error(report.errors.join('；'));
  if (!report.packs?.length) throw Error('文档缺少有效开发项（work/phase），无法导出交接清单。');
  const approved = tree.core_ideas
    ? tree.core_ideas.confirmed
    : isConfirmed(tree.nodes.find(n => n.id === CORE_IDEAS_NODE));
  return {
    manifest: {
      project: tree.topic,
      upstream_source: `grow-me session ${tree.session_id} / revision ${tree.revision}`,
      ...(approved && report.core_ideas?.confirmed && { core_ideas: report.core_ideas }),
      packs: report.packs
    },
    warnings: report.warnings ?? []
  };
}

export function publishChapter({ context, tree, parts, chapter, title, explanation, url }) {
  if (!chapter || !url || !parts) throw Error('单章发布需要 --chapter、--parts 和 --url');
  return assemble({ context, tree, parts, chapter, title, explanation, url, preview: true });
}

async function assemble({ context, tree: treePath, parts: partDir, chapter, title, explanation, url, preview, existing }) {
  const started = performance.now(),
    status = JSON.parse(readFileSync(context, 'utf8')),
    tree = JSON.parse(readFileSync(treePath, 'utf8'));
  if (!status.job_id || !['requested', 'generating'].includes(status.phase))
    throw Error('需要当前冻结访谈的生成任务');
  if (existing && (preview || partDir)) throw Error('--existing 单独用于校验已有全文');
  if (url) url = localUrl(url);
  const checkCurrent = async () => {
    const response = await fetch(url + '/document/status', { redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw Error('无法核对当前生成任务');
    const current = await response.json();
    if (
      current.job_id !== status.job_id || current.phase !== 'generating' ||
      ['session_id', 'revision', 'digest', 'document_file'].some(key => current.source[key] !== status.source[key]) ||
      !isDeepStrictEqual(current.source.chapters, status.source.chapters)
    ) throw Error('生成任务已过期，未写入文件');
    return current;
  };
  const incoming = chapter ? renderChapter(status, tree, chapter, explanation, { title }) : null;
  // Serialize all preview writers, including the legacy command. Finals use a separate destination.
  const write = () => writeDocument({ started, status, tree, incoming, partDir, existing, preview, url, checkCurrent });
  if (!preview) return write();
  const lock = status.source.document_file + '.compose.lock';
  mkdirSync(dirname(lock), { recursive: true });
  try {
    writeFileSync(lock, String(process.pid), { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('请核对锁文件中的写入进程 PID。若仍在运行请等待，确认已退出且无其他写入后移走残留锁再重试：' + lock);
    throw error;
  }
  try {
    return await write();
  } finally {
    rmSync(lock, { force: true });
  }
}

// A Windows file scanner or reader can briefly hold a destination open. Never retry a POST.
async function replaceFile(temp, file, checkCurrent) {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(temp, file);
      return;
    } catch (error) {
      if (process.platform !== 'win32' || attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      await new Promise(resolve => setTimeout(resolve, 25 * 2 ** attempt));
      if (checkCurrent) await checkCurrent();
    }
  }
}

async function writeDocument({ started, status, tree, incoming, partDir, existing, preview, url, checkCurrent }) {
  const online = !!url;
  let current = online && preview ? await checkCurrent() : null;
  if (incoming) mkdirSync(partDir, { recursive: true });
  const files = existing ? [] : readdirSync(partDir).filter(name => name.endsWith('.json'));
  const parts = files.map(name => {
    try {
      return JSON.parse(readFileSync(resolve(partDir, name), 'utf8'));
    } catch (error) {
      throw partError(name, error instanceof SyntaxError ? 'JSON 格式无效' : '无法读取文件');
    }
  });
  const publishedBefore = new Set(current?.chapters.filter(c => c.status === 'ready').map(c => c.id));
  let partFile;
  if (incoming) {
    const id = incoming.chapter_id;
    const saved = parts.find(p => p?.view === 'chapter' && p.chapter_id === id);
    if (saved && !isDeepStrictEqual(saved, incoming)) throw Error('该章分片已存在且内容不同，未覆盖');
    if (!saved) {
      if (publishedBefore.has(id)) throw Error('已发布章节缺失原分片，请恢复本任务的分片');
      const index = status.source.chapters.findIndex(c => c.id === id);
      const name = `chapter-${index + 1}.json`;
      if (files.some(f => f.toLowerCase() === name)) throw Error('分片名称已占用：' + name);
      partFile = resolve(partDir, name);
      files.push(name);
      parts.push(incoming);
    }
    const included = new Set(parts.filter(p => p?.view === 'chapter').map(p => p.chapter_id));
    for (const prior of publishedBefore) {
      if (!included.has(prior)) throw Error('请沿用含全部已发布章节的分片目录');
    }
    for (const other of included) {
      if (other !== id && !publishedBefore.has(other)) throw Error('请先完成上一章的发布：' + other);
    }
  }
  const result = existing
    ? { views: [], ready_chapters: [] }
    : composeDocument(status, parts, { preview, tree, files });
  const file = status.source.document_file + (preview ? '.preview.html' : ''),
    temp = file + '.' + process.pid + '.tmp',
    manifestFile = resolve(dirname(file), 'task.manifest.json'),
    manifestTemp = manifestFile + '.' + process.pid + '.tmp';
  if (!preview && basename(file).toLowerCase() === 'task.manifest.json')
    throw Error('方案路径不能与交接清单同名');
  mkdirSync(dirname(file), { recursive: true });
  let acceptanceWarnings = [];
  try {
    if (!existing) writeFileSync(temp, result.html, 'utf8');
    if (preview) {
      if (result.ready_chapters.length) validateDocument(temp, tree, status.job_id, {
        partial: true, chapterId: result.ready_chapters[0], alsoReady: result.ready_chapters.slice(1)
      });
    } else {
      const handoff = validateHandoff(existing ? file : temp, tree, status.job_id);
      const { manifest } = handoff;
      if (!existing) writeFileSync(temp, bindReader(result.html, manifest), 'utf8');
      if (online) current = await checkCurrent();
      if (current?.reviewer_preference) manifest.reviewer_preference = current.reviewer_preference;
      acceptanceWarnings = handoff.warnings;
      writeFileSync(manifestTemp, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
      if (online) current = await checkCurrent();
    }
    if (incoming) {
      current = await checkCurrent();
      if (partFile) {
        const staged = partFile + '.' + process.pid + '.tmp';
        try {
          writeFileSync(staged, JSON.stringify(incoming, null, 2) + '\n', 'utf8');
          if (existsSync(partFile)) throw Error('分片名称已占用：' + basename(partFile));
          renameSync(staged, partFile);
        } finally {
          rmSync(staged, { force: true });
        }
      }
    }
    if (incoming && publishedBefore.has(incoming.chapter_id) && existsSync(file)) {
      validateDocument(file, tree, status.job_id, { partial: true, chapterId: incoming.chapter_id });
    } else if (!existing) {
      await replaceFile(temp, file, online && checkCurrent);
    }
    if (!preview) await replaceFile(manifestTemp, manifestFile, online && checkCurrent);
  } catch (error) {
    throw Error('组装校验失败：' + error.message);
  } finally {
    if (!existing) rmSync(temp, { force: true });
    if (!preview) rmSync(manifestTemp, { force: true });
  }
  const newlyPublished = [],
    warnings = [...acceptanceWarnings];
  try {
    if (online)
      for (const id of incoming ? [incoming.chapter_id] : preview ? result.ready_chapters : []) {
        if (incoming && publishedBefore.has(id)) continue;
        const response = await fetch(url + '/document/control', {
          method: 'POST',
          redirect: 'error', signal: AbortSignal.timeout(15000),
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'chapter',
            expected_session_id: status.source.session_id,
            expected_revision: status.source.revision,
            job_id: status.job_id,
            chapter_id: id,
            ...(incoming && { refresh_readable: true })
          })
        });
        if (!response.ok) throw Error('章节发布失败：' + response.status);
        current = await response.json();
        if (current.job_id !== status.job_id || !current.chapters.some(c => c.id === id && c.status === 'ready'))
          throw Error('章节发布结果未确认，请先核对当前任务');
        if (!publishedBefore.has(id)) newlyPublished.push(id);
      }
  } finally {
    if (newlyPublished.length >= 2) {
      const warning = `警告：本次 --preview 一次新发布了 ${newlyPublished.length} 章（${newlyPublished.join('、')}）。必须每写完一章立即发布，再写下一章；不得攒多章一起发布。`;
      warnings.push(warning);
      console.error(warning);
    }
  }
  return {
    file,
    preview,
    ...(!preview && { manifest_file: manifestFile }),
    views: result.views,
    ready_chapters: result.ready_chapters,
    newly_published_chapters: newlyPublished,
    chapter_timings:
      current?.chapters.map(({ id, first_published_at }) => ({ id, first_published_at })) ?? [],
    chapter_timing_file: current?.chapter_timing_file ?? null,
    warnings,
    parts: parts.length,
    assembly_ms: Math.round(performance.now() - started)
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || !args.length) {
    console.log('node compose-document.mjs --context status.json --tree tree.json (--parts <dir> [--preview] | --existing) [--url http://127.0.0.1:PORT]\nPublish one chapter using --parts <dir> --chapter <root-id> [--title <name>] --explanation <UTF-8-file|-> --url <local-url>. Use - for stdin. Final validation exports task.manifest.json. --existing validates and exports the maintained HTML in place. After final checks, post action ready.');
    return;
  }
  const value = key => {
    if (!args.includes(key)) return undefined;
    const v = args[args.indexOf(key) + 1];
    if (!v || v.startsWith('--') || args.indexOf(key) !== args.lastIndexOf(key)) throw Error('请指定唯一的 ' + key);
    return v;
  };
  const options = { context: value('--context'), tree: value('--tree'), parts: value('--parts'), url: value('--url') };
  const chapter = value('--chapter'), title = value('--title'), source = value('--explanation');
  const existing = args.includes('--existing'), preview = args.includes('--preview');
  if (!options.context || !options.tree || (!existing && !options.parts)) throw Error('需要 --context、--tree 及 --parts 或 --existing');
  if (chapter || title || source) {
    if (!chapter || !source || !options.url || existing) throw Error('单章发布需要 --chapter、--explanation、--parts 和 --url，不能使用 --existing');
    let bytes;
    if (source === '-') {
      if (process.stdin.isTTY) throw Error('请从标准输入传递一章正文');
      const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      bytes = Buffer.concat(chunks);
    } else bytes = readFileSync(source);
    const explanation = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    console.log(JSON.stringify(await publishChapter({ ...options, chapter, title, explanation })));
  } else console.log(JSON.stringify(await assemble({ ...options, preview, existing })));
}
if (isMain(import.meta.url))
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
