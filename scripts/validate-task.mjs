// Ported from validate_task.py at grow-me 58dd271, originally from ai-dev-workflow.
// The two projects maintain their implementations independently.
import { readFileSync } from 'node:fs';
import { decisionText } from '../assets/answers.mjs';
import { isMain } from './entry.mjs';
import {
  TEXT_BLOCKS,
  VOID_TAGS,
  normalizeTaskSpace,
  parseTaskHtml,
  readTaskHtml,
  splitTaskSpace,
  taskCliArgs,
  taskStatusAttribute,
  writeTaskLine
} from './read-task.mjs';

const workKinds = new Set(['phase', 'work']);
const headings = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'summary']);
const invisible = new Set(['script', 'style', 'template']);
const blocks = new Set([...TEXT_BLOCKS, 'h5', 'h6', 'br', 'hr', 'td', 'th']);
const statuses = new Set(['passed', 'failed', 'unverified', 'blocked', 'stale']);
const relations = [
  ['requirements', new Set(['requirement'])],
  ['criteria', new Set(['criterion'])],
  ['constraints', new Set(['constraint'])],
  ['depends', workKinds],
  ['needs', workKinds],
  ['setup', new Set(['setup'])],
  ['replaces', new Set(['decision'])],
  ['questions', new Set(['question'])],
  ['decisions', new Set(['decision'])],
  ['superseded-by', new Set(['decision'])],
  ['sources', new Set(['decision'])]
];
const decisionFields = new Set(['question', 'choice', 'answer', 'followup']);
// One line of the core ideas' change record: what it said, what it says now, and why.
const ideaChangeFields = new Set(['from', 'to', 'why']);
export const CORE_IDEAS_MIN = 1;
export const CORE_IDEAS_MAX = 5;
// What a criterion hands over as proof, written in its 「应该看到」 cell.
export const evidenceTypes = ['output', 'screenshot', 'log', 'file'];
// Words that describe a feeling instead of something a checker can see. Text in quotes, such as a button name, is skipped.
export const vagueWords = ['顺利', '流畅', '顺畅', '清楚', '准确', '完整', '正常', '合理', '友好', '及时'];
const quoted = /「[^」]*」|“[^”]*”|"[^"]*"|『[^』]*』|‘[^’]*’/g;

const text = (entry, field) => normalizeTaskSpace(entry._text[field].join(''));
const refs = (entry, key) => splitTaskSpace(entry['data-' + key] || '');
const kind = entry => entry['data-kind'];
const entryId = entry => entry.id ?? null;

function unquote(value) {
  return value.replace(/(?:%[a-f0-9]{2})+/gi, encoded =>
    Buffer.from(encoded.replaceAll('%', ''), 'hex').toString('utf8')
  );
}

function readRecord(html) {
  const entries = [];
  const ids = new Map();
  const anchors = [];
  const revisions = [];
  const sourceNodes = new Map();
  let decisionContract = false;
  const stack = [];
  function addText({ owner, field, visible, effectText }, value) {
    if (!visible || !owner) return;
    if (field === 'effects') effectText?.push(value);
    else if (field === 'origin') return;
    else if (field === 'choice') owner._text.choice.at(-1).push(value);
    else if (field === 'name') {
      owner._text.title.push(value);
      owner._text.body.push(value);
    } else owner._text[field].push(value);
  }

  parseTaskHtml(html, {
    start(tag, attrs) {
      let { owner, field, visible, effectText, chapterAnchor, evidence } = stack.at(-1) ?? {
        field: 'body',
        visible: true,
        chapterAnchor: null
      };
      visible &&= !invisible.has(tag);
      if (tag === 'article' && attrs.id?.startsWith('topic-')) chapterAnchor = attrs.id;
      if (attrs.id) ids.set(attrs.id, (ids.get(attrs.id) ?? 0) + 1);
      if (Object.hasOwn(attrs, 'data-task-record')) revisions.push(attrs['data-revision'] || '');
      if (
        visible &&
        (attrs['data-decision-contract'] === 'v2' ||
          attrs['data-interview-transcript'] === 'v2' ||
          attrs['data-kind'] === 'decision')
      ) {
        decisionContract = true;
      }
      if (visible && tag === 'section' && attrs['data-source-node']) {
        sourceNodes.set(attrs['data-source-node'], chapterAnchor);
      }
      if (visible && field !== 'effects' && Object.hasOwn(attrs, 'data-kind')) {
        attrs._text = {
          body: [], title: [], goal: [], check: [], status: [], effects: [], question: [], choice: [], answer: [], followup: [],
          from: [], to: [], why: []
        };
        attrs._chapterAnchor = chapterAnchor;
        attrs._evidence = [];
        entries.push(attrs);
        owner = attrs;
        field = 'body';
        effectText = undefined;
      }
      // Cells of an acceptance row: 验什么, 怎么做, 应该看到, 结论. A table nested in a cell is not counted.
      const row = stack.findLast(frame => frame.tag === 'tr');
      if (row?.rowOf === owner && owner && kind(owner) === 'criterion' && (tag === 'th' || tag === 'td') && visible) {
        owner._cells = (owner._cells ?? 0) + 1;
      }
      if (owner) {
        if (field === 'effects' || (workKinds.has(kind(owner)) && attrs['data-field'] === 'effects')) {
          field = 'effects';
          visible &&= !Object.hasOwn(attrs, 'hidden');
          if (tag === 'li' && visible) {
            effectText = [];
            owner._text.effects.push(effectText);
          }
        } else if (attrs['data-field'] === 'evidence' && kind(owner) === 'criterion') {
          if (visible) {
            evidence = { type: attrs['data-evidence'] ?? '', cell: owner._cells ?? null, text: [] };
            owner._evidence.push(evidence);
          }
        } else if (attrs['data-field'] === 'status') {
          field = 'status';
          if (visible) owner._statusAttribute ??= taskStatusAttribute(attrs);
        } else if (kind(owner) === 'question' && attrs['data-field'] === 'origin') {
          field = 'origin';
        } else if (kind(owner) === 'decision' && field === 'body' && decisionFields.has(attrs['data-field'])) {
          field = attrs['data-field'];
          if (field === 'choice') owner._text.choice.push([]);
        } else if (kind(owner) === 'idea-change' && field === 'body' && ideaChangeFields.has(attrs['data-field'])) {
          field = attrs['data-field'];
        } else if (workKinds.has(kind(owner))) {
          if (attrs['data-field'] === 'goal') field = 'goal';
          else if (attrs['data-field'] === 'check') field = 'check';
          else if (field === 'body' && headings.has(tag) && !text(owner, 'title')) field = 'title';
        } else if (field === 'body' && !text(owner, 'title') && (headings.has(tag) || tag === 'th')) {
          field = 'name';
        }
      }
      if (tag === 'a' && attrs.href?.startsWith('#')) {
        const target = unquote(attrs.href.slice(1));
        anchors.push(target);
        if (visible && owner && row?.rowOf === owner && owner._cells === 2 && owner['data-final'] === 'true')
          (owner._stepLinks ??= new Set()).add(target);
      }
      const frame = { tag, owner, field, visible, effectText, chapterAnchor, evidence };
      if (tag === 'tr' && owner === attrs) frame.rowOf = attrs;
      // The verbatim answer keeps its exact text, so it gets no block spacing.
      if (blocks.has(tag) && field !== 'answer') addText(frame, ' ');
      if (!VOID_TAGS.has(tag)) stack.push(frame);
    },
    end(tag) {
      const index = stack.findLastIndex(frame => frame.tag === tag);
      if (index < 0) return;
      if (blocks.has(tag) && stack[index].field !== 'answer') addText(stack[index], ' ');
      stack.length = index;
    },
    data(value) {
      if (!stack.length) return;
      addText(stack.at(-1), value);
      if (stack.at(-1).visible) stack.at(-1).evidence?.text.push(value);
    }
  });
  return { entries, ids, anchors, revisions, sourceNodes, decisionContract };
}

export function hasHtmlDecisionContract(html) {
  return readRecord(html).decisionContract;
}

export function taskDefinitions(html) {
  return readRecord(html).entries.map(entry => ({
    id: entry.id,
    kind: kind(entry),
    name: text(entry, 'title') || text(entry, 'body') || text(entry, 'goal')
  }));
}

function readDecision(entry) {
  const choices = entry._text.choice.map(parts => normalizeTaskSpace(parts.join('')));
  const answer = entry._text.answer.join('');
  const followup = text(entry, 'followup');
  return {
    question: text(entry, 'question'),
    decision: decisionText(choices, answer, followup),
    choices,
    answer,
    followup,
    supersededBy: refs(entry, 'superseded-by'),
    chapterAnchor: entry._chapterAnchor ?? null
  };
}

const publicDecision = decision => ({ question: decision.question, decision: decision.decision, at: null });

function decisionMatches(expected, actual) {
  if (!expected) return false;
  if (expected.question !== actual.question || expected.decision !== actual.decision) return false;
  if (Object.hasOwn(expected, 'choices') && JSON.stringify(expected.choices) !== JSON.stringify(actual.choices))
    return false;
  if (Object.hasOwn(expected, 'answer') && expected.answer !== actual.answer) return false;
  if (Object.hasOwn(expected, 'followup') && expected.followup !== actual.followup) return false;
  if (
    Object.hasOwn(expected, 'supersededBy') &&
    JSON.stringify(expected.supersededBy) !== JSON.stringify(actual.supersededBy)
  )
    return false;
  if (Object.hasOwn(expected, 'chapterAnchor') && expected.chapterAnchor !== actual.chapterAnchor)
    return false;
  return true;
}

// Final checks belong to the package that can actually run them. Preserve
// explicit assignments. Never make an upstream package prove a later result.
function handoffScopes(work, index, errors) {
  const globals = [];
  const owners = new Map();
  const assigned = new Set();
  const scopes = new Map();
  const predecessors = new Map();
  for (const item of work) {
    const prior = new Set(refs(item, 'depends'));
    for (const id of prior) for (const dep of refs(index.get(id), 'depends')) prior.add(dep);
    if (prior.has(item.id)) errors.push(item.id + ' 工作包依赖成环，请核对 data-depends。');
    predecessors.set(item.id, prior);
    const criteria = new Set(refs(item, 'criteria'));
    const requirements = new Set(refs(item, 'requirements'));
    for (const id of criteria) {
      assigned.add(id);
      for (const ref of refs(index.get(id), 'requirements')) requirements.add(ref);
    }
    for (const ref of requirements) {
      if (!owners.has(ref)) owners.set(ref, new Set());
      owners.get(ref).add(item.id);
    }
    scopes.set(item.id, { criteria, requirements });
  }
  for (const entry of index.values()) {
    if (kind(entry) === 'constraint' && entry['data-global'] === 'true') globals.push(entry.id);
    if (kind(entry) !== 'criterion' || entry['data-final'] !== 'true' || assigned.has(entry.id)) continue;
    const required = refs(entry, 'requirements');
    const candidates = new Set([...refs(entry, 'needs'), ...required.flatMap(ref => [...(owners.get(ref) ?? [])])]);
    const downstream = [...candidates].filter(id =>
      [...candidates].every(other => other === id || predecessors.get(id).has(other)));
    if (downstream.length !== 1) {
      errors.push(entry.id + ' 最终验收无法确定执行包，请在负责联验的工作包 data-criteria 中明确引用。');
      continue;
    }
    const scope = scopes.get(downstream[0]);
    scope.criteria.add(entry.id);
    for (const ref of required) scope.requirements.add(ref);
  }
  for (const item of work) {
    const scope = scopes.get(item.id);
    for (const id of scope.criteria) {
      const criterion = index.get(id);
      const needs = new Set(refs(criterion, 'needs'));
      if (criterion['data-final'] === 'true')
        for (const ref of refs(criterion, 'requirements'))
          for (const owner of owners.get(ref) ?? []) needs.add(owner);
      for (const dep of needs)
        if (dep !== item.id && !predecessors.get(item.id).has(dep))
          errors.push(item.id + ' 无法验 ' + id + '，需要 ' + dep + '。把验收移到联验包或补齐真实依赖。');
    }
    const constraints = new Set(refs(item, 'constraints'));
    for (const id of [...scope.criteria, ...scope.requirements]) {
      for (const ref of refs(index.get(id), 'constraints')) constraints.add(ref);
    }
    for (const id of globals) constraints.add(id);
    scope.constraints = constraints;
    scope.behaviors = [...constraints].map(id => {
      const body = text(index.get(id), 'body');
      if (!body) errors.push(id + ': missing readable constraint');
      return id + ' · ' + body;
    });
  }
  return scopes;
}

function manifestPacks(work, questions, decisions, index, errors, warnings) {
  const scopes = handoffScopes(work, index, errors);
  // Preserve the frozen interview. Only explicit, sourced revisions retire answers.
  const retired = new Set([...index.values()].flatMap(entry => refs(entry, 'replaces')));
  for (const entry of index.values()) {
    const old = refs(entry, 'replaces');
    if (old.length && (!['requirement', 'constraint'].includes(kind(entry)) ||
        !refs(entry, 'sources').length || !text(entry, 'body')))
      errors.push(entry.id + ' 替换旧决定须在需求或约束上写清现行规则，用 data-sources 引用新决定。');
    if (old.length && ![...scopes.values()].some(s => s.requirements.has(entry.id) || s.constraints.has(entry.id)))
      errors.push(entry.id + ' 现行规则未关联开发任务，无法替换旧决定。');
    if (kind(entry) === 'idea') continue; // Frozen provenance, not a package instruction.
    for (const id of [...refs(entry, 'sources'), ...refs(entry, 'decisions')])
      if (retired.has(id)) errors.push(entry.id + ' 仍引用历史决定 ' + id + '，请改用现行决定。');
  }
  const assigned = new Set();
  const decided = new Set();
  const includeDecision = (seenInPack, decisionIds, ref) => {
    if (seenInPack.has(ref) || !decisions.has(ref) || retired.has(ref)) return;
    seenInPack.add(ref);
    decisionIds.push(ref);
    decided.add(ref);
    for (const nextRef of refs(index.get(ref), 'superseded-by'))
      includeDecision(seenInPack, decisionIds, nextRef);
  };
  const packRecords = work.map(item => {
    const { criteria, requirements, constraints, behaviors } = scopes.get(item.id);
    const body = text(item, 'body');
    const title = text(item, 'title') || body || text(item, 'goal');
    const objective = text(item, 'goal') || body || title;
    const check = text(item, 'check');
    const goal = check && objective ? objective + '\n实施前核实：' + check : objective;
    if (!goal) errors.push(`${item.id}: missing readable work title or goal`);
    const questionIds = [...new Set(refs(item, 'questions'))];
    for (const id of questionIds) assigned.add(id);
    const decisionIds = [];
    const seenInPack = new Set();
    for (const ref of refs(item, 'decisions')) includeDecision(seenInPack, decisionIds, ref);
    for (const id of [...requirements, ...constraints, ...criteria]) {
      const entry = index.get(id);
      for (const ref of refs(entry, 'sources')) includeDecision(seenInPack, decisionIds, ref);
      if (kind(entry) === 'requirement' && refs(entry, 'replaces').length)
        behaviors.push(id + ' · 现行规则 ' + text(entry, 'body'));
    }
    return {
      decisionIds,
      pack: {
        id: item.id,
        title,
        goal,
        depends_on: refs(item, 'depends'),
        ...(behaviors.length && { preserve_behaviors: behaviors }),
        acceptance_criteria: [...criteria].map(ref => {
          const entry = index.get(ref);
          const setup = refs(entry, 'setup').map(id => text(index.get(id), 'body'));
          return ref + ' · ' + (setup.length ? '准备：' + setup.join(' ') + ' ' : '') + text(entry, 'body');
        }),
        acceptance_details: [...criteria].map(ref => ({
          id: ref,
          ...(index.get(ref)['data-final'] === 'true' && { final: true }),
          evidence: index.get(ref)._evidence.map(({ type }) => type),
          checker: index.get(ref)['data-checker'] === 'human' ? 'human' : 'ai'
        })),
        open_questions: questionIds.map(ref => questions.get(ref)),
        open_question_ids: questionIds,
        decisions: [],
        external_effects: item._text.effects
          .map(parts => normalizeTaskSpace(parts.join('')))
          .filter(effect => effect && effect !== '无'),
        scope_files: [],
        tags: []
      }
    };
  });
  const unassigned = [...questions.keys()].filter(id => !assigned.has(id));
  const firstRootRecord = packRecords.find(record => !record.pack.depends_on.length);
  if (unassigned.length) {
    if (firstRootRecord) {
      firstRootRecord.pack.open_question_ids.push(...unassigned);
      firstRootRecord.pack.open_questions.push(...unassigned.map(id => questions.get(id)));
    }
    else errors.push('Unassigned questions need a work item without dependencies');
  }
  for (const id of decisions.keys())
    if (!decided.has(id) && !retired.has(id))
      warnings.push(id + ' 未关联任务，仅保留在访谈。影响业务时请补 data-sources 或 data-decisions。');
  const packs = packRecords.map(({ pack, decisionIds }) => {
    pack.decisions = decisionIds.map(ref => publicDecision(decisions.get(ref)));
    // Plans without confirmed answers keep the shared ai-dev-workflow pack shape.
    if (!pack.decisions.length) delete pack.decisions;
    if (!pack.open_question_ids.length) delete pack.open_question_ids;
    return pack;
  });
  return packs;
}

export function validateTask(
  html,
  {
    handoff = false,
    expectedQuestions = [],
    expectedDecisions = null,
    requiredDecisionIds = null,
    requiredSourceNodes = null,
    decisionsOnly = false,
    userWords = []
  } = {}
) {
  const { entries, ids, anchors, revisions, sourceNodes } = readRecord(html);
  const errors = [];
  const warnings = [];
  // Longest first, so a label inside a longer answer is not cut in half.
  const userPhrases = [...new Set(userWords.map(normalizeTaskSpace).filter(phrase => phrase.length > 1))]
    .sort((a, b) => b.length - a.length);
  if (!decisionsOnly) {
    for (const [name, count] of ids) {
      if (count !== 1) errors.push('Duplicate ID: ' + name);
    }
    if (revisions.length !== 1 || !normalizeTaskSpace(revisions[0]) || revisions[0].includes('{{'))
      errors.push('Expected one filled task record revision');
  }

  const index = new Map(entries.map(entry => [entryId(entry), entry]));
  const questions = new Map();
  const decisions = new Map();
  for (const entry of entries) {
    const name = entry.id || '(missing id)';
    if (!decisionsOnly) {
      if (!entry.id) errors.push('Definition missing ID: ' + kind(entry));
      for (const attribute of ['data-questions', 'data-decisions']) {
        if (Object.hasOwn(entry, attribute) && !workKinds.has(kind(entry)))
          errors.push(`${name}: ${attribute} requires a work item or phase`);
      }
      if (Object.hasOwn(entry, 'data-superseded-by') && kind(entry) !== 'decision')
        errors.push(`${name}: data-superseded-by requires a decision`);
      for (const [relation, kinds] of relations) {
        for (const ref of refs(entry, relation)) {
          if (!index.has(ref)) errors.push(`${name}: missing reference ${ref}`);
          else if (!kinds.has(kind(index.get(ref))))
            errors.push(`${name}: wrong reference type ${ref}`);
        }
      }
      if (kind(entry) === 'setup' && !text(entry, 'body')) errors.push(name + ' 缺少验收准备说明');
      if (kind(entry) === 'criterion') {
        if (!refs(entry, 'requirements').length) errors.push(`${name}: missing requirement source`);
        if (!statuses.has(entry._statusAttribute ?? text(entry, 'status')))
          errors.push(`${name}: missing/invalid criterion status`);
        if (handoff && !text(entry, 'body')) errors.push(`${name}: missing readable criterion text`);
        // A plan only read keeps its old rows; a plan handed over must say what proves each criterion.
        if (handoff && !entry._evidence.length)
          errors.push(`${name} 没写拿什么当证据：在「应该看到」那一格加 <span data-field="evidence" data-evidence="output">证据：……</span>，类型用 ${evidenceTypes.join('、')} 之一`);
        for (const { type, cell, text: words } of entry._evidence) {
          if (!handoff) continue;
          if (!evidenceTypes.includes(type))
            errors.push(`${name} 的证据类型「${type}」不认识：只能用 ${evidenceTypes.join('、')}`);
          if (!normalizeTaskSpace(words.join('')))
            errors.push(`${name} 的证据标记是空的：写上拿什么当证据，比如「证据：命令输出」`);
          if (cell !== null && cell !== 3) errors.push(`${name} 的证据标记要放在「应该看到」那一格`);
        }
        // A row-level mapping cannot tell the writer when a constraint starts or stops applying.
        if (handoff && entry['data-final'] === 'true' && entry._cells === 4) {
          const checks = [...new Set(refs(entry, 'constraints'))].filter(id => index.get(id)?.['data-verify'] === 'true');
          if (checks.length > 1 && !checks.some(id => entry._stepLinks?.has(id)))
            warnings.push(`${name} 联验只在整行关联了 ${checks.join('、')}。请在操作步骤标出关键约束生效的位置，逐步核对禁止动作和解除条件。`);
        }
        // Quoted text and the user's own choices and words are not the writer's vague wording.
        let plain = text(entry, 'body').replace(quoted, ' ');
        if (handoff && /(?:紧接|接着|沿用|同|延续|继续)(?:上一步|上一条|上条|上例|前一项)|同上|如上所述/.test(plain))
          warnings.push(name + ' 依赖上文，补全起点或用 data-setup 引用公共准备。');
        for (const phrase of userPhrases) plain = plain.replaceAll(phrase, ' ');
        for (const word of vagueWords.filter(word => plain.includes(word)))
          warnings.push(`${name} 用了「${word}」：换成看得见的结果，比如具体的文字、数字或状态`);
      }
      if (kind(entry) === 'question') {
        const question = text(entry, 'body');
        if (!question) errors.push(`${name}: missing readable question text`);
        questions.set(name, question);
      }
    }
    if (kind(entry) === 'decision') {
      const decision = readDecision(entry);
      if (!decision.question || !decision.decision)
        errors.push(`${name}: missing question or answer text`);
      const expected = expectedDecisions?.get(name);
      if (expectedDecisions && !decisionMatches(expected, decision))
        errors.push(`${name}: decision does not match a confirmed frozen answer`);
      decisions.set(name, decision);
    }
  }
  const required = requiredDecisionIds ?? (expectedDecisions ? new Set(expectedDecisions.keys()) : null);
  if (required) {
    for (const id of required) {
      if (!decisions.has(id)) errors.push(`${id}: missing confirmed frozen answer`);
    }
  }
  if (requiredSourceNodes) {
    for (const [nodeId, expectedAnchor] of requiredSourceNodes) {
      if (!sourceNodes.has(nodeId) || sourceNodes.get(nodeId) !== expectedAnchor)
        errors.push(`${nodeId}: missing frozen interview answer`);
    }
  }
  if (decisionsOnly) {
    return { valid: !errors.length, errors: [...new Set(errors)] };
  }
  for (const anchor of anchors) {
    if (anchor && !ids.has(anchor)) errors.push('Missing anchor: ' + anchor);
  }

  const requirements = entries.filter(
    entry => kind(entry) === 'requirement' && entry['data-important'] !== 'false'
  );
  const criteria = entries.filter(entry => kind(entry) === 'criterion');
  const work = entries.filter(entry => workKinds.has(kind(entry)));
  const mapped = new Set(work.flatMap(item => refs(item, 'criteria')));
  const planned = new Set(work.flatMap(item => refs(item, 'requirements')));
  const covered = new Set();
  for (const criterion of criteria) {
    for (const ref of refs(criterion, 'requirements')) {
      covered.add(ref);
      if (mapped.has(entryId(criterion))) planned.add(ref);
    }
  }
  for (const requirement of requirements) {
    const name = entryId(requirement);
    if (!covered.has(name)) errors.push(`${name ?? 'None'}: missing acceptance coverage`);
    if (work.length && !planned.has(name)) {
      errors.push(`${name ?? 'None'}: missing plan coverage`);
    }
  }
  for (const criterion of criteria) {
    const name = entryId(criterion);
    if (
      work.length &&
      criterion['data-final'] !== 'true' &&
      !mapped.has(name)
    ) {
      errors.push(`${name ?? 'None'}: missing work-item mapping`);
    }
  }
  for (const [id, question] of expectedQuestions) {
    if (questions.get(id) !== normalizeTaskSpace(question))
      errors.push(`${id}: missing or changed frozen question`);
  }
  const coreIdeas = readCoreIdeas(entries, errors);
  const checked = new Set(criteria.flatMap(c => refs(c, 'constraints')));
  for (const rule of entries.filter(e => kind(e) === 'constraint' && !checked.has(e.id))) {
    if (rule['data-verify'] === 'true') errors.push(rule.id + ' 关键约束缺少验收，请在对应验收上补 data-constraints。');
    else if (handoff && (expectedDecisions || rule['data-global'] === 'true') && rule['data-verify'] !== 'false')
      warnings.push(rule.id + ' 未直接关联验收，核对是否有必须保留的行为。');
  }
  if (handoff && !coreIdeas && !expectedDecisions)
    warnings.push('没有核心想法：设计方案开头可以写 3–5 条（见写作指引），loop 会把它们带进每个包的任务书');
  const packs =
    handoff && !errors.length ? manifestPacks(work, questions, decisions, index, errors, warnings) : null;
  return {
    valid: !errors.length,
    errors: [...new Set(errors)],
    requirements: requirements.length,
    criteria: criteria.length,
    work_entries: work.length,
    revision: revisions.length === 1 ? revisions[0] : null,
    limits: 'Structural links only; not business completeness or executed acceptance.',
    ...(warnings.length && { warnings }),
    ...(handoff && !errors.length && { packs }),
    ...(handoff && !errors.length && coreIdeas && { core_ideas: coreIdeas })
  };
}

// AI proposes at most five. People can remove any of them or add their own words.
function readCoreIdeas(entries, errors) {
  const ideas = entries.filter(entry => kind(entry) === 'idea');
  const changes = entries.filter(entry => kind(entry) === 'idea-change');
  const cards = entries.filter(entry => kind(entry) === 'ideas');
  if (!ideas.length && !changes.length && !cards.length) return null;
  if (cards.length > 1) errors.push('核心想法只能有一张卡片（data-kind="ideas"）');
  if (!ideas.length || ideas.filter(i => i['data-origin'] !== 'user').length > CORE_IDEAS_MAX)
    errors.push(`核心想法要 ${CORE_IDEAS_MIN}–${CORE_IDEAS_MAX} 条，现在是 ${ideas.length} 条`);
  for (const idea of ideas) {
    const name = entryId(idea) || '(missing id)';
    if (!text(idea, 'body')) errors.push(`${name}: 核心想法是空的`);
    if (!refs(idea, 'sources').length && idea['data-origin'] !== 'user')
      errors.push(`${name} 没写出自哪几题：加 data-sources，写上页面里已定回答的编号`);
  }
  for (const change of changes) {
    const name = entryId(change) || '(missing id)';
    if (!text(change, 'from') || !text(change, 'to') || !text(change, 'why'))
      errors.push(`${name}: 核心想法的改动要写清原来、现在和为什么改`);
  }
  return {
    confirmed: cards[0]?.['data-confirmed'] === 'true',
    items: ideas.map(idea => ({ id: entryId(idea), text: text(idea, 'body'), sources: refs(idea, 'sources') })),
    changes: changes.map(change => ({
      id: entryId(change),
      from: text(change, 'from'),
      to: text(change, 'to'),
      why: text(change, 'why'),
      at: change['data-at'] || null
    }))
  };
}

function main() {
  const options = taskCliArgs(process.argv.slice(2), {
    program: 'validate-task.mjs',
    usage: '[-h] [--handoff] page',
    option: '--handoff',
    help: `Check the shared semantic task format; this does not judge business
completeness.

positional arguments:
  page

options:
  -h, --help  show this help message and exit
  --handoff   Include validated packs; read frozen question ID/text pairs from
              stdin`
  });
  if (!options) return;
  const handoff = Boolean(options.value);
  let html;
  let expectedQuestions;
  try {
    expectedQuestions = handoff ? JSON.parse(readFileSync(0, 'utf8')) : [];
  } catch (error) {
    writeTaskLine(process.stderr, error.message);
    process.exitCode = 1;
    return;
  }
  try {
    html = readTaskHtml(options.page);
  } catch (error) {
    writeTaskLine(process.stderr, error.message);
    process.exitCode = 2;
    return;
  }
  const report = validateTask(html, { handoff, expectedQuestions });
  // The standalone command can be piped to the delivery tool without the composer.
  if (report.core_ideas?.confirmed === false) delete report.core_ideas;
  writeTaskLine(process.stdout, JSON.stringify(report, null, 2));
  process.exitCode = report.valid ? 0 : 1;
}

if (isMain(import.meta.url)) main();
