import { decisionId, premiseId } from './render-chapter.mjs';

const escape = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const line = item => [item.title, item.reason].filter(Boolean).join(' ');

// Derive the visible card and its audit trail from the frozen choice, never writer prose.
export function ideasCard(tree) {
  const core = tree.core_ideas;
  if (!core) return '';
  if (!core.confirmed) {
    if (!core.proposed.length) return '';
    return '<section class="unconfirmed-ideas"><h3>AI 归纳，尚未确认</h3><ol>' +
      core.proposed.map(item => '<li>' + escape(line(item)) + '</li>').join('') + '</ol></section>';
  }
  if (!core.items.length) return '';
  const premiseIds = new Set((tree.premises ?? []).map(item => item.id));
  const entries = core.items.map(item => {
    const refs = item.sources.map(id => (premiseIds.has(id) ? premiseId(id) : decisionId(id)));
    const origin = refs.length ? 'data-sources="' + refs.join(' ') + '"' : 'data-origin="user"';
    return `<li data-kind="idea" id="idea-${item.id}" ${origin}><strong>${escape(item.title)}</strong> ${escape(item.reason)}</li>`;
  });
  const updates = [];
  for (const original of core.proposed) {
    const current = core.items.find(item => item.id === original.id);
    if (current && line(current) === line(original)) continue;
    const after = current ? escape(line(current)) : '从核心想法移除';
    const why = current ? '用户在确认时修改' : '用户移除，保留原答';
    updates.push(`<li data-kind="idea-change" id="change-${original.id}"><span data-field="from">${escape(line(original))}</span> → <span data-field="to">${after}</span>（<span data-field="why">${why}</span>）</li>`);
  }
  const history = updates.length ? '<details><summary>确认时的修改</summary><ul>' + updates.join('') + '</ul></details>' : '';
  return '<section data-kind="ideas" id="core-ideas" data-confirmed="true"><h3>核心想法</h3><ol>' +
    entries.join('') + '</ol>' + history + '</section>';
}
