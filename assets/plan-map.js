// Inlined into the writer shell. Only read the canonical definitions; never duplicate their IDs or data-kind fields.
function createPlanMap() {
  const { work, requirements, criteria, index } = inspect();
  if (!work.length) return null;
  const layout = record.closest('.layout');
  const overview = record.querySelector('#overview');
  const nav = record.querySelector('.tabs');
  const text = el => (el?.textContent ?? '').trim().replace(/\s+/g, ' ');
  const title = el => text(el.querySelector('h2,h3,h4,h5,h6,th,td,summary')) || text(el);
  const field = (el, name) => [...el.querySelectorAll('[data-field="' + name + '"]')]
    .find(x => x.closest('[data-kind]') === el);
  const targets = (item, key) => split(item.dataset[key]).map(id => index.get(id)).filter(Boolean);
  const unique = list => [...new Set(list)];
  const questions = nodes().filter(el => el.dataset.kind === 'question');
  const constraints = nodes().filter(el => el.dataset.kind === 'constraint' && el.dataset.global === 'true');
  const owners = new Map(requirements.map(req => [req, []]));
  const checks = new Map(requirements.map(req => [req, []]));
  for (const c of criteria) for (const r of targets(c, 'requirements')) checks.get(r)?.push(c);
  for (const item of work) {
    const linked = targets(item, 'criteria').flatMap(c => targets(c, 'requirements'));
    for (const r of unique([...targets(item, 'requirements'), ...linked])) owners.get(r)?.push(item);
  }

  function element(tag, cls, content) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (content) el.textContent = content;
    return el;
  }
  function button(label, cls, action) {
    const b = element('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', action);
    return b;
  }
  function link(target, label = title(target)) {
    const a = element('a', 'map-link', label);
    a.href = '#' + encodeURIComponent(target.id);
    return a;
  }
  // These are projections only. Keep complete definitions for export and printing.
  const firstLine = value => value.split(/(?<=[。！？])|\n/u)[0].trim();
  const resultOf = t => {
    const meta = [...t.querySelectorAll('.work-meta')].find(p => text(p.querySelector('strong')) === '做完能看到');
    return text(meta).replace(/^做完能看到\s*/, '') || firstLine(sourceText(field(t, 'goal')));
  };
  const preparations = work.flatMap(task => [...task.querySelectorAll('[data-field="check"]')]
    .filter(node => node.closest('[data-kind]') === task).map(node => ({ task, label: text(node) })));
  const questionText = item => {
    const copy = item.cloneNode(true);
    copy.querySelector('[data-field="origin"]')?.remove();
    return text(copy);
  };
  function preparationList(items) {
    return items.map(({ task, label }) => {
      const row = link(task, label);
      row.classList.add('map-preparation');
      row.prepend(element('small', '', '任务 ' + (task.dataset.number || work.indexOf(task) + 1)));
      return row;
    });
  }
  // Only declared edges have direction. A shared task, similar names and document order imply none.
  const development = work.map(item => ({
    id: item.id, name: title(item), owner: item, tasks: [item], before: split(item.dataset.depends),
    caption: [item.dataset.number, text(field(item, 'status'))].filter(Boolean).join(' · '),
    body: resultOf(item)
  }));
  const business = requirements.map(r => ({
    id: r.id, name: title(r), owner: r, tasks: owners.get(r), before: split(r.dataset.flowAfter),
    caption: owners.get(r).length + ' 项开发任务', body: sourceText(r)
  }));
  const calls = [];
  for (const el of record.querySelectorAll('#plan [data-call], #plan code')) {
    const item = el.closest('[data-kind]');
    if (!item || !['work','phase'].includes(item.dataset.kind)) continue;
    const name = text(el);
    if (!name || el.parentElement.closest('[data-call]')) continue;
    if (!el.dataset.call && !/^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s+\/\S+$/i.test(name)) continue;
    calls.push({
      id: el.dataset.call || Symbol(), name, owner: item, tasks: [item],
      before: split(el.dataset.callAfter), caption: el.dataset.callState === 'existing' ? '现有调用' :
        el.dataset.callState === 'planned' ? '拟议调用' : '方案中提及',
      body: text(el.closest('p,li') ?? el)
    });
  }
  const views = [
    { name: '开发链路', items: development, edge: '前置任务', source: '打开开发项' },
    { name: '业务流程', items: business, edge: '前一环节', source: '打开需求原文' },
    { name: '接口链路', items: calls, edge: '上游调用', source: '打开关联开发项' }
  ];
  function arrange(items) {
    const byId = new Map(items.map(n => [n.id, n]));
    const incoming = new Map();
    let invalid = byId.size !== items.length;
    for (const n of items) {
      n.parents = unique(n.before).map(id => byId.get(id)).filter(Boolean);
      if (n.parents.length !== unique(n.before).length) invalid = true;
      n.children = [];
      incoming.set(n, n.parents.length);
    }
    for (const n of items) for (const p of n.parents) p.children.push(n);
    const rows = [];
    let ready = items.filter(n => !incoming.get(n));
    let total = 0;
    while (ready.length) {
      rows.push(ready);
      total += ready.length;
      const next = [];
      for (const n of ready) for (const c of n.children) {
        incoming.set(c, incoming.get(c) - 1);
        if (!incoming.get(c)) next.push(c);
      }
      ready = next;
    }
    if (invalid || total !== items.length) {
      for (const n of items) n.parents = n.children = [];
      return { rows: [items], warning: '有重复、缺失或循环引用，仅列出节点。' };
    }
    return { rows, warning: items.length > 1 && rows.length === 1 ? '未标注先后关系，各项独立展示。' : '' };
  }
  const map = element('section', 'plan-map');
  map.dataset.derived = 'true';
  map.setAttribute('aria-label', '需求地图');
  const bar = element('div', 'map-bar');
  const splitPane = element('div', 'map-split');
  const canvas = element('div', 'map-canvas');
  const plot = element('div', 'map-plot');
  const sheet = element('div', 'map-sheet');
  sheet.setAttribute('aria-live', 'polite');
  const hint = element('p', 'map-hint');
  canvas.append(plot);
  const chart = element('div', 'map-chart');
  chart.append(canvas, hint);
  splitPane.append(chart, sheet);
  map.append(bar, splitPane);
  const svgNS = 'http://www.w3.org/2000/svg';
  function symbol(shape) {
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.classList.add('map-symbol');
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', shape);
    svg.append(path);
    return svg;
  }
  const symbols = [
    'M9 3h6v5H9z M3 16h6v5H3z M15 16h6v5h-6z M12 8v4M6 16v-4h12v4',
    'M4 5h16v14H4z M4 10h16M10 10v9',
    'm7 7-5 5 5 5m10-10 5 5-5 5M14 3l-4 18'
  ];
  const wires = document.createElementNS(svgNS, 'svg');
  wires.classList.add('map-wires');
  wires.setAttribute('aria-hidden', 'true');
  let view, selected, buttons, lastFocus;
  function connect() {
    if (!map.isConnected || !plot.clientWidth) return;
    const positions = new Map();
    for (const [item, b] of buttons) positions.set(item, {
      x: b.offsetLeft + b.offsetWidth / 2, y: b.offsetTop, bottom: b.offsetTop + b.offsetHeight
    });
    const shapes = document.createDocumentFragment();
    for (const [item, dest] of positions) for (const parent of item.parents) {
      const from = positions.get(parent);
      const y = dest.y - 7;
      const path = document.createElementNS(svgNS, 'path');
      const mid = (from.bottom + y) / 2;
      // Bypass intermediate rows when a dependency skips a level.
      const route = item.level > parent.level + 1
        ? 'V' + (from.bottom + 12) + ' H10 V' + (y - 10) + ' H' + dest.x + ' V' + y
        : 'C' + from.x + ' ' + mid + ' ' + dest.x + ' ' + mid + ' ' + dest.x + ' ' + y;
      path.setAttribute('d', 'M' + from.x + ' ' + from.bottom + route + 'm-4 -4 l4 5 4 -5');
      if (selected === item || selected === parent) path.classList.add('direct');
      shapes.append(path);
    }
    wires.replaceChildren(shapes);
  }
  function group(name, items) {
    if (!items.length) return;
    const box = element('div', 'map-group');
    box.append(element('strong', '', name), ...items);
    sheet.append(box);
  }
  function overviewPane() {
    sheet.append(element('h2', '', '需求概览'),
      element('p', 'map-count', work.length + ' 项开发任务　' + criteria.length + ' 条验收标准'));
    for (const box of overview.querySelectorAll('.summary-box:not(.pending-box)'))
      group(text(box.querySelector('.label')), [element('p', '', text(box.querySelector('p')))]);
    for (const [name, items, anchor] of [['还没定的', questions, 'decisions'], ['必须保留', constraints, 'design']]) {
      if (!items.length) continue;
      const links = items.slice(0, 2).map(x => link(x, x.dataset.kind === 'question' ? questionText(x) : title(x)));
      if (items.length > 2) links.push(link(index.get(anchor), '查看全部 ' + items.length + ' 项'));
      group(name, links);
    }
    group('实施前核实 · ' + preparations.length + ' 项', preparationList(preparations.slice(0, 3))
      .concat(preparations.length > 3 ? [link(index.get('plan-view'), '查看全部核实事项')] : []));
    sheet.append(element('p', 'map-guide', '点一个节点，看相关任务和验收。'));
  }
  function detail(item) {
    sheet.append(button('← 返回概览', 'map-back', () => {
      choose(null);
      lastFocus?.focus({ preventScroll: true });
      if (matchMedia('(max-width: 800px)').matches) map.scrollIntoView();
    }), element('h2', '', item.name));
    const body = item.body.startsWith(item.name + '\n') ? item.body.slice(item.name.length).trim() : item.body;
    if (body && body !== item.name) {
      const description = element('p', 'map-body', body);
      if (body.length > 110) {
        const more = element('details', 'map-more');
        more.append(element('summary', '', '查看完整说明'), description);
        sheet.append(more);
      } else sheet.append(description);
    }
    sheet.append(link(item.owner, view.source + ' ↗'));
    const tasks = item.tasks;
    const related = (n) => button(n.name, 'map-related', () => {
      choose(n);
      buttons.get(n).scrollIntoView({block:'nearest', inline:'nearest'});
    });
    const scope = view === views[1] ? null : scopeFor(item.owner, { index, criteria });
    const effects = unique(tasks.flatMap(t => [...(field(t, 'effects')?.querySelectorAll('li') ?? [])].map(text)))
      .filter(s => s && s !== '无');
    group('需要你决定', unique(tasks.flatMap(t => targets(t, 'questions'))).map(x => link(x, questionText(x))));
    group('实施前核实', preparationList(preparations.filter(p => tasks.includes(p.task))));
    group('撤不回的动作', effects.map(s => element('p', '', s)));
    group(view.edge, item.parents.map(related));
    group(['后续任务', '下一环节', '下游调用'][views.indexOf(view)], item.children.map(related));
    if (view !== views[0]) group('开发任务', tasks.map(t => link(t)));
    if (scope) {
      group('需求依据', scope.requirements.map(r => link(r)));
      group('相关约束', scope.constraints.filter(Boolean).map(c => link(c)));
    }
    group('验收标准', (scope?.criteria ?? checks.get(item.owner)).filter(Boolean).map(c => link(c)));
  }
  function choose(item) {
    selected = item;
    for (const [n, b] of buttons) b.setAttribute('aria-pressed', String(item === n));
    sheet.replaceChildren();
    if (item) {
      lastFocus = buttons.get(item);
      detail(item);
    } else overviewPane();
    sheet.scrollTop = 0;
    connect();
    if (item && matchMedia('(max-width: 800px)').matches) sheet.scrollIntoView({block:'start'});
  }
  function render(v) {
    view = v;
    buttons = new Map();
    for (const [i, b] of [...bar.children].entries())
      b.setAttribute('aria-pressed', String(views[i] === v));
    const { rows, warning } = arrange(v.items);
    hint.textContent = warning || (v.items.length === 1 ? '点节点查看详情' :
      ['箭头表示开发依赖', '箭头表示业务先后', '箭头表示方案中的调用方向'][views.indexOf(v)]);
    plot.replaceChildren(wires);
    if (!v.items.length) {
      hint.textContent = '';
      const empty = element('div', 'map-empty');
      empty.append(element('p', '', v === views[2] ? '这份方案没有明确标注接口。' : '这份方案没有单列业务需求。'),
        link(index.get(v === views[2] ? 'plan-view' : 'design-view'), v === views[2] ? '查看开发清单' : '查看设计方案'));
      plot.append(empty);
    }
    rows.forEach((row, level) => {
      const line = element('div', 'map-level');
      if (rows.length === 1) line.classList.add('unlinked');
      row.forEach(item => {
        item.level = level;
        const b = button('', 'map-node', () => choose(item));
        const name = element('strong', '', item.name);
        b.title = item.name;
        const label = element('span', 'map-label');
        label.append(name);
        if (item.caption) {
          const caption = element('small', '', item.caption);
          if (v === views[0]) caption.dataset.loopTask = item.id;
          label.append(caption);
        }
        const glyph = item.children.length > 1 ? symbols[0] :
          item.parents.length > 1 ? 'M5 4v4q0 4 7 4t7-4V4M12 12v9m-4-4 4 4 4-4' :
          v === views[0] ? 'M5 3h10l4 4v14H5z M14 3v6h5M9 13h6M9 17h6' : symbols[views.indexOf(v)];
        b.append(symbol(glyph), label);
        if (item.tasks.some(t => t.dataset.questions?.trim()))
          b.append(element('span', 'map-pending', '待定'));
        line.append(b);
        buttons.set(item, b);
      });
      plot.append(line);
    });
    canvas.scrollTop = canvas.scrollLeft = 0;
    choose(null);
  }
  views.forEach((v, i) => {
    const control = button(v.name, '', () => render(v));
    control.prepend(symbol(symbols[i]));
    bar.append(control);
  });
  render(views[0]);
  const home = element('a', 'map-home', '需求地图');
  home.href = '#overview';
  const wrap = element('div', 'map-navigation');
  nav.before(wrap);
  wrap.append(home, nav);
  wrap.after(map);
  record.querySelector('.masthead span').prepend(symbol('M12 22Q11 10 20 5M12 17L5 10 M12 12Q10 2 22 2Q23 12 12 12 M11 18Q1 18 2 8Q11 8 11 18'));
  if ('ResizeObserver' in window) new ResizeObserver(connect).observe(plot);
  else window.addEventListener('resize', connect);
  return {
    createReader() {
      return createPlanReader({
        layout, overview, index, work, requirements, criteria, questions, constraints,
        owners, checks, calls, field, targets, text, title, unique, element, button, link, symbol,
        firstLine, resultOf, preparations, questionText,
        updateMap() {
          const captions = new Map();
          for (const item of development) {
            item.caption = [item.owner.dataset.number, text(field(item.owner, 'status'))].filter(Boolean).join(' · ');
            captions.set(item.id, item.caption);
          }
          for (const el of plot.querySelectorAll('[data-loop-task]')) el.textContent = captions.get(el.dataset.loopTask);
          requestAnimationFrame(connect);
        }
      });
    },
    show() {
      layout.classList.add('show-map');
      home.setAttribute('aria-current', 'page');
      for (const tab of tabs) {
        tab.setAttribute('aria-selected','false');
        tab.tabIndex = 0;
      }
      requestAnimationFrame(connect);
    },
    hide() {
      layout.classList.remove('show-map');
      home.removeAttribute('aria-current');
    }
  };
}
