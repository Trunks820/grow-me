import { displayAnswer } from './topics.mjs';

export function createIdeaSheet({ el, button }) {
  const sheet = document.querySelector('#ideas-sheet');
  const list = sheet.querySelector('ol');
  const hint = sheet.querySelector('.ideas-hint');
  const footer = sheet.querySelector('footer');
  const add = sheet.querySelector('.idea-add');
  const local = id => 'grow-me:ideas:' + id;
  let current, rows, save, editing, revision, pending = false;

  // Focusing happens before the on-screen keyboard finishes shrinking the sheet.
  // Recheck only on resize so normal scrolling during editing stays under user control.
  const scroller = sheet.querySelector('.ideas-scroll');
  new ResizeObserver(() => {
    const field = sheet.querySelector('textarea:focus');
    if (!field) return;
    const target = field.form.offsetHeight <= scroller.clientHeight ? field.form : field;
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
  }).observe(scroller);

  function highlight() {
    const ids = new Set();
    if (sheet.open) for (const details of list.querySelectorAll('details[open]')) {
      for (const id of rows[details.closest('li').value - 1].item.sources) ids.add(id);
    }
    for (const node of document.querySelectorAll('.tree-node'))
      node.classList.toggle('idea-source', ids.has(node.dataset.nodeId));
  }

  function remember() {
    try {
      localStorage.setItem(local(current.session_id), JSON.stringify({ revision, rows }));
    } catch {
      hint.textContent = '浏览器无法保存草稿，请在本页完成确认。';
    }
  }

  function restore(tree) {
    let prior = [];
    try {
      const saved = JSON.parse(localStorage.getItem(local(tree.session_id)));
      if (saved && saved.revision <= tree.revision && Array.isArray(saved.rows)) prior = saved.rows;
    } catch {}
    const previous = new Map(prior.filter(r => r?.item?.id).map(r => [r.item.id, r]));
    const nodes = new Map(tree.nodes.map(n => [n.id, n]));
    const result = tree.core_ideas.proposed.map(item => {
      const basis = JSON.stringify([item.title, item.reason, item.sources.map(id => [id, nodes.get(id).answer])]);
      const old = previous.get(item.id);
      // Only reuse an edit if its proposal and every source are unchanged.
      if (old?.basis === basis) return { ...old, item: { ...old.item, sources: item.sources } };
      return { item: { ...item }, basis, changed: Boolean(old), previous: old?.item, removed: old?.removed };
    });
    return result.concat(prior.filter(r => r?.item?.id?.startsWith('user-')));
  }

  function showSources(row, section) {
    const nodes = row.item.sources.map(id => current.nodes.find(n => n.id === id));
    if (!nodes.length) {
      section.append(el('small', '你补充的想法'));
      return;
    }
    const details = el('details');
    const number = n => current.nodes.indexOf(n) + 1;
    details.append(el('summary', '看第 ' + nodes.map(number).join('、') + ' 题的原话'));
    for (const n of nodes) {
      const q = el('p', number(n) + '. ' + n.question);
      details.append(q, el('blockquote', displayAnswer(n)));
    }
    details.ontoggle = highlight;
    section.append(details);
  }

  function editor(row, section) {
    const form = el('form');
    const fields = {};
    for (const [key, name, limit] of [['title', '结论', 2000], ['reason', '理由', 4000]]) {
      const label = el('label', name);
      const field = el('textarea');
      fields[key] = field;
      field.maxLength = limit;
      field.rows = key === 'title' ? 2 : 3;
      field.required = key === 'title';
      field.value = row.draft[key];
      field.oninput = () => {
        row.draft[key] = field.value;
        field.setCustomValidity('');
        remember();
      };
      label.append(field);
      form.append(label);
    }
    const cancel = button('取消', () => {
      if (!row.item.title) rows.splice(rows.indexOf(row), 1);
      delete row.draft;
      editing = null;
      redraw(row);
    });
    const done = el('button', '改好了', 'primary');
    done.type = 'submit';
    form.append(cancel, done);
    form.onsubmit = event => {
      event.preventDefault();
      if (!fields.title.value.trim()) {
        fields.title.setCustomValidity('请写下这条想法');
        fields.title.reportValidity();
        return;
      }
      Object.assign(row.item, row.draft);
      delete row.draft;
      row.changed = false;
      editing = null;
      redraw(row);
    };
    section.append(form);
  }

  function redraw(focus) {
    list.replaceChildren();
    footer.hidden = add.hidden = Boolean(editing);
    hint.textContent = '可以逐条修改或移除，原回答会保留。';
    delete skip.dataset.warned;
    skip.textContent = '不确认，先出方案';
    let target;
    rows.forEach((row, i) => {
      const li = el('li');
      li.value = i + 1;
      li.append(el('span', String(i + 1).padStart(2, '0'), 'idea-number'));
      const section = el('div');
      const controls = el('div', '', 'idea-actions');
      if (row.removed) {
        li.classList.add('is-removed');
        section.append(el('s', row.item.title));
        controls.append(button('撤销移除', () => {
          row.removed = false;
          redraw(row);
        }));
      } else {
        if (row.changed) {
          const diff = el('div', '来源或归纳有变化，请核对这一条。', 'idea-change');
          if (row.previous) diff.append(el('p', '之前的内容：' + row.previous.title + ' ' + row.previous.reason));
          section.append(diff);
        }
        if (editing === row) editor(row, section);
        else {
          section.append(el('h3', row.item.title));
          if (row.item.reason) section.append(el('p', row.item.reason));
          if (row.changed) controls.append(button('核对无误', () => {
            row.changed = false;
            redraw(row);
          }));
          controls.append(button('修改', () => {
            editing = row;
            row.draft = { title: row.item.title, reason: row.item.reason };
            redraw(row);
          }), button('移除', () => {
            row.removed = true;
            redraw(row);
          }));
        }
        showSources(row, section);
      }
      if (editing) controls.hidden = true;
      li.append(section, controls);
      list.append(li);
      if (focus === row) target = li.querySelector('textarea, .idea-actions button');
    });
    const confirm = sheet.querySelector('.idea-confirm');
    confirm.disabled = rows.some(row => row.changed && !row.removed);
    confirm.textContent = rows.every(row => row.removed) ? '不保留，保存方案' : '全部确认并保存';
    highlight();
    remember();
    if (focus) (target ?? add).focus();
  }

  add.onclick = () => {
    const item = { id: 'user-' + crypto.randomUUID(), title: '', reason: '', sources: [] };
    editing = { item, draft: { title: '', reason: '' } };
    rows.push(editing);
    redraw(editing);
  };

  async function submit(confirmed) {
    if (pending || editing) return;
    pending = true;
    sheet.inert = true;
    const items = rows.filter(r => !r.removed).map(r => r.item);
    try {
      await save(confirmed ? { confirm_ideas: true, items } : {});
    } finally {
      pending = false;
      sheet.inert = false;
      if (sheet.open) hint.textContent = '未能保存，已保留修改。请检查连接后重试。';
    }
  }
  sheet.querySelector('.idea-confirm').onclick = () => submit(true);
  const skip = sheet.querySelector('.idea-skip');
  skip.onclick = () => {
    const modified = rows.some(({ item, removed }) => {
      const base = current.core_ideas.proposed.find(p => p.id === item.id);
      return removed || !base || base.title !== item.title || base.reason !== item.reason;
    });
    if (modified && !skip.dataset.warned) {
      hint.textContent = '这会放弃面板里的改动，只按之前提交的回答出方案。';
      skip.textContent = '放弃改动，先出方案';
      skip.dataset.warned = 'true';
      return;
    }
    submit(false);
  };
  sheet.querySelector('.ideas-close').onclick = () => sheet.close();
  sheet.onclose = highlight;

  return {
    highlight,
    open(tree, onSave, onCheck) {
      if (sheet.open || pending) return;
      current = tree;
      save = onSave;
      revision = tree.revision;
      rows = restore(tree);
      editing = rows.find(row => row.draft);
      const check = sheet.querySelector('.idea-check');
      check.hidden = !onCheck;
      check.onclick = onCheck;
      redraw();
      sheet.showModal();
      scroller.scrollTop = 0;
      if (editing) list.querySelector('textarea').focus();
    },
    sync(tree, offered) {
      if (sheet.open && (!offered || tree.revision !== revision || tree.session_id !== current.session_id)) sheet.close();
      if (tree.status === 'complete') {
        try { localStorage.removeItem(local(tree.session_id)); } catch {}
      }
    }
  };
}
