export const isDeferred = answer => answer?.deferred === true;
export const isUnclear = answer => answer?.unclear === true;
export const isUnresolved = answer => isDeferred(answer) || isUnclear(answer);
export const isConfirmed = node =>
  Boolean(node && node.status === 'answered' && node.answer && !isUnresolved(node.answer));

// Questions eligible for a follow-up `rephrases` link:
// unclear questions, or choice questions where the user wrote text (with or without selected options).
export const canRephrase = node =>
  Boolean(
    node?.answer &&
      (isUnclear(node.answer) ||
        (['single_choice', 'multi_choice'].includes(node.input) &&
          node.answer.text.trim().length > 0 &&
          !isDeferred(node.answer)))
  );

// Only unclear questions or zero-option text-only choice answers may be dropped upon confirmed rephrase;
// choice questions with selected options are always preserved and annotated instead.
export const isReplaceableOnRephrase = node =>
  Boolean(
    node?.answer &&
      (isUnclear(node.answer) ||
        (['single_choice', 'multi_choice'].includes(node.input) &&
          node.answer.option_ids.length === 0 &&
          node.answer.text.trim().length > 0 &&
          !isDeferred(node.answer)))
  );

// Code-generated note appended to a preserved option-bearing choice when later confirmed rephrase(s) refine it.
export const followupNote = targets => {
  const list = Array.isArray(targets) ? targets.filter(Boolean) : targets ? [targets] : [];
  if (!list.length) return '';
  if (list.length === 1)
    return `后续第 ${list[0].round} 轮追问已定：「${list[0].question}」，两处冲突时以那条为准。`;
  return `后续追问已定：${list.map(t => `第 ${t.round} 轮「${t.question}」`).join('、')}，两处冲突时以对应追问为准。`;
};

// One confirmed answer as handed to grow-loop: selected labels, the verbatim note, and any code-generated follow-up note.
export const decisionText = (labels, text, followup = '') =>
  [labels.length && '你选：' + labels.join('；'), text && '你的原话：' + text, followup]
    .filter(Boolean)
    .join('\n');

function activeRephraseChildren(nodes) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const children = new Map();
  for (const n of nodes) {
    if (!n.rephrases) continue;
    const parent = byId.get(n.rephrases);
    if (!parent || !canRephrase(parent)) continue;
    let list = children.get(n.rephrases);
    if (!list) children.set(n.rephrases, (list = []));
    list.push(n);
  }
  return children;
}

const compareNodeOrder = (a, b) => a.round - b.round || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function replacedQuestionIds(nodes) {
  const children = activeRephraseChildren(nodes);
  const hasConfirmedDescendant = (id, seen = new Set()) => {
    for (const child of children.get(id) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      if (isConfirmed(child) || hasConfirmedDescendant(child.id, seen)) return true;
    }
    return false;
  };
  const replaced = new Set();
  for (const n of nodes) {
    if (n.status !== 'answered' || !isReplaceableOnRephrase(n)) continue;
    const direct = children.get(n.id) ?? [];
    if (isUnclear(n.answer)) {
      if (direct.some(child => child.status === 'answered')) replaced.add(n.id);
    } else if (hasConfirmedDescendant(n.id)) {
      replaced.add(n.id);
    }
  }
  return replaced;
}

// Text-only choice intermediates that already received a follow-up `rephrases` question
// which has not yet been confirmed (e.g. pending or deferred via request-plan).
export function inFlightQuestionIds(nodes) {
  const replaced = replacedQuestionIds(nodes);
  const children = activeRephraseChildren(nodes);
  const result = new Set();
  for (const n of nodes) {
    if (
      !replaced.has(n.id) &&
      isConfirmed(n) &&
      !isUnclear(n.answer) &&
      isReplaceableOnRephrase(n) &&
      (children.get(n.id)?.length ?? 0) > 0
    ) {
      result.add(n.id);
    }
  }
  return result;
}

// Resolve all kept confirmed terminal follow-up nodes reachable from `startId` via active `rephrases` edges.
// Skips replaced nodes, unconfirmed nodes, and in-flight text-only intermediates that already have a follow-up.
function settledFollowups(startId, replaced, children) {
  const terminals = new Map();
  const seen = new Set([startId]);
  const walk = id => {
    for (const child of children.get(id) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      const inFlightIntermediate =
        isReplaceableOnRephrase(child) && (children.get(child.id)?.length ?? 0) > 0;
      if (replaced.has(child.id) || !isConfirmed(child) || inFlightIntermediate) {
        walk(child.id);
      } else {
        const before = terminals.size;
        walk(child.id);
        if (terminals.size === before) terminals.set(child.id, child);
      }
    }
  };
  walk(startId);
  return [...terminals.values()].sort(compareNodeOrder);
}

// Resolve all non-replaced terminal descendants (including deferred/unclear) reachable via active `rephrases` edges.
export function activeRephraseTerminals(nodes, startId) {
  const replaced = replacedQuestionIds(nodes);
  const children = activeRephraseChildren(nodes);
  const terminals = new Map();
  const seen = new Set([startId]);
  const walk = id => {
    for (const child of children.get(id) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      if (replaced.has(child.id)) {
        walk(child.id);
      } else {
        const before = terminals.size;
        walk(child.id);
        if (terminals.size === before) terminals.set(child.id, child);
      }
    }
  };
  walk(startId);
  return [...terminals.values()].sort(compareNodeOrder);
}

// Map kept confirmed option-bearing choice nodes refined via active rephrases chains to all terminal kept confirmed refinements.
export function supersededBy(nodes) {
  const replaced = replacedQuestionIds(nodes);
  const children = activeRephraseChildren(nodes);
  const result = new Map();
  for (const n of nodes) {
    if (replaced.has(n.id) || !isConfirmed(n) || !canRephrase(n) || !children.has(n.id)) continue;
    const terminals = settledFollowups(n.id, replaced, children);
    if (terminals.length) result.set(n.id, terminals);
  }
  return result;
}

// Map any node (whether replaced or kept-and-superseded) to its effective settled follow-up nodes.
export function effectiveFollowups(nodes) {
  const replaced = replacedQuestionIds(nodes);
  const children = activeRephraseChildren(nodes);
  const result = new Map();
  for (const n of nodes) {
    if (!children.has(n.id)) continue;
    if (!replaced.has(n.id) && (!isConfirmed(n) || !canRephrase(n))) continue;
    const terminals = settledFollowups(n.id, replaced, children);
    if (terminals.length) result.set(n.id, terminals);
  }
  return result;
}

// Submission closes a question. Only a settled answer can be a premise for new work.
export function decisionStates(nodes) {
  const replaced = replacedQuestionIds(nodes);
  const waiting = inFlightQuestionIds(nodes);
  return new Map(nodes.map(n => [n.id,
    n.status !== 'answered' ? n.status :
    replaced.has(n.id) ? 'replaced' :
    isUnclear(n.answer) ? 'unclear' :
    isDeferred(n.answer) ? 'deferred' :
    waiting.has(n.id) ? 'awaiting_followup' : 'confirmed'
  ]));
}

// Shared answer rules. A recommendation never changes this value.
export function selectionValid(node, answer) {
  if (!answer || !Array.isArray(answer.option_ids) || typeof answer.text !== 'string') return false;
  if (isDeferred(answer) && isUnclear(answer)) return false;
  const ids = answer.option_ids;
  if (!ids.every(id => typeof id === 'string') || new Set(ids).size !== ids.length) return false;
  if (node.input === 'text')
    return ids.length === 0 && (isUnresolved(answer) || answer.text.trim().length > 0);
  // A choice question may skip every option when none fits and take the user's own words instead.
  if (!ids.length)
    return (
      ['single_choice', 'multi_choice'].includes(node.input) &&
      (isUnresolved(answer) || answer.text.trim().length > 0)
    );
  if (ids.some(id => !node.options.some(option => option.id === id))) return false;
  if (node.input === 'single_choice') return ids.length === 1;
  return (
    node.input === 'multi_choice' &&
    (ids.length === 1 || !node.options.some(option => option.exclusive && ids.includes(option.id)))
  );
}

// Preserve the original encoding and append only the active unresolved flag.
export function recommendationBasis(tree, sourceIds, byId) {
  return JSON.stringify(
    sourceIds.map(id => {
      const answer = (byId ? byId.get(id) : tree.nodes.find(n => n.id === id))?.answer;
      return {
        id,
        answer: answer
          ? {
              option_ids: answer.option_ids,
              text: answer.text,
              ...(isDeferred(answer) ? { deferred: true } : {}),
              ...(isUnclear(answer) ? { unclear: true } : {})
            }
          : null
      };
    })
  );
}
