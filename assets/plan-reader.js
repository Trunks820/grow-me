// Browser-only projection. Original sections retain their IDs, print layout and task-package inputs.
function createPlanReader({
  layout, overview, index, work, requirements, criteria, questions, constraints,
  owners, checks, calls, field, targets, text, title, unique, element, button, link, symbol,
  firstLine, resultOf, preparations, questionText, updateMap
}) {
  const reverse = items => new Map(items.map(item => [item, []]));
  const dependents = reverse(work), affected = reverse(questions), testers = reverse(criteria);
  const prerequisites = new Map(), pending = new Map(), endpoints = reverse(work);
  const titles = new Map(), labels = new Map();
  const statusLabels = {
    planned: '还没开始', 'in-progress': '进行中', implemented: '已实现', verified: '已验收',
    unverified: '还没验', passed: '通过', failed: '没通过', blocked: '卡住了', stale: '要重验'
  };
  const progressLabels = {
    needs_fill: '待补充开工信息',
    ...statusLabels, developing: '开发中', verifying: '验证中', reviewing: '审查中', repair: '返工中',
    waiting: '等你确认', ready: '待提交', committed: '已提交', external: '外部完成', stopped: '已终止',
    removed: '已移出', evidence: '待补证', human: '待人验', revised: '按修订版通过', unknown: '待核对'
  };
  const live = new Map();
  for (const t of work) {
    prerequisites.set(t, unique(targets(t, 'depends')));
    pending.set(t, unique(targets(t, 'questions')));
    for (const p of prerequisites.get(t)) dependents.get(p)?.push(t);
    for (const q of pending.get(t)) affected.get(q)?.push(t);
    for (const c of targets(t, 'criteria')) testers.get(c)?.push(t);
  }
  if (work.length === 1) {
    const only = work[0];
    const assigned = new Set(pending.get(only));
    for (const q of questions) {
      if (assigned.has(q)) continue;
      pending.get(only).push(q);
      affected.get(q)?.push(only);
    }
  }
  for (const c of criteria) {
    if (c.dataset.final !== 'true') continue;
    testers.set(c, finalOwners(c, work, index));
  }
  for (const call of calls) endpoints.get(call.owner)?.push(call);
  for (const item of [...work, ...criteria]) labels.set(item, statusLabels[statusOf(item)] || text(field(item, 'status')) || '状态未注明');

  const name = item => {
    if (item.dataset.kind === 'question') return questionText(item);
    if (!titles.has(item)) titles.set(item, item.dataset.kind === 'idea' ?
      text(item.querySelector('strong')) || title(item) : title(item));
    return titles.get(item);
  };
  const p = value => element('p', '', value);
  const badge = (value, warn) => element('span', warn ? 'flag warm' : 'flag', value);
  const reference = (item, label = name(item)) => link(item, label + ' ↗');
  function group(parent, heading, children, cls = '') {
    const parts = children.filter(Boolean);
    if (!parts.length) return;
    const box = element('section', cls);
    box.append(element('h3', '', heading), ...parts);
    parent.append(box);
  }
  function refs(parent, heading, items, cls) {
    group(parent, heading, unique(items.filter(Boolean)).map(item => reference(item)), cls);
  }
  function pendingBox(parent, items) {
    if (items.length) group(parent, '需要你决定 · ' + items.length + ' 项',
      items.map(q => reference(q, questionText(q))), 'notice');
  }
  function statusSummary(items) {
    const counts = new Map();
    for (const item of items) counts.set(labels.get(item), (counts.get(labels.get(item)) || 0) + 1);
    const unit = items === work ? ' 项' : ' 条';
    return [...counts].map(([label, count]) => count + unit + label).join('　');
  }
  const position = text(overview.querySelector('.summary-box p'));
  const next = text(overview.querySelector('.summary-box:nth-child(2) p'));
  const chapters = [...record.querySelectorAll('#design .chapter[id]')];
  const ideas = [...record.querySelectorAll('#design [data-kind="idea"]')];
  const rules = nodes().filter(item => item.dataset.kind === 'constraint' && item.id);
  const sections = unique([...chapters, ...requirements, ...rules, ...ideas, ...questions]);
  const views = [
    { id: 'design-view', name: '设计方案', items: sections, source: '方案全文' },
    { id: 'plan-view', name: '开发清单', items: work, source: '任务原文' },
    { id: 'acceptance-view', name: '验收标准', items: criteria, source: '完整表格' }
  ];
  const important = work.filter(t => pending.get(t).length);
  const first = work.filter(t => !prerequisites.get(t).length);
  const designGroup = x => {
    if (x.classList.contains('chapter')) return '方案章节';
    if (x.dataset.kind === 'requirement' && x.dataset.scenario?.trim()) return x.dataset.scenario.trim();
    return { requirement: '业务规则', constraint: '必须保留', idea: '核心想法', question: '还没定的' }[x.dataset.kind];
  };
  function scenario(c) {
    if (c.dataset.scenario?.trim()) return c.dataset.scenario.trim();
    const sources = targets(c, 'requirements');
    const chapter = sources[0]?.closest('.chapter');
    if (chapter && sources.every(r => r.closest('.chapter') === chapter)) return name(chapter);
    if (sources.length === 1 && checks.get(sources[0])?.length > 1) return name(sources[0]);
    return c.dataset.final === 'true' ? '完整业务验收' : '功能验收';
  }
  // Preview the first readable line. Full content (including commands and transcripts) stays in the source.
  function excerpt(el, skip = '') {
    if (!el) return '';
    const copy = el.cloneNode(true);
    copy.querySelectorAll('details,button,script,style,[data-package-ui]' + (skip ? ',' + skip : '')).forEach(child => child.remove());
    return text(copy);
  }
  const descriptions = new Map();
  for (const x of sections) {
    const lead = x.querySelector('.chapter-conclusion') || x.querySelector('p') || x;
    if (x.dataset.kind !== 'question') descriptions.set(x, firstLine(excerpt(lead, 'h2,h3,h4,h5,h6')));
  }
  for (const t of work) {
    const before = prerequisites.get(t);
    descriptions.set(t, before.length ? '先完成 ' + before.map(x => '第 ' + (x.dataset.number || work.indexOf(x) + 1) + ' 项').join('、') : '无前置任务');
  }
  for (const c of criteria) descriptions.set(c, excerpt(c.cells?.[2], '[data-field="evidence"]') || excerpt(c, 'h2,h3,h4,[data-field="status"]'));
  const flagged = x => ['failed','blocked','stale','evidence','waiting','repair','needs_fill'].includes(live.get(x) || statusOf(x));
  function statusBadge(x) {
    const mark = badge(labels.get(x), flagged(x));
    mark.dataset.loopStatus = live.get(x) || '';
    return mark;
  }
  const leadIcons = {
    chapter:'M4 4h7q1 0 1 2v14q0-2-2-2H4z M20 4h-7q-1 0-1 2v14q0-2 2-2h6z',
    requirement:'M5 4h14v16H5z M8 12l3 3 5-6',
    idea:'M9 18h6m-5 3h4 M9 15q0-2-2-4a6 6 0 1 1 10 0q-2 2-2 4z',
    constraint:'M12 2l8 4v6q0 6-8 10-8-4-8-10V6z M8 11l3 3 5-6',
    question:'M12 3a9 9 0 1 0 .01 0 M9 9a3 3 0 1 1 4 3q-1 0-1 2m0 3h.1'
  };

  function overviewFor(v, rail) {
    const [design, plan] = views;
    const intro = (label, heading, summary) => {
      rail.append(element('small','kicker',label), element('h2','',heading));
      if (summary) rail.append(p(summary));
    };
    if (v === design) {
      const lead = ideas[0]?.querySelector('strong') || chapters[0]?.querySelector('.chapter-conclusion');
      const summary = firstLine(text(lead)) || (constraints.length === 1 ? name(constraints[0]) : '');
      intro('方案要点', summary || '本次改动', next);
      pendingBox(rail, questions);
      if (!lead && constraints.length === 1) {
        group(rail, '必须保留', [reference(constraints[0], descriptions.get(constraints[0]) || name(constraints[0]))]);
      } else refs(rail, '必须保留', constraints.slice(0, 3));
      group(rail, '涉及的改动', [reference(index.get('plan-view'), '查看 ' + work.length + ' 项开发任务')]);
    } else if (v === plan) {
      const count = first.length;
      intro('开发顺序', count > 1 ? count + ' 项没有前置依赖' : count ? '从「' + name(first[0]) + '」开始' : '核对任务依赖', next);
      const fork = work.find(t => dependents.get(t).length > 1);
      if (fork) {
        const parallel = dependents.get(fork).filter(t => prerequisites.get(t).length === 1);
        if (parallel.length > 1) refs(rail, '「' + name(fork) + '」完成后可分别开展', parallel);
      }
      pendingBox(rail, questions);
      refs(rail, '受待定事项影响', important);
      group(rail, '实施前核实', preparations.map(({task,label}) => reference(task, label)));
      group(rail, '验收准备', [reference(index.get('acceptance-view'), '查看 ' + criteria.length + ' 条验收标准')]);
    } else {
      intro('验收进度', statusSummary(criteria), position);
      const failures = criteria.filter(flagged);
      const human = criteria.filter(c => c.dataset.checker === 'human' &&
        !['passed','revised'].includes(live.get(c) || statusOf(c)));
      refs(rail, '需要关注', failures.slice(0, 5), 'notice');
      refs(rail, '需要人工验收 · ' + human.length + ' 条', human.slice(0, 4));
      pendingBox(rail, questions);
      refs(rail, '必须保留', constraints.slice(0, 2));
      rail.append(element('p','helper','点一条验收项，核对操作、预期结果和证据。'));
    }
  }

  function fold(parent, label, children) {
    if (!children.length) return;
    const details = element('details', 'reader-fold');
    details.append(element('summary', '', label), ...children);
    parent.append(details);
  }
  // Recreate only reading elements. Never copy identifiers, task metadata or controls.
  function point(node) {
    const value = text(node);
    const lead = text(node.querySelector(':scope > strong:first-child'));
    if (lead && value.startsWith(lead) && value.length > 65) {
      const item = element('details', 'point-more');
      item.append(element('summary', '', lead), p(value.slice(lead.length).replace(/^[：: ]+/, '')));
      return item;
    }
    return p(value);
  }
  function points(nodes, ordered = false) {
    const list = element(ordered ? 'ol' : 'ul', 'reading-points');
    for (const node of nodes) {
      const row = element('li');
      row.append(point(node));
      list.append(row);
    }
    return list;
  }
  function readDesign(x, rail) {
    const root = x.querySelector('.writer-explanation') || x;
    const lead = root.querySelector('.chapter-conclusion') || root.querySelector(':scope > p');
    if (lead && text(lead) !== name(x)) {
      rail.append(element('p', 'decision-lead', firstLine(text(lead))));
      if (text(lead) !== firstLine(text(lead))) fold(rail, '完整结论', [p(text(lead))]);
    }
    let heading = '', rows = [];
    const flush = () => {
      if (heading && /为什么|依据|取舍|技术|背景|原因/.test(heading)) fold(rail, heading, rows);
      else if (heading) group(rail, heading, rows);
      else rail.append(...rows);
      rows = [];
    };
    for (const child of root.children) {
      if (child === lead || child.matches('script,style,button,[hidden],.interview,[data-interview-transcript]')) continue;
      if (child.matches('h2,h3,h4,h5,h6')) {
        flush();
        heading = text(child) === name(x) ? '' : text(child);
      } else if (child.matches('ol,ul')) {
        rows.push(points(child.children, child.matches('ol')));
      } else if (child.matches('details')) {
        const summary = child.querySelector('summary');
        const body = sourceText(child).split('\n').filter(line => line !== text(summary));
        const holder = element('div');
        fold(holder, text(summary) || '详细说明', body.map(p));
        rows.push(holder);
      } else if (child.matches('p')) rows.push(point(child));
      else if (text(child)) rows.push(...sourceText(child).split('\n').map(p));
    }
    flush();
    if (!lead && !root.children.length && text(root) !== name(x)) rail.append(p(text(root)));
  }
  function readWork(x, rail) {
    const goal = field(x, 'goal');
    const outcome = resultOf(x);
    if (outcome) group(rail, '做完能看到', [p(outcome)], 'greenbox');
    pendingBox(rail, pending.get(x));
    group(rail, '实施前核实', preparations.filter(entry => entry.task === x).map(entry => p(entry.label)), 'preflight');
    if (!goal) return;
    const tasks = [...goal.querySelectorAll(':scope > ul > li, :scope > ol > li')];
    if (tasks.length) group(rail, '这次要做', [points(tasks)]);
    const copy = goal.cloneNode(true);
    copy.querySelectorAll(':scope > ul, :scope > ol, [data-field="check"]').forEach(n => n.remove());
    const lines = sourceText(copy).split('\n').filter(line => line && line !== outcome && line !== '技术细节');
    if (lines.length) {
      if (!tasks.length && lines.join('').length < 100) group(rail, '这次要做', lines.map(p));
      else fold(rail, '技术细节与实现范围', lines.map(p));
    }
  }
  function detailFor(x, rail) {
    const kind = x.dataset.kind;
    const head = element('div','across');
    head.append(element('h2','',name(x)));
    if (labels.has(x)) head.append(statusBadge(x));
    rail.append(head);
    if (kind === 'criterion') {
      const cells = x.cells;
      const setup = targets(x, 'setup');
      group(rail, '准备条件', setup.map(s => p(excerpt(s))));
      const steps = cells?.[1]?.querySelector(':scope > ol');
      if (steps) {
        const copy = cells[1].cloneNode(true);
        copy.querySelectorAll(':scope > ol').forEach(n => n.remove());
        const intro = excerpt(copy);
        group(rail, '怎么做', [...(intro ? [p(intro)] : []), ...[...cells[1].querySelectorAll(':scope > ol')].map(list => points(list.children, true))]);
      } else if (excerpt(cells?.[1])) group(rail, '怎么做', [p(excerpt(cells[1]))]);
      if (descriptions.get(x)) group(rail, '应该看到', [p(descriptions.get(x))], 'greenbox');
      const evidence = [...x.querySelectorAll('[data-field="evidence"]')].map(el => p(text(el)));
      if (x.dataset.checker === 'human') evidence.unshift(p('由人工确认。'));
      group(rail, '验收证据', evidence);
      const details = [...setup, x].flatMap(el => [...el.querySelectorAll('details')]);
      if (details.length) fold(rail, '技术验证与取证', details.map(el => p(sourceText(el))));
      const tasks = testers.get(x);
      pendingBox(rail, unique(tasks.flatMap(t => pending.get(t))));
      refs(rail, '相关开发任务', tasks);
      refs(rail, '需求依据', targets(x, 'requirements'));
    } else if (kind === 'work' || kind === 'phase') {
      const scope = scopeFor(x, { index, criteria });
      readWork(x, rail);
      const effects = [...(field(x, 'effects')?.querySelectorAll('li') || [])].map(text).filter(s => s && s !== '无');
      group(rail, '撤不回的动作', effects.map(p), 'notice');
      const calls = endpoints.get(x);
      refs(rail, '必须保留', scope.constraints.filter(Boolean));
      fold(rail, '接口与调用 · ' + calls.length, calls.map(c => {
        const row = element('div','kv');
        row.append(element('small','',c.caption), element('code','',c.name));
        return row;
      }));
      refs(rail, '前置任务', scope.dependencies);
      refs(rail, '后续任务', dependents.get(x));
      fold(rail, '关联需求 · ' + scope.requirements.length, scope.requirements.map(r => reference(r)));
      fold(rail, '验收标准 · ' + scope.criteria.length, scope.criteria.map(c => reference(c)));
      const make = element('button', 'primary', '查看并复制任务包');
      make.type = 'button';
      make.dataset.package = x.id;
      rail.append(make);
    } else {
      if (kind === 'question') rail.append(p(text(field(x, 'origin')) || '待确认'));
      else readDesign(x, rail);
      const reqs = kind === 'requirement' ? [x] : [...x.querySelectorAll('[data-kind="requirement"]')];
      if (kind === 'question') refs(rail, '影响的任务', affected.get(x));
      else {
        const items = reqs.flatMap(r => owners.get(r) || []);
        pendingBox(rail, unique(items.flatMap(t => pending.get(t))));
        fold(rail, '怎么落地', unique(items).map(t => reference(t)));
        fold(rail, '怎么判断做对了', unique(reqs.flatMap(r => checks.get(r) || [])).map(c => reference(c)));
      }
    }
  }

  const lookup = new Map();
  for (const v of views) {
    v.panel = index.get(v.id);
    v.container = element('div','desk');
    v.container.dataset.derived = 'true';
    v.rows = new Map();
    const groups = new Map();
    for (const item of v.items) {
      const key = v === views[0] ? designGroup(item) : v === views[2] ? scenario(item) : '';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    const header = element('header');
    const summary = element('div','toolbar4');
    const count = v === views[0] ? (chapters.length ? chapters.length + ' 章 · ' : '') + requirements.length + ' 条需求' :
      v === views[1] ? work.length + ' 项任务 · ' + statusSummary(work) :
      groups.size + ' 组场景 · ' + criteria.length + ' 条验收';
    summary.append(element('h2','',v.name), element('small','',count));
    v.count = summary.lastChild;
    v.sync = element('small', 'loop-sync');
    v.sync.hidden = true;
    if (v !== views[0]) summary.append(v.sync);
    const actions = element('div','toolbar4');
    if (v === views[0] && questions.length) actions.append(reference(questions[0], questions.length + ' 项待确认'));
    if (v === views[1] && important.length) actions.append(reference(important[0], '定位有待定项的任务'));
    v.switcher = button(v.source, 'reader-switch', () => {
      if (v.raw) open(v.id, v.current, true);
      else showSource(v, true);
      v.container.scrollIntoView({block:'start'});
    });
    if (v.items.length) actions.append(v.switcher);
    header.append(summary, actions);
    v.split = element('div','split4');
    v.list = element('div', v === views[1] ? 'list4' : 'list4 checks');
    v.rail = element('div','rail4');
    v.rail.setAttribute('aria-live','polite');
    v.rail.tabIndex = -1;
    let number = 0;
    for (const [key, groupItems] of groups) {
      if (key) v.list.append(element('div','group-title',key));
      for (const x of groupItems) {
        number++;
        const row = link(x, '');
        row.className = 'step';
        const mark = element('span','marker');
        if (v === views[0]) mark.append(symbol(leadIcons[x.dataset.kind] || leadIcons.chapter));
        else mark.textContent = String(x.dataset.number || number).padStart(2, '0');
        const body = element('span','body4');
        body.append(element('b','',name(x)));
        const detail = descriptions.get(x);
        if (detail && detail !== name(x)) body.append(element('span','muteline',detail));
        row.append(mark, body);
        const awaiting = pending.get(x)?.length || x.dataset.kind === 'question' ||
          owners.get(x)?.some(t => pending.get(t).length);
        if (awaiting && x.dataset.kind !== 'question') row.append(badge('有待定项', true));
        if (labels.has(x) && !(awaiting && statusOf(x) === 'planned')) row.append(statusBadge(x));
        row.append(element('span','chev','›'));
        v.list.append(row);
        v.rows.set(x, row);
      }
    }
    v.split.append(v.list, v.rail);
    v.container.append(header, v.split);
    lookup.set(v.id, v);
  }

  function showSource(v, raw) {
    closePackage();
    v.raw = raw;
    v.panel.classList.toggle('reading-summary', !raw);
    layout.classList.toggle('reading-raw', raw);
    v.split.hidden = raw;
    v.switcher.textContent = raw ? '返回概览' : v.source;
  }
  function open(panelId, target, compact = false) {
    const v = lookup.get(panelId);
    if (!v) return null;
    const x = v.rows.has(target) ? target : null;
    // Legacy single-item pages rely on inline package controls.
    const singleLegacyWork = v === views[1] && !work[0]?.querySelector('[data-field="goal"] ul,[data-field="check"]');
    const raw = !v.rows.size || (target && target !== v.panel && !x) ||
      (!compact && (v === views[2] || singleLegacyWork) && v.rows.size === 1);
    if (raw && v.current) v.rows.get(v.current).removeAttribute('aria-current');
    if (raw) v.current = x;
    showSource(v, Boolean(raw));
    if (raw) return null;
    if (v.current) v.rows.get(v.current).removeAttribute('aria-current');
    v.current = x;
    v.rail.replaceChildren();
    if (!x) {
      overviewFor(v, v.rail);
      v.list.scrollTop = 0;
    } else {
      const row = v.rows.get(x);
      row.setAttribute('aria-current', 'true');
      const tools = element('div','nav4');
      tools.append(link(v.panel, '← 返回概览'), button('查看原文 ↗', '', () => {
        showSource(v, true);
        x.scrollIntoView({block:'start'});
      }));
      v.rail.append(tools);
      detailFor(x, v.rail);
      const top = row.getBoundingClientRect().top - v.list.getBoundingClientRect().top;
      if (top < 0 || top + row.offsetHeight > v.list.clientHeight)
        v.list.scrollTop += top - v.list.clientHeight / 3;
    }
    v.rail.scrollTop = 0;
    return x && matchMedia('(max-width: 800px)').matches ? v.rail : record;
  }
  // Reuse the export controls, including fingerprint refresh and clipboard fallback.
  const preview = index.get('package-preview');
  const modal = element('dialog', 'reader-package');
  modal.setAttribute('aria-label', '任务包预览');
  modal.append(button('关闭', 'reader-close', () => modal.close()));
  document.body.append(modal);
  function closePackage() {
    if (modal.open) modal.close();
    if (preview.parentNode === modal) index.get('record-info').before(preview);
    preview.hidden = true;
  }
  modal.addEventListener('close', () => {
    if (!modal.open && preview.parentNode === modal) closePackage();
  });
  function showPackage() {
    if (!modal.showModal) return;
    modal.append(preview);
    modal.showModal();
  }
  for (const v of views) {
    v.panel.prepend(v.container);
    v.panel.classList.add('reader-panel');
  }
  layout.classList.add('with-reader');
  watchLoopProgress(record.dataset.loopKey, data => {
    for (const [v, entries] of [[views[1], data.work], [views[2], data.checks]]) {
      for (const entry of entries) {
        if (!Array.isArray(entry)) continue;
        const [id, phase, detail] = entry;
        const code = v === views[1] && phase === 'planned' && detail === 'needs_fill' ? detail : phase;
        const x = index.get(id);
        if (!v.rows.has(x) || typeof code !== 'string' || !Object.hasOwn(progressLabels, code)) continue;
        if (live.get(x) === code || (!live.has(x) && code === 'human' && ['passed','failed'].includes(statusOf(x)))) continue;
        live.set(x, code);
        labels.set(x, progressLabels[code]);
        // Keep the original machine status for validation and package export.
        const source = field(x, 'status');
        if (source?.hasAttribute('data-status')) source.textContent = labels.get(x);
        const row = v.rows.get(x);
        const mark = row.querySelector('[data-loop-status]');
        if (mark) mark.replaceWith(statusBadge(x));
        else if (code !== 'planned') row.querySelector('.chev').before(statusBadge(x));
        if (v.current === x) v.rail.querySelector('[data-loop-status]')?.replaceWith(statusBadge(x));
      }
      v.count.textContent = statusSummary(v.items);
      v.lastSync = new Date(data.updated).toLocaleString('zh-CN', {month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'});
      v.sync.textContent = 'Loop 同步于 ' + v.lastSync;
      v.sync.hidden = false;
      if (v === views[2] && !v.current && !v.raw && v.rail.childElementCount) {
        const scroll = v.rail.scrollTop;
        v.rail.replaceChildren();
        overviewFor(v, v.rail);
        v.rail.scrollTop = scroll;
      }
    }
    updateMap();
  }, connected => {
    for (const v of views.slice(1)) {
      v.sync.textContent = connected ? '上次同步 ' + v.lastSync + ' · 暂未连接' : '方案初始状态 · 未同步 Loop';
      v.sync.hidden = false;
    }
  });
  return { open, showPackage, closePackage };
}
