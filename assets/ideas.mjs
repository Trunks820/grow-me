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
    const premises = new Map((tree.premises ?? []).map(p => [p.id, p]));
    const result = tree.core_ideas.proposed.map(item => {
      const basis = JSON.stringify([item.title, item.reason, item.sources.map(id =>
        nodes.has(id) ? [id, nodes.get(id).answer] : ['premise:' + id, premises.get(id) ?? null]
      )]);
      const old = previous.get(item.id);
      // Only reuse an edit if its proposal and every source are unchanged.
      if (old?.basis === basis) return { ...old, item: { ...old.item, sources: item.sources } };
      return { item: { ...item }, basis, changed: Boolean(old), previous: old?.item, removed: old?.removed };
    });
    return result.concat(prior.filter(r => r?.item?.id?.startsWith('user-')));
  }

  function showSources(row, section) {
    const nodes = row.item.sources.map(id => current.nodes.find(n => n.id === id)).filter(Boolean);
    const premises = row.item.sources.map(id => (current.premises ?? []).find(p => p.id === id)).filter(Boolean);
    if (!nodes.length && !premises.length) {
      section.append(el('small', '你补充的想法'));
      return;
    }
    const details = el('details');
    const number = n => current.nodes.indexOf(n) + 1;
    const labels = [
      ...(nodes.length ? ['第 ' + nodes.map(number).join('、') + ' 题'] : []),
      ...(premises.length ? ['开场前提 ' + premises.length + ' 条'] : [])
    ];
    details.append(el('summary', '理由与原话 · ' + labels.join(' · ')));
    if (row.item.reason) details.append(el('p', row.item.reason));
    for (const p of premises) {
      details.append(el('p', '开场前提：' + p.title));
      if (p.detail) details.append(el('blockquote', p.detail));
    }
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
          if (!row.item.sources.length && row.item.reason) section.append(el('p', row.item.reason));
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
    open(tree, onSave) {
      if (sheet.open || pending) return;
      current = tree;
      save = onSave;
      revision = tree.revision;
      rows = restore(tree);
      editing = rows.find(row => row.draft);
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

export function createPremisesSheet({ el, button }) {
  const bar = document.querySelector('#premises-bar');
  const trigger = document.querySelector('#premises-trigger');
  const sheet = document.querySelector('#premises-sheet');
  const list = sheet.querySelector('ol');
  const hint = sheet.querySelector('.ideas-hint');
  const add = sheet.querySelector('.premises-add');
  const done = sheet.querySelector('.premises-done');
  const close = sheet.querySelector('.premises-close');
  let current = null, editable = false, onSave = null, editing = null, pending = false, seenPremises = false;

  function summaryText(items) {
    const first = items[0]?.title ?? '';
    const short = [...first].length > 18 ? [...first].slice(0, 18).join('') + '…' : first;
    return `开场前提（${items.length}）· ${short}${items.length > 1 ? ' 等' : ''} · ${editable ? '核对/修改' : '查看'}`;
  }

  async function commit(nextItems, expectedRevision) {
    if (pending || !onSave) return;
    pending = true;
    sheet.inert = true;
    try {
      const ok = await onSave(nextItems, expectedRevision);
      if (ok) editing = null;
      else if (editing) editing.saveError = true;
    } finally {
      pending = false;
      sheet.inert = false;
      if (sheet.open) redraw();
    }
  }

  function editor(stateEdit, section) {
    const form = el('form');
    const stale = current && current.revision !== stateEdit.baseRevision;
    const locked = !editable;
    if (locked) {
      form.append(el('div', '当前状态已不可修改前提（如已进入查漏或已保存）；以下保留你刚输入的内容，可复制后点取消。', 'idea-change'));
    } else if (stale) {
      const notice = el('div', '其他页面或会话已更新访谈状态，未覆盖对方修改；已保留你刚输入的内容。', 'idea-change');
      const latestItem = (current?.premises ?? []).find(p => p.id === stateEdit.id);
      if (!stateEdit.isNew && !latestItem) {
        notice.append(el('p', '这条前提在最新版本中已被移除；确认按最新版继续则会重新添回。'));
      } else if (latestItem && (latestItem.title !== stateEdit.original?.title || (latestItem.detail ?? '') !== (stateEdit.original?.detail ?? ''))) {
        notice.append(el('p', '最新版本内容：' + latestItem.title + (latestItem.detail ? ' — ' + latestItem.detail : '')));
      }
      notice.append(button('已核对最新版，继续编辑', () => {
        stateEdit.baseRevision = current.revision;
        stateEdit.original = latestItem ? { ...latestItem } : null;
        stateEdit.saveError = false;
        redraw();
      }));
      form.append(notice);
    } else if (stateEdit.saveError) {
      form.append(el('div', '上次保存失败，已保留你刚输入的内容，请重试或取消。', 'idea-change'));
    }
    const titleLabel = el('label', '前提结论');
    const titleField = el('textarea');
    titleField.maxLength = 200;
    titleField.rows = 2;
    titleField.required = true;
    titleField.readOnly = locked;
    titleField.value = stateEdit.draft.title;
    titleField.oninput = () => {
      stateEdit.draft.title = titleField.value;
      titleField.setCustomValidity('');
    };
    titleLabel.append(titleField);

    const detailLabel = el('label', '补充说明（可选）');
    const detailField = el('textarea');
    detailField.maxLength = 2000;
    detailField.rows = 3;
    detailField.readOnly = locked;
    detailField.value = stateEdit.draft.detail;
    detailField.oninput = () => {
      stateEdit.draft.detail = detailField.value;
    };
    detailLabel.append(detailField);

    const cancel = button('取消', () => {
      editing = null;
      redraw();
    });
    const saveBtn = el('button', '保存', 'primary');
    saveBtn.type = 'submit';
    saveBtn.disabled = locked || stale;
    form.append(titleLabel, detailLabel, cancel, saveBtn);
    form.onsubmit = event => {
      event.preventDefault();
      if (locked || current?.revision !== stateEdit.baseRevision) {
        redraw();
        return;
      }
      const title = stateEdit.draft.title.trim();
      if (!title) {
        titleField.setCustomValidity('请写下这条前提');
        titleField.reportValidity();
        return;
      }
      const detail = stateEdit.draft.detail.trim();
      const nextItem = { id: stateEdit.id, title, ...(detail ? { detail } : {}) };
      const existing = (current?.premises ?? []).map(p => ({ ...p }));
      const existsInLatest = existing.some(p => p.id === stateEdit.id);
      const nextItems = existsInLatest
        ? existing.map(p => (p.id === stateEdit.id ? nextItem : p))
        : [...existing, nextItem];
      commit(nextItems, stateEdit.baseRevision);
    };
    section.append(form);
    queueMicrotask(() => {
      if (sheet.open && !locked && !stale) titleField.focus();
    });
  }

  function redraw() {
    const items = current?.premises ?? [];
    list.replaceChildren();
    hint.textContent = editable
      ? '开场前已定好的规矩和边界会保留进最终方案；不对可以直接修改、移除或补充。'
      : '以下开场前已定前提已随访谈一并保存。';
    add.hidden = !editable || Boolean(editing) || items.length >= 12;
    done.hidden = Boolean(editing);

    const editMissingFromServer = Boolean(editing && !editing.isNew && !items.some(p => p.id === editing.id));
    const displayItems = editing && (editing.isNew || editMissingFromServer)
      ? [...items, { id: editing.id, title: editing.draft.title, detail: editing.draft.detail }]
      : items;
    if (!displayItems.length) {
      const empty = el('li');
      empty.append(el('span', '—', 'idea-number'), el('div', '当前没有已登记的开场前提。'));
      list.append(empty);
      return;
    }
    displayItems.forEach((item, i) => {
      const li = el('li');
      li.value = i + 1;
      li.append(el('span', String(i + 1).padStart(2, '0'), 'idea-number'));
      const section = el('div');
      const controls = el('div', '', 'idea-actions');
      if (editing && editing.id === item.id) {
        editor(editing, section);
      } else {
        section.append(el('h3', item.title));
        if (item.detail) section.append(el('p', item.detail));
        if (editable && !editing) {
          const baseRevision = current.revision;
          controls.append(
            button('修改', () => {
              editing = {
                id: item.id,
                isNew: false,
                baseRevision,
                original: { ...item },
                draft: { title: item.title, detail: item.detail ?? '' },
                saveError: false
              };
              redraw();
            }),
            button('移除', () => {
              const nextItems = items.filter(p => p.id !== item.id);
              commit(nextItems, baseRevision);
            })
          );
        }
      }
      if (editing) controls.hidden = true;
      li.append(section, controls);
      list.append(li);
    });
  }

  trigger.addEventListener('click', () => {
    if (sheet.open || !current) return;
    editing = null;
    redraw();
    sheet.showModal();
  });
  add.addEventListener('click', () => {
    if (!editable || editing || (current?.premises?.length ?? 0) >= 12) return;
    editing = {
      id: 'user-premise-' + crypto.randomUUID().slice(0, 8),
      isNew: true,
      baseRevision: current.revision,
      original: null,
      draft: { title: '', detail: '' },
      saveError: false
    };
    redraw();
  });
  close.addEventListener('click', () => sheet.close());
  done.addEventListener('click', () => sheet.close());

  return {
    sync(tree, options = {}) {
      const previousSession = current?.session_id;
      const previousRevision = current?.revision;
      const previousEditable = editable;
      current = tree;
      editable = Boolean(options.editable);
      onSave = options.onSave ?? null;
      if (previousSession && tree?.session_id !== previousSession) {
        editing = null;
        seenPremises = false;
      }
      const items = tree?.premises ?? [];
      if (editing?.isNew) {
        const serverItem = items.find(p => p.id === editing.id);
        if (serverItem) {
          if (serverItem.title === editing.draft.title.trim() && (serverItem.detail ?? '') === editing.draft.detail.trim()) {
            editing = null;
          } else {
            // Keep editing.original as null so conflict notice renders latest serverItem until user confirms rebase.
            editing.isNew = false;
          }
        }
      }
      if (items.length) seenPremises = true;
      bar.hidden = !items.length && !(seenPremises && editable);
      if (items.length) {
        trigger.textContent = summaryText(items);
        trigger.title = items.map(p => p.title).join('；');
      } else if (seenPremises && editable) {
        trigger.textContent = '开场前提（0）· 添加';
        trigger.title = '重新添加开场前已定前提';
      }
      if (sheet.open) {
        if (!editing) {
          if (!items.length && !editable) sheet.close();
          else redraw();
        } else if (tree?.revision !== previousRevision || editable !== previousEditable) {
          redraw();
        }
      }
    }
  };
}
