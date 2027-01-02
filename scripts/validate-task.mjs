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
const cleanParts = parts => normalizeTaskSpace(parts.join(''));
const cleanPre = parts => {
  const raw = parts.join('').replace(/^(?:\r?\n)+|(?:\r?\n)+$/g, '');
  return raw.trim() ? raw.split(/\r?\n/).map(line => line.trimEnd()).join('\n') : '';
};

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
  let handoffFormat = 1;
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
  function pushStepText(step, value) {
    const last = step.segments.at(-1);
    if (last?.type === 'text') last.parts.push(value);
    else step.segments.push({ type: 'text', parts: [value] });
  }
  function pushStepChunk(step, chunk) {
    if (!chunk) return;
    const last = step.segments.at(-1);
    if (last?.type === 'text') {
      if (last.parts.length) last.parts.push(' ');
      last.parts.push(chunk);
    } else {
      step.segments.push({ type: 'text', parts: [chunk] });
    }
  }
  function pushGoalBufText(buf, value) {
    if (buf.pre || buf.kind === 'pre') {
      buf.parts.push(value);
      return;
    }
    const last = buf.segments.at(-1);
    if (last?.type === 'text') last.parts.push(value);
    else buf.segments.push({ type: 'text', parts: [value] });
  }
  function addStructuredText(frame, value) {
    if (!frame.visible || !frame.owner) return;
    if (frame.checkBuf && frame.field === 'check') frame.checkBuf.push(value);
    if (frame.goalScope && frame.field === 'goal') {
      if (frame.goalInSummary) frame.goalDetails.summary.push(value);
      else if (frame.goalBuf) pushGoalBufText(frame.goalBuf, value);
      else if (frame.goalDetails) {
        const last = frame.goalDetails.items.at(-1);
        if (last?.loose) last.parts.push(value);
        else frame.goalDetails.items.push({ pre: false, loose: true, parts: [value] });
      } else {
        const last = frame.owner._goalBlocks.at(-1);
        if (last?.kind === 'loose') last.parts.push(value);
        else frame.owner._goalBlocks.push({ kind: 'loose', parts: [value] });
      }
    }
    if (frame.acCell && frame.field !== 'status') {
      if (frame.acCell === 1) frame.owner._ac.title.push(value);
      else if (frame.acCell === 2) {
        if (frame.acPre) frame.acPre.push(value);
        else if (frame.acInSummary) frame.acDetails.summary.push(value);
        else if (frame.acBuf) pushStepText(frame.acBuf, value);
        else if (frame.acDetails) {
          const last = frame.acDetails.entries.at(-1);
          if (last?.kind === 'step' && last.loose) pushStepText(last, value);
          else frame.acDetails.entries.push({ kind: 'step', ordered: false, loose: true, segments: [{ type: 'text', parts: [value] }] });
        } else {
          const last = frame.owner._ac.steps.at(-1);
          if (last?.kind === 'step' && last.loose) pushStepText(last, value);
          else frame.owner._ac.steps.push({ kind: 'step', ordered: false, loose: true, segments: [{ type: 'text', parts: [value] }] });
        }
      } else if (frame.acCell === 3 && !frame.evidence) {
        if (frame.acBuf) frame.acBuf.parts.push(value);
        else {
          const last = frame.owner._ac.expected.at(-1);
          if (last?.loose) last.parts.push(value);
          else frame.owner._ac.expected.push({ loose: true, parts: [value] });
        }
      }
    }
  }
  function addStructuredSpace(frame) {
    if (!frame.visible || !frame.owner) return;
    if (frame.checkBuf && frame.field === 'check') frame.checkBuf.push(' ');
    if (frame.goalScope && frame.field === 'goal' && frame.goalBuf?.kind !== 'pre' && !frame.goalBuf?.pre) {
      if (frame.goalInSummary) frame.goalDetails.summary.push(' ');
      else if (frame.goalBuf) pushGoalBufText(frame.goalBuf, ' ');
      else if (frame.goalDetails) {
        const last = frame.goalDetails.items.at(-1);
        if (last?.loose) last.parts.push(' ');
      } else {
        const last = frame.owner._goalBlocks.at(-1);
        if (last?.kind === 'loose') last.parts.push(' ');
      }
    }
    if (frame.acCell && !frame.acPre && frame.field !== 'status') {
      if (frame.acCell === 1) frame.owner._ac.title.push(' ');
      else if (frame.acCell === 2) {
        if (frame.acInSummary) frame.acDetails.summary.push(' ');
        else if (frame.acBuf) pushStepText(frame.acBuf, ' ');
        else if (frame.acDetails) {
          const last = frame.acDetails.entries.at(-1);
          if (last?.kind === 'step' && last.loose) pushStepText(last, ' ');
        } else {
          const last = frame.owner._ac.steps.at(-1);
          if (last?.kind === 'step' && last.loose) pushStepText(last, ' ');
        }
      } else if (frame.acCell === 3 && !frame.evidence) {
        if (frame.acBuf) frame.acBuf.parts.push(' ');
        else {
          const last = frame.owner._ac.expected.at(-1);
          if (last?.loose) last.parts.push(' ');
        }
      }
    }
  }

  parseTaskHtml(html, {
    start(tag, attrs) {
      let {
        owner, field, visible, effectText, chapterAnchor, evidence,
        checkBuf, goalScope, goalDetails, goalInSummary, goalBuf,
        acCell, acOrdered, acDetails, acInSummary, acPre, acBuf
      } = stack.at(-1) ?? {
        field: 'body',
        visible: true,
        chapterAnchor: null
      };
      visible &&= !invisible.has(tag);
      if (tag === 'article' && attrs.id?.startsWith('topic-')) chapterAnchor = attrs.id;
      if (attrs.id) ids.set(attrs.id, (ids.get(attrs.id) ?? 0) + 1);
      if (Object.hasOwn(attrs, 'data-task-record')) {
        revisions.push(attrs['data-revision'] || '');
        const format = Number(attrs['data-handoff-format']);
        if (Number.isInteger(format) && format > handoffFormat) handoffFormat = format;
      }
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
        attrs._goalBlocks = [];
        attrs._checkItems = [];
        attrs._ac = { title: [], steps: [], expected: [] };
        entries.push(attrs);
        owner = attrs;
        field = 'body';
        effectText = undefined;
        checkBuf = undefined;
        goalScope = false;
        goalDetails = undefined;
        goalInSummary = false;
        goalBuf = undefined;
        acCell = undefined;
        acOrdered = false;
        acDetails = undefined;
        acInSummary = false;
        acPre = undefined;
        acBuf = undefined;
      }
      // Cells of an acceptance row: 验什么, 怎么做, 应该看到, 结论. A table nested in a cell is not counted.
      const row = stack.findLast(frame => frame.tag === 'tr');
      if (row?.rowOf === owner && owner && kind(owner) === 'criterion' && (tag === 'th' || tag === 'td') && visible) {
        owner._cells = (owner._cells ?? 0) + 1;
        acCell = owner._cells;
        acOrdered = false;
        acDetails = undefined;
        acInSummary = false;
        acPre = undefined;
        acBuf = undefined;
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
          if (attrs['data-field'] === 'goal') {
            field = 'goal';
            goalScope = true;
            goalDetails = undefined;
            goalInSummary = false;
            goalBuf = undefined;
            if (visible && (tag === 'p' || tag === 'li' || tag === 'pre')) {
              goalBuf = tag === 'pre'
                ? { kind: 'pre', pre: true, parts: [] }
                : { kind: tag === 'li' ? 'list' : 'text', pre: false, segments: [] };
              owner._goalBlocks.push(goalBuf);
            }
          } else if (attrs['data-field'] === 'check') {
            field = 'check';
            if (visible) {
              checkBuf = [];
              owner._checkItems.push(checkBuf);
            }
          } else if (field === 'body' && headings.has(tag) && !text(owner, 'title')) {
            field = 'title';
          }
        } else if (field === 'body' && !text(owner, 'title') && (headings.has(tag) || tag === 'th')) {
          field = 'name';
        }
      }
      if (visible && goalScope && attrs['data-field'] !== 'goal' && field === 'goal') {
        if (tag === 'details') {
          const nextDetails = {
            kind: 'details',
            summary: [],
            isReference: attrs['data-field'] === 'reference' || attrs['data-reference'] === 'true',
            items: []
          };
          if (goalBuf && !goalBuf.pre && goalBuf.kind !== 'pre') {
            goalBuf.segments.push({ type: 'details', block: nextDetails });
          } else if (goalDetails) {
            goalDetails.items.push(nextDetails);
          } else {
            owner._goalBlocks.push(nextDetails);
          }
          goalDetails = nextDetails;
          goalBuf = undefined;
          goalInSummary = false;
        } else if (tag === 'summary' && goalDetails) {
          goalInSummary = true;
        } else if (!goalInSummary && !goalBuf && (tag === 'li' || tag === 'p' || tag === 'pre')) {
          if (goalDetails) {
            goalBuf = tag === 'pre' ? { pre: true, parts: [] } : { pre: false, segments: [] };
            goalDetails.items.push(goalBuf);
          } else {
            goalBuf = tag === 'pre'
              ? { kind: 'pre', pre: true, parts: [] }
              : { kind: tag === 'li' ? 'list' : 'text', pre: false, segments: [] };
            owner._goalBlocks.push(goalBuf);
          }
        }
      }
      if (visible && acCell && field !== 'status') {
        if (acCell === 2) {
          if (tag === 'ol') acOrdered = true;
          else if (tag === 'ul') acOrdered = false;
          else if (tag === 'details') {
            acDetails = {
              parentBuf: acBuf ?? null,
              parentEntries: acBuf ? null : (acDetails ? acDetails.entries : owner._ac.steps),
              summary: [],
              entries: [],
              hasPre: false
            };
            acInSummary = false;
            acBuf = undefined;
          } else if (tag === 'summary' && acDetails) {
            acInSummary = true;
          } else if (tag === 'pre' && !acPre) {
            acPre = [];
            if (acDetails) acDetails.hasPre = true;
            if (acBuf) {
              acBuf.segments.push({ type: 'command', parts: acPre });
            } else if (acDetails) {
              acDetails.entries.push({ kind: 'command', parts: acPre });
            } else {
              owner._ac.steps.push({ kind: 'command', parts: acPre });
            }
          } else if (!acPre && !acInSummary && !acBuf && (tag === 'li' || tag === 'p')) {
            acBuf = { kind: 'step', ordered: tag === 'li' && Boolean(acOrdered), segments: [] };
            if (acDetails) acDetails.entries.push(acBuf);
            else owner._ac.steps.push(acBuf);
          }
        } else if (acCell === 3 && !evidence && !acBuf && (tag === 'li' || tag === 'p')) {
          acBuf = { parts: [] };
          owner._ac.expected.push(acBuf);
        }
      }
      if (tag === 'a' && attrs.href?.startsWith('#')) {
        const target = unquote(attrs.href.slice(1));
        anchors.push(target);
        if (visible && owner && row?.rowOf === owner && owner._cells === 2 && owner['data-final'] === 'true')
          (owner._stepLinks ??= new Set()).add(target);
      }
      const frame = {
        tag, owner, field, visible, effectText, chapterAnchor, evidence,
        checkBuf, goalScope, goalDetails, goalInSummary, goalBuf,
        acCell, acOrdered, acDetails, acInSummary, acPre, acBuf,
        ownsAcDetails: tag === 'details' && acCell === 2 && acDetails && stack.at(-1)?.acDetails !== acDetails
      };
      if (tag === 'tr' && owner === attrs) frame.rowOf = attrs;
      // The verbatim answer keeps its exact text, so it gets no block spacing.
      if (blocks.has(tag) && field !== 'answer') {
        addText(frame, ' ');
        addStructuredSpace(frame);
        if (frame.visible) frame.evidence?.text.push(' ');
      }
      if (!VOID_TAGS.has(tag)) stack.push(frame);
    },
    end(tag) {
      const index = stack.findLastIndex(frame => frame.tag === tag);
      if (index < 0) return;
      const closing = stack[index];
      if (blocks.has(tag) && closing.field !== 'answer') {
        addText(closing, ' ');
        addStructuredSpace(closing);
        if (closing.visible) closing.evidence?.text.push(' ');
      }
      if (closing.ownsAcDetails && closing.owner) {
        const details = closing.acDetails;
        const summary = cleanParts(details.summary);
        const entries = details.entries.filter(entry =>
          entry.kind === 'command'
            ? Boolean(cleanPre(entry.parts))
            : entry.segments.some(seg => (seg.type === 'command' ? Boolean(cleanPre(seg.parts)) : Boolean(cleanParts(seg.parts))))
        );
        const commandOnly = details.hasPre && entries.length > 0 && entries.every(e => e.kind === 'command') &&
          (!summary || /^(?:运行|测试|验证)?命令$/.test(summary));
        if (details.parentBuf) {
          if (!commandOnly && summary && (!entries.length || !/^(?:运行|测试|验证)?命令$/.test(summary))) {
            pushStepChunk(details.parentBuf, summary + (entries.length ? '：' : ''));
          }
          for (const entry of entries) {
            if (entry.kind === 'command') {
              details.parentBuf.segments.push({ type: 'command', parts: entry.parts });
            } else {
              for (const seg of entry.segments) {
                if (seg.type === 'command') details.parentBuf.segments.push({ type: 'command', parts: seg.parts });
                else pushStepChunk(details.parentBuf, cleanParts(seg.parts));
              }
            }
          }
          if (details.parentBuf.segments.at(-1)?.type === 'text') pushStepText(details.parentBuf, ' ');
        } else {
          const target = details.parentEntries ?? closing.owner._ac.steps;
          if (commandOnly) {
            for (const entry of entries) target.push(entry);
          } else if (summary && !entries.length) {
            target.push({ kind: 'step', ordered: false, segments: [{ type: 'text', parts: [summary] }] });
          } else {
            let prefix = summary && !/^(?:运行|测试|验证)?命令$/.test(summary) ? summary + '：' : '';
            for (const entry of entries) {
              if (prefix && entry.kind === 'step') {
                entry.segments.unshift({ type: 'text', parts: [prefix] });
                prefix = '';
              } else if (prefix && entry.kind === 'command') {
                target.push({ kind: 'step', ordered: false, segments: [{ type: 'text', parts: [summary] }] });
                prefix = '';
              }
              target.push(entry);
            }
          }
        }
      }
      stack.length = index;
    },
    data(value) {
      if (!stack.length) return;
      const top = stack.at(-1);
      addText(top, value);
      addStructuredText(top, value);
      if (top.visible) top.evidence?.text.push(value);
    }
  });
  return { entries, ids, anchors, revisions, sourceNodes, decisionContract, handoffFormat };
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
  const decision = entry['data-origin'] === 'premise'
    ? ['开场前提（开场前已定）：' + answer, followup].filter(Boolean).join('\n')
    : decisionText(choices, answer, followup);
  return {
    question: text(entry, 'question'),
    decision,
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
    const explicitConstraints = new Set(refs(item, 'constraints'));
    for (const id of [...scope.criteria, ...scope.requirements]) {
      for (const ref of refs(index.get(id), 'constraints')) explicitConstraints.add(ref);
    }
    const constraints = new Set(explicitConstraints);
    const inheritedGlobals = [];
    for (const id of globals) {
      if (!explicitConstraints.has(id)) inheritedGlobals.push(id);
      constraints.add(id);
    }
    scope.explicitConstraints = explicitConstraints;
    scope.inheritedGlobals = inheritedGlobals;
    scope.constraints = constraints;
    scope.behaviors = [...constraints].map(id => {
      const body = text(index.get(id), 'body');
      if (!body) errors.push(id + ': missing readable constraint');
      return id + ' · ' + body;
    });
  }
  return scopes;
}

function formatGoalV2(item, fallbackBody, title) {
  const sections = [];
  const pushSection = (heading, value) => {
    if (!value) return;
    const last = sections.at(-1);
    if (last && last[0] === heading) last[1].push(value);
    else sections.push([heading, [value]]);
  };
  const entryHasOwnText = (entry) => {
    if (entry.kind === 'details') return false;
    if (entry.segments) return entry.segments.some(seg => seg.type === 'text' && Boolean(cleanParts(seg.parts)));
    return Boolean(entry.pre ? cleanPre(entry.parts) : cleanParts(entry.parts));
  };
  const emitEntry = (entry, heading) => {
    if (entry.kind === 'details') {
      emitDetails(entry);
      return;
    }
    if (entry.segments) {
      for (const seg of entry.segments) {
        if (seg.type === 'details') emitDetails(seg.block);
        else pushSection(heading, cleanParts(seg.parts));
      }
      return;
    }
    const value = entry.pre || entry.kind === 'pre' ? cleanPre(entry.parts) : cleanParts(entry.parts);
    if (value) pushSection(heading, value);
  };
  const emitDetails = (block) => {
    const summary = cleanParts(block.summary);
    const isReference = Boolean(block.isReference);
    const heading = isReference
      ? (summary && summary !== '技术参考' ? `${summary}（可按实际代码调整）` : '技术参考，可按实际代码调整')
      : (summary || '技术细节');
    const hasOwnText = block.items.some(entryHasOwnText);
    if (!hasOwnText && summary) {
      pushSection(isReference ? heading : '技术细节', summary);
    }
    for (const entry of block.items) emitEntry(entry, heading);
  };
  for (const block of item._goalBlocks ?? []) {
    emitEntry(block, '业务目标');
  }
  const checks = (item._checkItems ?? []).map(cleanParts).filter(Boolean);
  if (!sections.length) {
    const base = text(item, 'goal') || fallbackBody || title;
    if (!checks.length) return base;
    if (!base) return '';
    return [
      '【业务目标】',
      '  - ' + base,
      '  【实施前核实】',
      ...checks.map(c => '  - ' + c)
    ].join('\n');
  }
  if (sections.length === 1 && sections[0][0] === '业务目标' && sections[0][1].length === 1 && !checks.length) {
    return sections[0][1][0];
  }
  if (checks.length) {
    for (const check of checks) pushSection('实施前核实', check);
  }
  const formatLines = (heading, items, first) => {
    const out = [first ? `【${heading}】` : `  【${heading}】`];
    for (const entry of items) {
      const lines = entry.split('\n');
      out.push('  - ' + lines[0]);
      for (const extra of lines.slice(1)) out.push('    ' + extra);
    }
    return out;
  };
  return sections.flatMap(([heading, items], index) => formatLines(heading, items, index === 0)).join('\n');
}

function normalizeAcSteps(rawSteps) {
  const result = [];
  for (const entry of rawSteps) {
    if (entry.kind === 'command') {
      const cmd = cleanPre(entry.parts);
      if (cmd) result.push({ kind: 'command', cmd });
    } else {
      const segments = [];
      for (const seg of entry.segments ?? []) {
        if (seg.type === 'command') {
          const cmd = cleanPre(seg.parts);
          if (cmd) segments.push({ type: 'command', cmd });
        } else {
          const txt = cleanParts(seg.parts);
          if (txt) {
            if (segments.at(-1)?.type === 'text') segments.at(-1).text += ' ' + txt;
            else segments.push({ type: 'text', text: txt });
          }
        }
      }
      if (segments.length) result.push({ kind: 'step', ordered: Boolean(entry.ordered), segments });
    }
  }
  return result;
}

function formatCommandBlock(lines, cmd, indent, label) {
  if (!cmd.includes('\n')) {
    lines.push(`${indent}${label}\`${cmd}\``);
  } else {
    lines.push(`${indent}${label.trimEnd()}`);
    for (const ln of cmd.split('\n')) lines.push(`${indent}  ${ln}`);
  }
}

function criterionHasReadableContent(entry) {
  if (entry._cells !== 4 || !entry._ac) return Boolean(text(entry, 'body'));
  const title = cleanParts(entry._ac.title);
  const steps = normalizeAcSteps(entry._ac.steps);
  const expected = entry._ac.expected.map(item => cleanParts(item.parts)).filter(Boolean);
  return Boolean(title || steps.length || expected.length);
}

function formatCriterionV2(entry, index) {
  const setup = refs(entry, 'setup').map(id => text(index.get(id), 'body')).filter(Boolean);
  if (entry._cells !== 4 || !entry._ac) {
    return entry.id + ' · ' + (setup.length ? '准备：' + setup.join(' ') + ' ' : '') + text(entry, 'body');
  }
  const title = cleanParts(entry._ac.title) || entry.id;
  const allSteps = normalizeAcSteps(entry._ac.steps);
  const expected = entry._ac.expected.map(item => cleanParts(item.parts)).filter(Boolean);
  const evidence = entry._evidence
    .map(({ text: parts }) => cleanParts(parts).replace(/^证据[：:]\s*/, ''))
    .filter(Boolean);
  const lines = [entry.id + ' · ' + title];
  if (setup.length === 1) lines.push('    - 前提：' + setup[0]);
  else if (setup.length > 1) {
    lines.push('    - 前提：');
    for (const item of setup) lines.push('      - ' + item);
  }
  // Keep command blocks in their exact source position relative to steps; only hoist trailing top-level commands.
  let splitAt = allSteps.length;
  while (splitAt > 0 && allSteps[splitAt - 1].kind === 'command') splitAt--;
  const hasInterleavedCommand = allSteps.slice(0, splitAt).some(item => item.kind === 'command');
  const bodySteps = hasInterleavedCommand ? allSteps : allSteps.slice(0, splitAt);
  const trailingCommands = hasInterleavedCommand ? [] : allSteps.slice(splitAt).map(item => item.cmd);
  const singlePlainStep = bodySteps.length === 1 && bodySteps[0].kind === 'step' &&
    bodySteps[0].segments.length === 1 && bodySteps[0].segments[0].type === 'text';
  if (singlePlainStep) {
    lines.push('    - 操作：' + bodySteps[0].segments[0].text);
  } else if (bodySteps.length) {
    lines.push('    - 操作：');
    let num = 0;
    for (const item of bodySteps) {
      if (item.kind === 'command') {
        formatCommandBlock(lines, item.cmd, '      ', '- 命令：');
        continue;
      }
      const prefix = item.ordered ? `${++num}. ` : '- ';
      const [first, ...rest] = item.segments;
      if (first.type === 'text') {
        lines.push('      ' + prefix + first.text);
      } else {
        formatCommandBlock(lines, first.cmd, '      ', prefix + '命令：');
      }
      for (const seg of rest) {
        if (seg.type === 'command') formatCommandBlock(lines, seg.cmd, '        ', '命令：');
        else lines.push('        ' + seg.text);
      }
    }
  }
  if (trailingCommands.length === 1 && !trailingCommands[0].includes('\n')) {
    lines.push('    - 命令：`' + trailingCommands[0] + '`');
  } else if (trailingCommands.length) {
    lines.push('    - 命令：');
    for (const cmd of trailingCommands) {
      for (const ln of cmd.split('\n')) lines.push('      ' + ln);
    }
  }
  if (expected.length === 1) lines.push('    - 预期：' + expected[0]);
  else if (expected.length > 1) {
    lines.push('    - 预期：');
    for (const item of expected) lines.push('      - ' + item);
  }
  if (evidence.length) lines.push('    - 证据：' + evidence.join('；'));
  return lines.join('\n');
}

function checkEntryReferences(entry, index, errors) {
  const name = entry.id || '(missing id)';
  for (const [relation, kinds] of relations) {
    for (const ref of refs(entry, relation)) {
      if (!index.has(ref)) errors.push(`${name}: missing reference ${ref}`);
      else if (!kinds.has(kind(index.get(ref))))
        errors.push(`${name}: wrong reference type ${ref}`);
    }
  }
}

function checkReferences(entries, index, errors) {
  for (const entry of entries) checkEntryReferences(entry, index, errors);
}

function collectRetired(index, scopes, errors, warnings) {
  // Preserve the frozen interview. Only explicit, sourced revisions retire answers.
  const retired = new Set([...index.values()].flatMap(entry => refs(entry, 'replaces')));
  for (const entry of index.values()) {
    const old = refs(entry, 'replaces');
    if (old.length && (!['requirement', 'constraint'].includes(kind(entry)) ||
        !refs(entry, 'sources').length || !text(entry, 'body')))
      errors.push(entry.id + ' 替换旧决定须在需求或约束上写清现行规则，用 data-sources 引用新决定。');
    if (old.length && ![...scopes.values()].some(s => s.requirements.has(entry.id) || s.constraints.has(entry.id)))
      errors.push(entry.id + ' 现行规则未关联开发任务，无法替换旧决定。');
    if (kind(entry) === 'idea') {
      for (const id of refs(entry, 'sources')) {
        if (retired.has(id)) {
          warnings.push(`核心想法 ${entry.id} 仍引用已被替换的旧决定 ${id}，请核对核心想法与现行规则是否一致。`);
        }
      }
      continue; // Frozen provenance, not a package instruction.
    }
    for (const id of [...refs(entry, 'sources'), ...refs(entry, 'decisions')])
      if (retired.has(id)) errors.push(entry.id + ' 仍引用历史决定 ' + id + '，请改用现行决定。');
  }
  return retired;
}

function manifestPacks(work, questions, decisions, index, errors, warnings, handoffFormat = 1) {
  const scopes = handoffScopes(work, index, errors);
  const structured = handoffFormat >= 2;
  const retired = collectRetired(index, scopes, errors, warnings);
  const assigned = new Set();
  const decided = new Set();
  const omittedGlobalSources = new Set();
  const includeDecision = (seenInPack, decisionIds, ref) => {
    if (seenInPack.has(ref) || !decisions.has(ref) || retired.has(ref)) return;
    seenInPack.add(ref);
    decisionIds.push(ref);
    decided.add(ref);
    for (const nextRef of refs(index.get(ref), 'superseded-by'))
      includeDecision(seenInPack, decisionIds, nextRef);
  };
  const packRecords = work.map(item => {
    const { criteria, requirements, constraints, explicitConstraints, inheritedGlobals, behaviors } = scopes.get(item.id);
    const body = text(item, 'body');
    const title = text(item, 'title') || body || text(item, 'goal');
    const objective = text(item, 'goal') || body || title;
    const check = text(item, 'check');
    const goal = structured
      ? formatGoalV2(item, body, title)
      : (check && objective ? objective + '\n实施前核实：' + check : objective);
    if (!goal) errors.push(`${item.id}: missing readable work title or goal`);
    const questionIds = [...new Set(refs(item, 'questions'))];
    for (const id of questionIds) assigned.add(id);
    const decisionIds = [];
    const seenInPack = new Set();
    for (const ref of refs(item, 'decisions')) includeDecision(seenInPack, decisionIds, ref);
    const sourceConstraints = structured ? explicitConstraints : constraints;
    for (const id of [...requirements, ...sourceConstraints, ...criteria]) {
      const entry = index.get(id);
      for (const ref of refs(entry, 'sources')) includeDecision(seenInPack, decisionIds, ref);
      if (kind(entry) === 'requirement' && refs(entry, 'replaces').length)
        behaviors.push(id + ' · 现行规则 ' + text(entry, 'body'));
    }
    if (structured) {
      const visitedInPack = new Set();
      const collectOmitted = (ref) => {
        if (visitedInPack.has(ref) || !decisions.has(ref) || retired.has(ref) || seenInPack.has(ref)) return;
        visitedInPack.add(ref);
        omittedGlobalSources.add(ref);
        for (const nextRef of refs(index.get(ref), 'superseded-by')) collectOmitted(nextRef);
      };
      for (const id of inheritedGlobals) {
        const entry = index.get(id);
        for (const ref of refs(entry, 'sources')) collectOmitted(ref);
      }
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
          if (structured) return formatCriterionV2(entry, index);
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
    if (structured) {
      if (packRecords.length > 1) {
        errors.push(`待定问题未关联开发项：${unassigned.join('、')}。请在对应工作包上加 data-questions="${unassigned.join(' ')}"（若确为全项目前置，请显式标在对应起始包上）。`);
      } else if (packRecords.length === 1) {
        packRecords[0].pack.open_question_ids.push(...unassigned);
        packRecords[0].pack.open_questions.push(...unassigned.map(id => questions.get(id)));
        warnings.push(`待定问题 ${unassigned.join('、')} 未标 data-questions，已自动归入唯一工作包 ${packRecords[0].pack.id}；建议显式标注。`);
      } else {
        errors.push('Unassigned questions need a work item without dependencies');
      }
    } else if (firstRootRecord) {
      firstRootRecord.pack.open_question_ids.push(...unassigned);
      firstRootRecord.pack.open_questions.push(...unassigned.map(id => questions.get(id)));
    } else {
      errors.push('Unassigned questions need a work item without dependencies');
    }
  }
  if (omittedGlobalSources.size) {
    warnings.push(`全局约束自动继承时未向未显式引用的工作包展开来源决定（${[...omittedGlobalSources].join('、')}）；请核对相关全局约束正文已写清关键口径，必要时在对应工作包显式引用。`);
  }
  const unlinkedPremises = [];
  for (const id of decisions.keys())
    if (!decided.has(id) && !retired.has(id) && !omittedGlobalSources.has(id)) {
      if (index.get(id)?.['data-origin'] === 'premise')
        unlinkedPremises.push(id);
      else
        warnings.push(id + ' 未关联任务，仅保留在访谈。影响业务时请补 data-sources 或 data-decisions。');
    }
  if (unlinkedPremises.length) {
    errors.push(`开场前已定前提未关联开发项或约束：${unlinkedPremises.join('、')}。请在对应需求、约束、验收上加 data-sources，或在工作包上加 data-decisions（若已在访谈中改口，请用 data-replaces 替换）。`);
  }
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
    checkPremiseLinks = false,
    userWords = []
  } = {}
) {
  const { entries, ids, anchors, revisions, sourceNodes, handoffFormat } = readRecord(html);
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
      checkEntryReferences(entry, index, errors);
      if (kind(entry) === 'setup' && !text(entry, 'body')) errors.push(name + ' 缺少验收准备说明');
      if (kind(entry) === 'criterion') {
        if (!refs(entry, 'requirements').length) errors.push(`${name}: missing requirement source`);
        if (!statuses.has(entry._statusAttribute ?? text(entry, 'status')))
          errors.push(`${name}: missing/invalid criterion status`);
        if (handoff && !criterionHasReadableContent(entry)) errors.push(`${name}: missing readable criterion text`);
        // A plan only read keeps its old rows; a plan handed over must say what proves each criterion.
        if (handoff && !entry._evidence.length)
          errors.push(`${name} 没写拿什么当证据：在「应该看到」那一格加 <span data-field="evidence" data-evidence="output">证据：……</span>，类型用 ${evidenceTypes.join('、')} 之一`);
        for (const { type, cell, text: words } of entry._evidence) {
          if (!handoff) continue;
          if (!evidenceTypes.includes(type))
            errors.push(`${name} 的证据类型「${type}」不认识：只能用 ${evidenceTypes.join('、')}`);
          if (!normalizeTaskSpace(words.join('')).replace(/^证据[：:]\s*/, ''))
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
    if (checkPremiseLinks && !errors.length) {
      checkReferences(entries, index, errors);
      const workItems = entries.filter(entry => workKinds.has(kind(entry)));
      const premiseEntries = [...decisions.keys()].filter(id => index.get(id)?.['data-origin'] === 'premise');
      if (!errors.length && premiseEntries.length) {
        if (!workItems.length) {
          errors.push('文档缺少有效开发项（work/phase），无法验证开场前已定前提的关联。');
        } else {
          const scopes = handoffScopes(workItems, index, errors);
          if (!errors.length) {
            const retired = collectRetired(index, scopes, errors, warnings);
            const linked = new Set();
            const markLinked = ref => {
              if (linked.has(ref) || !decisions.has(ref) || retired.has(ref)) return;
              linked.add(ref);
              for (const nextRef of refs(index.get(ref), 'superseded-by')) markLinked(nextRef);
            };
            for (const item of workItems) {
              const scope = scopes.get(item.id);
              for (const ref of refs(item, 'decisions')) markLinked(ref);
              for (const id of [...scope.requirements, ...scope.constraints, ...scope.criteria]) {
                const entry = index.get(id);
                if (entry) for (const ref of refs(entry, 'sources')) markLinked(ref);
              }
            }
            const unlinked = premiseEntries.filter(id => !linked.has(id) && !retired.has(id));
            if (unlinked.length) {
              errors.push(`开场前已定前提未关联开发项或约束：${unlinked.join('、')}。请在对应需求、约束、验收上加 data-sources，或在工作包上加 data-decisions（若已在访谈中改口，请用 data-replaces 替换）。`);
            }
          }
        }
      }
    }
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
    handoff && !errors.length ? manifestPacks(work, questions, decisions, index, errors, warnings, handoffFormat) : null;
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
