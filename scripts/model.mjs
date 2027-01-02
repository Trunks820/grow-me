import {
  canRephrase,
  decisionStates,
  effectiveFollowups,
  supersededBy,
  isUnclear,
  replacedQuestionIds,
  selectionValid
} from '../assets/answers.mjs';
import { bindRecommendations } from './recommendations.mjs';

export class InputError extends Error {
  constructor(message, code = 400) {
    super(message);
    this.code = code;
  }
}
const requireValue = (ok, message, code = 400) => {
  if (!ok) throw new InputError(message, code);
};
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const validReply = value => value === undefined || (nonempty(value) && [...value].length <= 40);
const unique = list => new Set(list).size === list.length;
const keys = (value, allowed) =>
  value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).every(key => allowed.includes(key));
export function assertWritable(tree) {
  requireValue(
    tree.schema_version === 2,
    'v1 is read-only; finish active legacy interviews with the previous version',
    409
  );
}
export function validateAnswer(node, answer, modern = true) {
  requireValue(
    keys(answer, modern ? ['option_ids', 'text', 'deferred', 'unclear'] : ['option_ids', 'text']),
    'invalid answer fields'
  );
  requireValue(
    answer.deferred === undefined || typeof answer.deferred === 'boolean',
    'deferred must be a boolean'
  );
  requireValue(
    answer.unclear === undefined || typeof answer.unclear === 'boolean',
    'unclear must be a boolean'
  );
  requireValue(
    !(isUnclear(answer) && answer.deferred === true),
    'unclear and deferred cannot both be true'
  );
  requireValue(
    // Only v2 lets a choice question skip the options for the user's own words.
    selectionValid(node, answer) && (modern || node.input === 'text' || answer.option_ids.length > 0),
    node.input === 'multi_choice'
      ? 'choose listed options or write your own answer; an exclusive option must be selected alone'
      : node.input === 'single_choice'
        ? 'choose exactly one listed option or write your own answer'
        : 'text answer must not be blank'
  );
}
// Only the final browser save can add the user's list to the original proposal.
function validatePremises(tree) {
  const list = tree.premises;
  if (list === undefined) return;
  requireValue(Array.isArray(list) && list.length <= 12, '开场前提最多十二条');
  const nodeIds = new Set((tree.nodes ?? []).map(n => n?.id));
  const seen = new Set();
  for (const item of list) {
    requireValue(
      keys(item, ['id', 'title', 'detail']) &&
        typeof item.id === 'string' &&
        /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(item.id) &&
        !seen.has(item.id) &&
        !nodeIds.has(item.id) &&
        nonempty(item.title) &&
        [...item.title].length <= 200 &&
        (item.detail === undefined || (typeof item.detail === 'string' && [...item.detail].length <= 2000)),
      '请检查开场前提的编号（需唯一且不与题目重名）、标题和说明'
    );
    seen.add(item.id);
  }
}

function validateIdeas(tree) {
  const core = tree.core_ideas;
  const active = tree.status === 'active';
  requireValue(!active || keys(core, ['proposed']), '访谈冻结后才能写入最终核心想法');
  requireValue(keys(core, ['proposed', 'confirmed', 'items']) &&
    Array.isArray(core.proposed) && core.proposed.length <= 5, '核心想法最多归纳五条');
  const states = decisionStates(tree.nodes);
  const refined = supersededBy(tree.nodes);
  const premiseIds = new Set((tree.premises ?? []).map(p => p.id));
  const original = new Map();
  function check(item) {
    requireValue(keys(item, ['id', 'title', 'reason', 'sources']) &&
      typeof item.id === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(item.id) &&
      nonempty(item.title) && item.title.length <= 2000 &&
      typeof item.reason === 'string' && item.reason.length <= 4000 &&
      Array.isArray(item.sources) && unique(item.sources), '请检查核心想法的编号、内容和出处');
  }
  for (const idea of core.proposed) {
    check(idea);
    requireValue(!original.has(idea.id) && !idea.id.startsWith('user-') && nonempty(idea.reason) &&
      idea.sources.length && idea.sources.every(id => premiseIds.has(id) || (states.get(id) === 'confirmed' &&
        (!refined.has(id) || refined.get(id).every(n => idea.sources.includes(n.id))))),
      '核心想法需要唯一编号、理由和仍有效的已确认回答或开场前提');
    original.set(idea.id, idea);
  }
  if (active) return;
  requireValue(typeof core.confirmed === 'boolean' && Array.isArray(core.items) &&
    (core.confirmed ? core.proposed.length > 0 : !core.items.length), '核心想法未确认');
  const seen = new Set();
  for (const item of core.items) {
    check(item);
    const base = original.get(item.id);
    requireValue(!seen.has(item.id) && (base
      ? JSON.stringify(base.sources) === JSON.stringify(item.sources)
      : item.id.startsWith('user-') && item.sources.length === 0), '核心想法来源不匹配');
    seen.add(item.id);
  }
}

export function validateTree(tree) {
  requireValue(
    [1, 2].includes(tree?.schema_version) && nonempty(tree.session_id) && nonempty(tree.topic),
    'invalid tree header'
  );
  requireValue(
    keys(tree, [
      'schema_version',
      'session_id',
      'topic',
      'revision',
      'current_round',
      'status',
      'nodes',
      ...(tree.schema_version === 2 ? ['core_ideas', 'premises'] : [])
    ]),
    'unknown tree field'
  );
  const modern = tree.schema_version === 2;
  requireValue(Number.isInteger(tree.revision) && tree.revision >= 0, 'invalid revision');
  requireValue(
    Number.isInteger(tree.current_round) && tree.current_round > 0,
    'invalid current round'
  );
  requireValue(
    ['active', 'complete'].includes(tree.status) &&
      Array.isArray(tree.nodes) &&
      tree.nodes.length > 0,
    'invalid tree status/nodes'
  );
  requireValue(
    tree.nodes.every(n => n && typeof n === 'object') && unique(tree.nodes.map(n => n.id)),
    'duplicate/invalid node id'
  );
  const nodes = new Map(tree.nodes.map(n => [n.id, n]));
  for (const n of tree.nodes) {
    requireValue(
      keys(n, [
        'id',
        'question',
        'input',
        'options',
        'answer',
        'depends_on',
        'status',
        'round',
        ...(modern ? ['rationale', 'recommendation', 'chapter_id', 'reply', 'rephrases'] : [])
      ]),
      'unknown node field'
    );
    requireValue(
      nonempty(n.id) &&
        nonempty(n.question) &&
        (modern ? ['text', 'single_choice', 'multi_choice'] : ['text', 'single_choice']).includes(
          n.input
        ),
      'invalid node'
    );
    requireValue(validReply(n.reply), 'node reply must be a nonblank string of 1–40 characters');
    requireValue(
      n.reply === undefined || n.input !== 'single_choice',
      'single_choice uses option replies'
    );
    if (modern)
      requireValue(
        nonempty(n.rationale),
        'every question needs a nonblank rationale explaining its decision'
      );
    requireValue(
      Number.isInteger(n.round) && n.round > 0 && n.round <= tree.current_round,
      'invalid node round'
    );
    if (n.rephrases !== undefined)
      requireValue(
        nonempty(n.rephrases) && nodes.get(n.rephrases)?.round < n.round,
        'rephrases must name a question from an earlier round'
      );
    requireValue(
      Array.isArray(n.options) &&
        n.options.every(
          o =>
            keys(o, ['id', 'label', ...(modern ? ['exclusive', 'reply'] : [])]) &&
            nonempty(o.id) &&
            nonempty(o.label)
        ) &&
        unique(n.options.map(o => o.id)),
      'invalid options'
    );
    requireValue(
      n.options.every(o => validReply(o.reply)),
      'option reply must be a nonblank string of 1–40 characters'
    );
    requireValue(
      n.options.every(o => o.exclusive === undefined || typeof o.exclusive === 'boolean') &&
        n.options.filter(o => o.exclusive).length <= 1,
      'only one exclusive option is allowed'
    );
    requireValue(
      n.input === 'multi_choice' || n.options.every(o => o.exclusive === undefined),
      'exclusive applies only to multi_choice'
    );
    requireValue(
      n.input === 'text' ? n.options.length === 0 : n.options.length > 0,
      'options do not match input'
    );
    requireValue(
      Array.isArray(n.depends_on) &&
        unique(n.depends_on) &&
        n.depends_on.every(id => id !== n.id && nodes.has(id)),
      'unknown/self dependency'
    );
    requireValue(['pending', 'answered', 'needs_review'].includes(n.status), 'invalid node status');
    requireValue(n.status !== 'pending' || n.answer === null, 'pending node must have null answer');
    requireValue(n.status !== 'answered' || n.answer !== null, 'answered node needs an answer');
    if (n.answer !== null) validateAnswer(n, n.answer, modern);
    if (modern && n.recommendation != null) {
      const r = n.recommendation;
      requireValue(
        keys(r, ['option_ids', 'reason', 'source_ids', 'source_digest']) && nonempty(r.reason),
        'recommendation needs a reason'
      );
      requireValue(
        n.input !== 'text' && selectionValid(n, { option_ids: r.option_ids, text: '' }),
        'recommendation must name valid options'
      );
      requireValue(
        Array.isArray(r.source_ids) &&
          unique(r.source_ids) &&
          r.source_ids.every(
            id =>
              typeof id === 'string' &&
              id !== n.id &&
              nodes.has(id) &&
              nodes.get(id).answer !== null &&
              nodes.get(id).round < n.round
          ),
        'recommendation sources must be earlier submitted answers'
      );
      requireValue(
        r.source_digest === undefined
          ? r.source_ids.length === 0
          : /^[a-f0-9]{64}$/.test(r.source_digest),
        'recommendation source digest missing/invalid'
      );
    }
  }
  const active = new Set(),
    visited = new Set();
  function visit(id) {
    requireValue(!active.has(id), 'dependency cycle');
    if (visited.has(id)) return;
    active.add(id);
    for (const dep of nodes.get(id).depends_on) visit(dep);
    active.delete(id);
    visited.add(id);
  }
  for (const id of nodes.keys()) visit(id);
  const roots = new Map();
  function rootIds(id) {
    if (!roots.has(id)) {
      const node = nodes.get(id);
      roots.set(
        id,
        new Set(node.depends_on.length ? node.depends_on.flatMap(dep => [...rootIds(dep)]) : [id])
      );
    }
    return roots.get(id);
  }
  for (const n of tree.nodes)
    if (n.chapter_id !== undefined)
      requireValue(
        nonempty(n.chapter_id) && rootIds(n.id).has(n.chapter_id),
        'chapter_id must name a dependency root (a root question names itself)'
      );
  requireValue(
    tree.nodes.some(n => n.round === tree.current_round),
    'current round has no nodes'
  );
  if (tree.premises !== undefined) validatePremises(tree);
  if (tree.core_ideas !== undefined) validateIdeas(tree);
  return tree;
}
function prepare(tree, revision) {
  assertWritable(tree);
  requireValue(tree.status === 'active', 'session already complete', 409);
  requireValue(revision === tree.revision, 'revision changed; reload state and try again', 409);
  const next = structuredClone(tree);
  // A change to the interview withdraws the offer.
  delete next.core_ideas;
  return next;
}
function ready(tree, node) {
  requireValue(Array.isArray(node.depends_on), 'depends_on must be an array');
  const prereqs = node.rephrases && !node.depends_on.includes(node.rephrases)
    ? [...node.depends_on, node.rephrases]
    : node.depends_on;
  requireValue(
    prereqs.every(id => tree.nodes.find(n => n.id === id)?.status === 'answered'),
    'submit prerequisites first',
    409
  );
}
function markDownstream(tree, id, exclude = new Set(), skipReview = new Set()) {
  const changed = new Set([id]);
  let count;
  do {
    count = changed.size;
    for (const node of tree.nodes)
      if (
        node.id !== id &&
        !exclude.has(node.id) &&
        (node.depends_on.some(dep => changed.has(dep)) ||
          (node.rephrases && changed.has(node.rephrases)))
      ) {
        changed.add(node.id);
        if (!skipReview.has(node.id)) node.status = 'needs_review';
      }
  } while (changed.size !== count);
}
const effectiveSignature = targets =>
  JSON.stringify((targets ?? []).map(t => [t.id, t.answer]));
// Compare effective follow-up resolutions before vs after a mutation.
// Whenever an ancestor's effective resolution changes (including reopen, publish, same-round confirmation or reverting to deferred),
// mark other active nodes depending on that ancestor for review, protecting only the active rephrase chain itself
// while still propagating through unrelated replaced intermediates to their live replacements.
function markEffectiveRephraseImpact(beforeTree, nextTree, mutatedIds) {
  const beforeMap = effectiveFollowups(beforeTree.nodes);
  const afterMap = effectiveFollowups(nextTree.nodes);
  const changedAncestors = new Set();
  for (const n of nextTree.nodes) {
    if (effectiveSignature(beforeMap.get(n.id)) !== effectiveSignature(afterMap.get(n.id))) {
      changedAncestors.add(n.id);
    }
  }
  if (!changedAncestors.size) return;
  const byId = new Map(nextTree.nodes.map(n => [n.id, n]));
  const replaced = replacedQuestionIds(nextTree.nodes);
  const rephraseMutated = mutatedIds.filter(id => byId.get(id)?.rephrases);
  const chainAncestors = id => {
    const set = new Set();
    for (let cur = byId.get(id); cur; cur = cur.rephrases ? byId.get(cur.rephrases) : null) {
      set.add(cur.id);
    }
    return set;
  };
  for (const ancId of changedAncestors) {
    // Protect only the rephrase chain(s) actually tied to this changed ancestor, never unrelated branches.
    const protectedIds = new Set([ancId]);
    for (const id of rephraseMutated) {
      const chain = chainAncestors(id);
      if (chain.has(ancId)) for (const member of chain) protectedIds.add(member);
    }
    for (const target of afterMap.get(ancId) ?? []) protectedIds.add(target.id);
    for (const other of nextTree.nodes) {
      if (protectedIds.has(other.id) || other.status !== 'answered') continue;
      if (other.depends_on.includes(ancId)) {
        if (!replaced.has(other.id)) other.status = 'needs_review';
        markDownstream(nextTree, other.id, protectedIds, replaced);
      }
    }
  }
}
export function updatePremises(tree, body) {
  const next = prepare(tree, body.expected_revision);
  requireValue(Array.isArray(body.premises), 'premises must be an array');
  const cleaned = body.premises.map(item => {
    requireValue(item && typeof item === 'object' && !Array.isArray(item), 'invalid premise');
    const copy = structuredClone(item);
    if (copy.detail !== undefined && typeof copy.detail === 'string' && !copy.detail.trim()) {
      delete copy.detail;
    }
    return copy;
  });
  if (cleaned.length) next.premises = cleaned;
  else delete next.premises;
  validatePremises(next);
  const canonical = list => list.map(p => ({ id: p.id, title: p.title, ...(p.detail !== undefined ? { detail: p.detail } : {}) }));
  if (JSON.stringify(canonical(cleaned)) === JSON.stringify(canonical(tree.premises ?? []))) {
    return tree;
  }
  next.revision++;
  return validateTree(next);
}
export function editDecision(tree, body) {
  const next = prepare(tree, body.expected_revision),
    node = next.nodes.find(n => n.id === body.id);
  requireValue(node, 'unknown node');
  ready(next, node);
  validateAnswer(node, body.answer);
  const changed = JSON.stringify(node.answer) !== JSON.stringify(body.answer);
  node.answer = structuredClone(body.answer);
  node.status = 'answered';
  if (changed) {
    markDownstream(next, node.id);
    markEffectiveRephraseImpact(tree, next, [node.id]);
  }
  next.revision++;
  return validateTree(next);
}
export function reopenDecision(tree, body) {
  const next = prepare(tree, body.expected_revision),
    node = next.nodes.find(n => n.id === body.id);
  requireValue(node, 'unknown node');
  node.status = 'needs_review';
  markDownstream(next, node.id);
  markEffectiveRephraseImpact(tree, next, [node.id]);
  next.revision++;
  return validateTree(next);
}
export function submitRound(tree, body) {
  const next = prepare(tree, body.expected_revision);
  requireValue(body.round === next.current_round, 'round changed', 409);
  const wanted = next.nodes.filter(n => n.round === body.round && n.status !== 'answered');
  requireValue(
    Array.isArray(body.answers) &&
      wanted.length > 0 &&
      body.answers.length === wanted.length &&
      unique(body.answers.map(a => a.id)) &&
      body.answers.every(a => wanted.some(n => n.id === a.id)),
    'submit every open question in this round'
  );
  const updatedIds = [];
  for (const entry of body.answers) {
    const node = next.nodes.find(n => n.id === entry.id);
    ready(next, node);
    validateAnswer(node, entry.answer);
    const changed = JSON.stringify(node.answer) !== JSON.stringify(entry.answer);
    node.answer = structuredClone(entry.answer);
    node.status = 'answered';
    if (changed) {
      markDownstream(next, node.id);
      updatedIds.push(node.id);
    }
  }
  if (updatedIds.length) markEffectiveRephraseImpact(tree, next, updatedIds);
  next.revision++;
  return validateTree(next);
}
export function publishRound(tree, body) {
  const next = prepare(tree, body.expected_revision);
  requireValue(body.round === next.current_round + 1, 'publish the next round only', 409);
  requireValue(
    !next.nodes.some(n => n.status === 'needs_review'),
    'confirm reviewed decisions first',
    409
  );
  requireValue(
    next.nodes.filter(n => n.round === next.current_round).every(n => n.status === 'answered'),
    'current round is not answered',
    409
  );
  requireValue(Array.isArray(body.nodes), 'nodes must be an array');
  requireValue(body.nodes.length > 0, 'round needs at least one node');
  const candidates = structuredClone(body.nodes);
  const states = decisionStates(tree.nodes);
  for (const n of candidates) {
    requireValue(n && typeof n === 'object' && !Array.isArray(n), 'new question must be an object');
    const label = nonempty(n.id) ? `new question ${n.id}` : 'new question without an id';
    if (n.recommendation)
      requireValue(
        Array.isArray(n.recommendation.source_ids),
        `${label}: recommendation.source_ids must be an array`
      );
    requireValue(n.round === body.round, `${label}: round must be ${body.round}`);
    requireValue(n.status === 'pending', `${label}: status must be "pending"`);
    requireValue(
      Object.hasOwn(n, 'answer'),
      `${label}: missing answer field. Write "answer": null`
    );
    requireValue(n.answer === null, `${label}: answer must be null`);
    if (n.rephrases !== undefined) {
      const previous = tree.nodes.find(node => node.id === n.rephrases);
      requireValue(
        canRephrase(previous),
        `${label}: rephrases must name an unclear question or a choice question with written text`
      );
      requireValue(
        Array.isArray(n.depends_on) && n.depends_on.includes(n.rephrases),
        `${label}: rephrases must also appear in depends_on`
      );
    }
    ready(tree, n);
    // Old rounds must remain editable. Gate only new dependencies, not the
    // explanation of a question the user could not answer.
    for (const id of n.depends_on) {
      requireValue(id === n.rephrases || states.get(id) === 'confirmed',
        `${label}: ${id} is ${states.get(id)}; defer this branch or link a rephrase`, 409);
    }
    for (const id of n.recommendation?.source_ids ?? []) {
      requireValue(!states.has(id) || states.get(id) === 'confirmed',
        `${label}: ${id} cannot justify a recommendation until confirmed`, 409);
    }
  }
  bindRecommendations(next, candidates);
  next.nodes.push(...candidates);
  markEffectiveRephraseImpact(tree, next, candidates.map(c => c.id));
  next.current_round = body.round;
  next.revision++;
  return validateTree(next);
}
export function finish(tree, body) {
  const next = prepare(tree, body.expected_revision);
  next.status = 'complete';
  if (tree.core_ideas || !tree.nodes.some(n => n.id === 'core-ideas')) {
    const confirmed = body.confirm_ideas === true;
    requireValue(confirmed || body.items === undefined, '请明确确认核心想法');
    const proposed = !confirmed && body.omit_proposal ? [] : tree.core_ideas?.proposed ?? [];
    next.core_ideas = { proposed, confirmed, items: confirmed ? body.items : [] };
    validateIdeas(next);
  }
  next.revision++;
  return next;
}
export function roundResult(tree, round) {
  const nodes = tree.nodes.filter(n => n.round === round);
  requireValue(nodes.length, 'unknown round', 404);
  if (
    !tree.nodes.some(n => n.status === 'needs_review') &&
    nodes.every(n => n.status === 'answered')
  )
    return {
      status: 'answered',
      round,
      revision: tree.revision,
      answers: nodes.map(n => ({
        id: n.id,
        question: n.question,
        answer: n.answer,
        selected_options: n.options.filter(o => n.answer.option_ids.includes(o.id))
      }))
    };
  if (tree.status === 'complete') return { status: 'closed', round, revision: tree.revision };
  return null;
}
