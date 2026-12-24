import { createHash } from 'node:crypto';
import { effectiveFollowups, isConfirmed, inFlightQuestionIds, recommendationBasis, replacedQuestionIds } from '../assets/answers.mjs';
import { answerText } from '../assets/topics.mjs';

export const recommendationDigest = (tree, ids, byId) =>
  createHash('sha256').update(recommendationBasis(tree, ids, byId), 'utf8').digest('hex');

export function bindRecommendations(tree, nodes) {
  const byId = new Map(tree.nodes.map(n => [n.id, n]));
  for (const node of nodes)
    if (node.recommendation) {
      node.recommendation.source_digest = recommendationDigest(
        tree,
        node.recommendation.source_ids, byId
      );
    }
}

// One index per read. Never reuse it across revisions or edits to a source answer.
export function recommendationReader(tree) {
  let index;
  return node => {
    if (!node.recommendation) return null;
    index ??= {
      byId: new Map(tree.nodes.map(n => [n.id, n])),
      replaced: replacedQuestionIds(tree.nodes),
      waiting: inFlightQuestionIds(tree.nodes),
      followups: effectiveFollowups(tree.nodes)
    };
    return recommendationView(tree, node, index);
  };
}

export function recommendationView(tree, node, index) {
  const advice = node.recommendation;
  if (!advice) return null;
  if (!index) return recommendationReader(tree)(node);
  const { byId, replaced, waiting, followups } = index;
  const sources = advice.source_ids.map(id => byId.get(id));
  const sourceSet = new Set(advice.source_ids);
  const supersededSource = advice.source_ids.some(id => {
    const targets = followups.get(id) ?? [];
    if (targets.some(t => t.id !== node.id && !sourceSet.has(t.id))) return true;
    return replaced.has(id) && !targets.length && node.rephrases !== id;
  });
  const stale =
    sources.some(n => !isConfirmed(n) || waiting.has(n.id)) ||
    supersededSource ||
    (sources.length > 0 && advice.source_digest !== recommendationDigest(tree, advice.source_ids, byId));
  return {
    kind: 'ai_suggestion',
    not_confirmed_by_user: true,
    stale,
    option_ids: stale ? [] : advice.option_ids,
    reason: advice.reason,
    sources: sources.filter(Boolean).map(n => ({ id: n.id, round: n.round, answer: answerText(n) }))
  };
}
