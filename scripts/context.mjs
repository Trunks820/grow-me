import { fingerprint } from './document.mjs';
import { decisionStates, isUnclear, supersededBy } from '../assets/answers.mjs';
import { displayAnswer, chapterIdsByNode } from '../assets/topics.mjs';
import { recommendationReader } from './recommendations.mjs';

function rephraseIndex(tree) {
  const states = decisionStates(tree.nodes);
  const superseded = supersededBy(tree.nodes);
  return n => ({
    ...(n.rephrases ? { rephrases: n.rephrases } : {}),
    decision: states.get(n.id),
    ...(states.get(n.id) === 'replaced' ? { replaced: true } : {}),
    ...(superseded.has(n.id) ? { superseded_by: superseded.get(n.id).map(t => t.id) } : {})
  });
}

// Full submitted evidence, without the interviewer's recommendations, replies or summaries.
export function gapCheckContext(tree) {
  const rephraseMeta = rephraseIndex(tree);
  return {
    session_id: tree.session_id,
    revision: tree.revision,
    topic: tree.topic,
    ...(tree.premises?.length ? { premises: tree.premises } : {}),
    questions: tree.nodes.map(n => ({
      id: n.id,
      question: n.question,
      depends_on: n.depends_on,
      ...rephraseMeta(n),
      answer: n.answer,
      selected_options: n.options
        .filter(o => n.answer.option_ids.includes(o.id))
        .map(({ id, label }) => ({ id, label }))
    }))
  };
}

// One answered rephrase can replace a whole unclear question. Keep the original
// alternatives available for checking coverage, separate from submitted choices.
function unclearOptions(n) {
  if (n.input !== 'multi_choice' || n.status !== 'answered' || !isUnclear(n.answer)) return {};
  return { unclear_options: n.options.map(({ id, label }) => ({ id, label })) };
}

// A bounded projection, never a second decision record. Explicitly flag abridged answers.
export function interviewContext(tree) {
  const recommendation = recommendationReader(tree);
  const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);
  const chapterByNode = chapterIdsByNode(tree);
  const rephraseMeta = rephraseIndex(tree);
  return {
    source: {
      session_id: tree.session_id,
      schema_version: tree.schema_version,
      revision: tree.revision,
      digest: fingerprint(tree)
    },
    topic: tree.topic,
    ...(tree.premises?.length ? { premises: tree.premises } : {}),
    current_round: tree.current_round,
    decision_index: tree.nodes.map(n => ({
      id: n.id,
      round: n.round,
      status: n.status,
      depends_on: n.depends_on,
      chapter_id: chapterByNode.get(n.id),
      ...rephraseMeta(n)
    })),
    earlier_decisions: tree.nodes
      .filter(n => n.round < tree.current_round)
      .map(n => {
        const answer = displayAnswer(n);
        return {
          id: n.id,
          question: clip(n.question, 60),
          question_abridged: n.question.length > 60,
          summary: clip(answer, 160),
          abridged: answer.length > 160,
          ...unclearOptions(n),
          ...rephraseMeta(n)
        };
      }),
    recent_answers: tree.nodes
      .filter(n => n.round === tree.current_round)
      .map(n => ({
        id: n.id,
        question: n.question,
        rationale: n.rationale ?? null,
        status: n.status,
        depends_on: n.depends_on,
        chapter_id: chapterByNode.get(n.id),
        ...rephraseMeta(n),
        answer: n.answer,
        ...unclearOptions(n),
        selected_options: n.options.filter(o => n.answer?.option_ids.includes(o.id)),
        recommendation: recommendation(n)
      })),
    review_ids: tree.nodes.filter(n => n.status === 'needs_review').map(n => n.id),
    next_action:
      tree.status === 'complete'
        ? 'document'
        : tree.nodes.some(n => n.status === 'needs_review')
          ? 'review'
          : tree.nodes.every(n => n.status === 'answered')
            ? 'questions_or_offer'
            : 'wait_for_human'
  };
}
