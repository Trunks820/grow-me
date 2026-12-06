import { primaryGraph, chapters, displayAnswer } from './topics.mjs';
import { isDeferred, isUnclear } from './answers.mjs';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const J = i => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const ease = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const easeOutBack = t => {
  const x = clamp(t, 0, 1);
  if (x === 0 || x === 1) return x;
  const c1 = 1.35,
    c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};
const trunkBaseWidth = round => 12 + 2.4 * Math.min(6, Math.max(1, round));
const trunkTaper = 1.7;
const taperWidth = (base, tip, t, power) => base + (tip - base) * Math.pow(t, power);
const MAX_CANVAS_HEIGHT = 0.9;
const flowerStroke = 0.55;
const fruitRadius = 9;
const fruitPaintRadius = fruitRadius + 1;
const flowers = [
  { x: -7.5, y: 5.5, offset: 3, petal: 2.6, opacity: 0.9 },
  { x: 7, y: 6.5, offset: 2.6, petal: 2.2, opacity: 0.85 },
  { x: 0, y: 0, offset: 4.9, petal: 4.2, opacity: 1 }
];
const petalAngles = [-90, -18, 54, 126, 198].map(a => (a * Math.PI) / 180);
const petalCenters = ({ x, y, offset }) =>
  petalAngles.map(a => [x + Math.cos(a) * offset, y + Math.sin(a) * offset]);
const flowerBounds = flowers.reduce((bounds, flower) => {
  const radius = flower.petal + flowerStroke / 2;
  for (const [x, y] of petalCenters(flower)) {
    bounds.left = Math.min(bounds.left, x - radius);
    bounds.right = Math.max(bounds.right, x + radius);
    bounds.top = Math.min(bounds.top, y - radius);
    bounds.bottom = Math.max(bounds.bottom, y + radius);
  }
  return bounds;
}, { left: 0, right: 0, top: 0, bottom: 0 });
const flowerWidth = flowerBounds.right - flowerBounds.left,
  flowerHeight = flowerBounds.bottom - flowerBounds.top;
function seedUpdate(h, str) {
  for (const c of str) {
    h ^= c.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h;
}
function seed(id) {
  return seedUpdate(2166136261, id) >>> 0;
}
function seedAvoid(prefixHash, trial) {
  let h = prefixHash;
  if (trial >= 100) {
    h ^= 48 + Math.floor(trial / 100);
    h = Math.imul(h, 16777619);
  }
  if (trial >= 10) {
    h ^= 48 + (Math.floor(trial / 10) % 10);
    h = Math.imul(h, 16777619);
  }
  h ^= 48 + (trial % 10);
  h = Math.imul(h, 16777619);
  h ^= 93; // ']'
  h = Math.imul(h, 16777619);
  return h >>> 0;
}
const point = (p, t) => {
  const u = 1 - t;
  return {
    x: u * u * p.px + 2 * u * t * p.cx + t * t * p.x,
    y: u * u * p.py + 2 * u * t * p.cy + t * t * p.y
  };
};
export function branchPoints(n) {
  const dx = n.x - n.px,
    dy = n.y - n.py,
    L = Math.hypot(dx, dy) || 1,
    nx = -dy / L,
    ny = dx / L,
    pts = new Array(17);
  for (let k = 0; k < 17; k++) {
    const t = k / 16,
      u = 1 - t,
      px = u * u * n.px + 2 * u * t * n.cx + t * t * n.x,
      py = u * u * n.py + 2 * u * t * n.cy + t * t * n.y,
      w = Math.sin(t * Math.PI) * (J(n.seed * 17 + k) - 0.5) * 2.2;
    pts[k] = [px + nx * w, py + ny * w];
  }
  return pts;
}
function taperedOutline(points, w0, w1, progress = 1, power = 1) {
  if (progress <= 0) return [];
  const f = clamp(progress, 0, 1),
    last = (points.length - 1) * f,
    floorLast = Math.floor(last),
    list = points.slice(0, floorLast + 1);
  const rem = last % 1;
  if (rem) {
    const a = points[floorLast],
      b = points[Math.ceil(last)];
    list.push([a[0] + (b[0] - a[0]) * rem, a[1] + (b[1] - a[1]) * rem]);
  }
  if (list.length < 2) list.push([list[0][0], list[0][1]]);
  const len = list.length,
    denom = len - 1,
    out = new Array(len * 2);
  for (let k = 0; k < len; k++) {
    const q = list[k],
      a = list[k + 1 < len ? k + 1 : denom],
      b = list[k > 0 ? k - 1 : 0],
      dx = a[0] - b[0],
      dy = a[1] - b[1],
      d = Math.hypot(dx, dy) || 1,
      w =
        (taperWidth(w0, w1, (k / denom) * f, power) / 2) *
        (1 + Math.sin(k * 2.3 + w0) * 0.12),
      ox = (dy / d) * w,
      oy = (dx / d) * w;
    out[k] = [q[0] - ox, q[1] + oy];
    out[len * 2 - 1 - k] = [q[0] + ox, q[1] - oy];
  }
  return out;
}
export function taper(points, w0, w1, progress = 1, power = 1) {
  const outline = taperedOutline(points, w0, w1, progress, power);
  const len = outline.length;
  if (!len) return '';
  let d = 'M' + outline[0][0].toFixed(2) + ' ' + outline[0][1].toFixed(2);
  for (let k = 0; k < len; k++) {
    const p = outline[k],
      a = outline[(k - 1 + len) % len],
      q = outline[(k + 1) % len],
      b = outline[(k + 2) % len];
    d +=
      'C' +
      (p[0] + (q[0] - a[0]) / 6).toFixed(2) +
      ' ' +
      (p[1] + (q[1] - a[1]) / 6).toFixed(2) +
      ' ' +
      (q[0] - (b[0] - p[0]) / 6).toFixed(2) +
      ' ' +
      (q[1] - (b[1] - p[1]) / 6).toFixed(2) +
      ' ' +
      q[0].toFixed(2) +
      ' ' +
      q[1].toFixed(2);
  }
  return d + 'Z';
}
function washCloudPath(n) {
  const rx = 26 + J(n.seed + 101) * 14,
    ry = 18 + J(n.seed + 102) * 12,
    cx = n.bloomX + n.side * 4,
    cy = n.bloomY + 2,
    cloud = new Array(8);
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4,
      scale = 0.72 + J(n.seed + 110 + k) * 0.42;
    cloud[k] = [cx + Math.cos(a) * rx * scale, cy + Math.sin(a) * ry * scale];
  }
  let d = `M${(cloud[7][0] + cloud[0][0]) / 2} ${(cloud[7][1] + cloud[0][1]) / 2}`;
  for (let k = 0; k < 8; k++) {
    const p = cloud[k],
      next = cloud[(k + 1) & 7];
    d += `Q${p[0]} ${p[1]} ${(p[0] + next[0]) / 2} ${(p[1] + next[1]) / 2}`;
  }
  return d + 'Z';
}
function curvedTwig(start, end, bend, width, tipWidth = 0.3) {
  const dx = end[0] - start[0],
    dy = end[1] - start[1],
    l = Math.hypot(dx, dy) || 1,
    p = {
      px: start[0],
      py: start[1],
      x: end[0],
      y: end[1],
      cx: (start[0] + end[0]) / 2 - (dy / l) * bend,
      cy: (start[1] + end[1]) / 2 + (dx / l) * bend
    };
  return {
    points: Array.from({ length: 9 }, (_, i) => {
      const q = point(p, i / 8);
      return [q.x, q.y];
    }),
    width,
    tipWidth
  };
}
export function branchTwigs(n, terminal) {
  const k = 11,
    side = J(n.seed + 5) < 0.5 ? 1 : -1,
    q = n.points[k],
    b = n.points[k + 1],
    a = Math.atan2(b[1] - q[1], b[0] - q[0]) + side * (0.5 + J(n.seed + k) * 0.5),
    length = 7 + J(n.seed * 3 + k) * 8;
  const result = [
    curvedTwig(
      q,
      [q[0] + Math.cos(a) * length, q[1] + Math.sin(a) * length - 3],
      side * (1.5 + J(n.seed + k) * 2),
      Math.max(1, n.width * 0.35),
      0.4
    )
  ];
  if (terminal) {
    const tip = n.points[16],
      previous = n.points[14],
      turn = J(n.seed + 9) < 0.5 ? -0.45 : 0.4,
      angle = Math.atan2(tip[1] - previous[1], tip[0] - previous[0]) + turn,
      length = 6 + J(n.seed) * 6;
    result.push(curvedTwig(
      tip,
      [tip[0] + Math.cos(angle) * length, tip[1] + Math.sin(angle) * length],
      turn * 3,
      1
    ));
  }
  return result;
}
export function layoutTree(tree) {
  const graph = primaryGraph(tree),
    ordered = [...graph].sort(
      (a, b) => a.node.round - b.node.round || a.depth - b.depth || a.index - b.index
    ),
    counts = new Map(),
    segment = new Map(),
    tops = new Map();
  let maxRound = 0;
  for (const { node } of graph) {
    counts.set(node.round, (counts.get(node.round) || 0) + 1);
    if (node.round > maxRound) maxRound = node.round;
  }
  let top = 695;
  const totalRounds = tree.current_round ?? maxRound;
  for (let r = 1; r <= totalRounds; r++) {
    segment.set(
      r,
      r === 1
        ? clamp(50 + 16 * (counts.get(r) || 0), 80, 170)
        : clamp(40 + 12 * (counts.get(r) || 0), 70, 130)
    );
    top -= segment.get(r);
    tops.set(r, top);
  }
  // Project the same Bezier construction into a growing, bounded crown. This
  // changes drawing proportions only; question counts, parents and seeds stay put.
  const stage = tops.size,
    stemHeight = 80 + 18 * Math.min(stage, 6),
    crownBudget = stage === 1 ? 360 : 260 + 420 * (1 - Math.exp(-(stage - 1) / 3));
  const xScale = 0.82 + 0.04 * Math.min(stage, 6),
    yScale = Math.min(1, crownBudget / (695 - top + 240));
  const projectX = x => 480 + (x - 480) * xScale,
    projectY = y => 885 - stemHeight + (y - 695) * yScale;
  const unprojectY = y =>
    y >= 885 - stemHeight
      ? 885 - ((885 - y) * 190) / stemHeight
      : 695 + (y - 885 + stemHeight) / yScale;
  const distance = (x, y) => Math.hypot(x * xScale, y * yScale);
  const treeSeed = seed(JSON.stringify([tree.session_id, '$trunk']));
  // A topic keeps its dependency branches. Let its supporting bough occupy the
  // otherwise empty bands before the next root-bearing round, rather than
  // growing a bare trunk above a cluster of first-round roots.
  const rootsByRound = new Map();
  for (const e of ordered)
    if (!e.parentId) {
      if (!rootsByRound.has(e.node.round)) rootsByRound.set(e.node.round, []);
      rootsByRound.get(e.node.round).push(e.node.id);
    }
  const rootRounds = [...rootsByRound.keys()],
    rootBands = new Map();
  rootRounds.forEach((r, i) =>
    rootBands.set(r, {
      top: tops.get((rootRounds[i + 1] ?? tops.size + 1) - 1),
      bottom: tops.get(r) + segment.get(r)
    })
  );
  const tx = y => 480 + 0.07 * (885 - y) + 16 * Math.sin((885 - y) / 150),
    positions = new Map(),
    placedX = [],
    placedY = [],
    rootCount = new Map(),
    kidCount = new Map();
  let side = J(treeSeed) < 0.5 ? 1 : -1;
  for (const entry of ordered) {
    const { node } = entry,
      r = node.round,
      s = seed(JSON.stringify([tree.session_id, node.id])),
      avoidPrefixHash = seedUpdate(
        2166136261,
        JSON.stringify([tree.session_id, node.id, 'avoid']).slice(0, -1) + ','
      ),
      parent = positions.get(entry.parentId),
      n = {
        id: node.id,
        round: r,
        rootId: entry.rootId,
        parentId: entry.parentId,
        depth: entry.depth,
        seed: s
      };
    n.roundDepth = parent?.round === r ? parent.roundDepth + 1 : 0;
    let k,
      baseAngle,
      loneTop = false;
    if (!parent) {
      side = -side;
      n.side = side;
      k = (rootCount.get(r) || 0) + 1;
      rootCount.set(r, k);
      loneTop = r > 1 && rootsByRound.get(r).length === 1 && r === rootRounds.at(-1);
      baseAngle = side > 0 ? -78 : -102;
      n.width = Math.max(5, 10.5 - 0.9 * r);
    } else {
      k = (kidCount.get(parent.id) || 0) + 1;
      kidCount.set(parent.id, k);
      n.side = parent.side;
      baseAngle = parent.angle + (k % 2 ? -1 : 1) * (16 + k * 3) * (parent.side > 0 ? 1 : -1) * -1;
      n.width = Math.max(1.6, parent.width * 0.45);
    }
    const bendFactor = (16 + J(s + 3) * 24) * n.side,
      liftFactor = 18 + J(s + 4) * 16;
    // Pre-compute invariant root-band values outside the trial loop.
    let rootPy, rootPx, rootBaseLen, rootBaseTilt;
    if (!parent) {
      const band = rootBands.get(r),
        size = rootsByRound.get(r).length,
        span = band.bottom - band.top,
        pad = Math.min(22, span * 0.2),
        step = (span - pad * 2) / Math.max(1, size - 1);
      rootPy =
        size === 1
          ? band.top + span * 0.45
          : band.bottom - pad - step * (k - 1) + (J(s + 77) - 0.5) * Math.min(10, step * 0.24);
      rootPx = tx(rootPy);
      const crownLevel = clamp((rootPy - top) / (695 - top), 0, 1),
        lengthScale =
          1 + Math.min(1, (stage - 1) / 4) * (-0.2 + 0.24 * Math.sin(Math.PI * crownLevel));
      rootBaseLen =
        clamp(100 + 20 * counts.get(r) - 6 * r, 130, 240) *
        (stage === 1 ? 0.78 : 1) *
        (loneTop ? 0.8 : 1) *
        lengthScale *
        (0.68 + 0.42 * crownLevel);
      rootBaseTilt = 20 + 36 * (1 - crownLevel);
    }
    // Keep the existing session/node seed and bounded Bezier variation. Reserve
    // space for the actual flower/leaf targets, rather than unadorned wood tips.
    let best,
      bestGap = -Infinity,
      bestClear = false;
    const attempts = 192,
      placedLen = placedX.length;
    for (let trial = 0; trial < attempts * 3; trial++) {
      const widerFork = trial >= attempts * 2;
      if (trial === attempts * 2 && (!parent || bestClear)) break;
      const branchTrial = trial % attempts;
      const candidateSeed = branchTrial ? seedAvoid(avoidPrefixHash, branchTrial) : s;
      const angleRange = parent ? (widerFork ? 46 : 26) : 22;
      const candidate = { angle: baseAngle + (J(candidateSeed) - 0.5) * angleRange };
      if (parent) {
        candidate.attachT = 0.7 + J(candidateSeed + 77) * 0.1;
        const p = point(parent, candidate.attachT);
        candidate.px = p.x;
        candidate.py = p.y;
        const length = Math.max(62, parent.length * (0.45 + J(candidateSeed + 9) * 0.25));
        candidate.length = widerFork ? length * (1 + J(candidateSeed + 66) * 0.3) : length;
      } else {
        candidate.py = rootPy;
        candidate.px = rootPx;
        candidate.length = rootBaseLen * (0.85 + J(candidateSeed + 50) * 0.3);
        if (!loneTop) {
          candidate.angle =
            (n.side > 0 ? -rootBaseTilt : -180 + rootBaseTilt) + (J(candidateSeed) - 0.5) * 16;
        }
      }
      const angle = (candidate.angle * Math.PI) / 180;
      candidate.x = candidate.px + Math.cos(angle) * candidate.length;
      candidate.y = candidate.py + Math.sin(angle) * candidate.length;
      candidate.cx = (candidate.px + candidate.x) / 2 + Math.sin(angle) * bendFactor;
      candidate.cy = (candidate.py + candidate.y) / 2 - liftFactor;
      // On crowded branches, retry a spot farther in from the tip.
      const flowerPosition = J(candidateSeed + 88),
        nearTip = trial < attempts;
      candidate.bloomT = nearTip
        ? 0.72 + flowerPosition * 0.18
        : 0.42 + flowerPosition * (widerFork ? 0.48 : 0.3);
      let bloom = point(candidate, candidate.bloomT);
      while (
        candidate.bloomT > 0.42 &&
        distance(bloom.x - candidate.x, bloom.y - candidate.y) < 16
      ) {
        candidate.bloomT = Math.max(0.42, candidate.bloomT - 0.025);
        bloom = point(candidate, candidate.bloomT);
      }
      candidate.bloomX = bloom.x;
      candidate.bloomY = bloom.y;
      let gap = Infinity,
        clear = true;
      for (let pi = 0; pi < placedLen; pi++) {
        const dx = Math.abs(placedX[pi] - bloom.x) * xScale,
          dy = Math.abs(placedY[pi] - bloom.y) * yScale;
        const dist = Math.hypot(dx, dy);
        if (dist < gap) gap = dist;
        if (dx < flowerWidth && dy < flowerHeight) clear = false;
      }
      // Reserve room for the entire cluster even while the question is a bud.
      if ((clear && !bestClear) || (clear === bestClear && gap > bestGap)) {
        best = candidate;
        bestGap = gap;
        bestClear = clear;
      }
      if (clear && gap >= 25) break;
    }
    Object.assign(n, best);
    if (!parent) {
      const u = 1 - (projectY(n.py) - projectY(top)) / (885 - projectY(top)),
        trunkWidth = taperWidth(trunkBaseWidth(stage), 0.85, u, trunkTaper);
      n.width = Math.min(n.width, Math.max(2.4, trunkWidth * 0.85));
    }
    positions.set(n.id, n);
    placedX.push(n.bloomX);
    placedY.push(n.bloomY);
  }
  const nodes = tree.nodes.map(n => positions.get(n.id));
  const hasChildren = new Set();
  for (const n of nodes) {
    if (n.parentId) hasChildren.add(n.parentId);
    for (const key of ['x', 'px', 'cx', 'bloomX']) n[key] = projectX(n[key]);
    for (const key of ['y', 'py', 'cy', 'bloomY']) n[key] = projectY(n[key]);
  }
  top = projectY(top);
  for (const [r, y] of tops) {
    tops.set(r, projectY(y));
    segment.set(r, segment.get(r) * yScale);
  }
  let xsMin = 418,
    xsMax = 542;
  for (const n of nodes) {
    if (n.x < xsMin) xsMin = n.x;
    if (n.px < xsMin) xsMin = n.px;
    if (n.x > xsMax) xsMax = n.x;
    if (n.px > xsMax) xsMax = n.px;
  }
  const offset = 500 - (xsMin + xsMax) / 2;
  for (const n of nodes) {
    n.x += offset;
    n.px += offset;
    n.cx += offset;
    n.bloomX += offset;
    n.points = branchPoints(n);
  }
  const edges = tree.nodes.flatMap(n =>
    (n.depends_on.length ? n.depends_on : [null]).map(from => ({
      from,
      to: n.id,
      primary: positions.get(n.id).parentId === from
    }))
  );
  const fruit = [],
    woodClearance = (x, y) => {
      let minD = Infinity;
      for (let ni = 0; ni < nodes.length; ni++) {
        const n = nodes[ni],
          pts = n.points,
          halfW = n.width / 2;
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i],
            b = pts[i + 1],
            dx = b[0] - a[0],
            dy = b[1] - a[1],
            t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1),
            d = Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) - halfW;
          if (d < minD) minD = d;
        }
      }
      return minD;
    };
  const nodeIndex = new Map(nodes.map((n, i) => [n.id, i]));
  for (const [index, c] of chapters(tree).entries()) {
    const tip = nodes
        .filter(n => n.rootId === c.id && !hasChildren.has(n.id))
        .sort(
          (a, b) => b.depth - a.depth || b.round - a.round || nodeIndex.get(b.id) - nodeIndex.get(a.id)
        )[0],
      stem = point(tip, 1);
    let best,
      bestScore = -Infinity,
      bestClear = false;
    outer: for (const dy of [18, 26, 34, 42, 50, 58, 66, 74, 82, 90, 98])
      for (const dx of [0, 6, -6, 12, -12, 20, -20, 28, -28]) {
        const x = stem.x + dx,
          y = stem.y + dy;
        let gap = Infinity,
          clear = true;
        for (let fi = 0; fi < fruit.length; fi++) {
          const f = fruit[fi],
            d = Math.hypot(f.x - x, f.y - y);
          if (d < gap) gap = d;
          if (d < 2 * fruitPaintRadius) clear = false;
        }
        for (let ni = 0; ni < nodes.length; ni++) {
          const n = nodes[ni],
            bdx = x - n.bloomX,
            bdy = y - n.bloomY,
            d = Math.hypot(bdx, bdy);
          if (d < gap) gap = d;
          if (
            clear &&
            bdx > flowerBounds.left - fruitPaintRadius &&
            bdx < flowerBounds.right + fruitPaintRadius &&
            bdy > flowerBounds.top - fruitPaintRadius &&
            bdy < flowerBounds.bottom + fruitPaintRadius
          )
            clear = false;
        }
        const clearance = woodClearance(x, y),
          score = Math.min(gap, clearance + 15);
        if ((clear && !bestClear) || (clear === bestClear && score > bestScore)) {
          best = { x, y };
          bestScore = score;
          bestClear = clear;
        }
        if (clear && gap >= 25 && clearance >= 10) break outer;
      }
    fruit.push({
      id: c.id,
      anchor: c.anchor,
      number: index + 1,
      nodeId: tip.id,
      ...best,
      stemX: stem.x - best.x,
      stemY: stem.y - best.y
    });
  }
  const maxDepthByRound = new Map();
  for (const n of nodes) {
    const prev = maxDepthByRound.get(n.round) ?? 0;
    if (n.roundDepth > prev) maxDepthByRound.set(n.round, n.roundDepth);
  }
  const rounds = Array.from(tops, ([round, y]) => ({
    round,
    top: y,
    bottom: y + segment.get(round),
    height: segment.get(round),
    duration: 1100 + 200 * (maxDepthByRound.get(round) ?? 0)
  }));
  let minX = 0,
    maxX = 1000,
    minY = Math.min(0, top - 80),
    maxY = 910;
  for (const n of nodes) {
    if (n.x - 36 < minX) minX = n.x - 36;
    if (n.px - 24 < minX) minX = n.px - 24;
    if (n.x + 36 > maxX) maxX = n.x + 36;
    if (n.y - 40 < minY) minY = n.y - 40;
  }
  for (const f of fruit) {
    if (f.x - 14 < minX) minX = f.x - 14;
    if (f.x + 14 > maxX) maxX = f.x + 14;
    if (f.y + 24 > maxY) maxY = f.y + 24;
  }
  const layout = {
    nodes,
    edges,
    fruit,
    rounds,
    offset,
    top,
    treeSeed,
    projection: { xScale, yScale, stemHeight },
    tx: y => projectX(tx(unprojectY(y))) + offset,
    minX,
    minY,
    width: maxX - minX,
    height: maxY - minY,
    segment,
    counts
  };
  layout.paintBounds = paintBounds(tree, layout, hasChildren);
  return layout;
}
// Centre the illustration while retaining the original minimum scale.
export function cameraFrame(tree, layout = layoutTree(tree)) {
  const b = layout.paintBounds,
    saved = tree.status === 'complete',
    width = saved ? Math.max(490, b.width + 64) : Math.max(820, b.width + 140),
    height = Math.max(saved ? 560 : 840, b.height / MAX_CANVAS_HEIGHT);
  return { x: b.x + (b.width - width) / 2, y: b.y + (b.height - height) / 2, width, height };
}
function paintBounds(tree, layout, hasChildren = new Set(layout.nodes.map(n => n.parentId))) {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  const addPt = (x, y) => {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    },
    addList = list => {
      for (let i = 0; i < list.length; i++) addPt(list[i][0], list[i][1]);
    },
    stroke = (list, w0, w1, power) => addList(taperedOutline(list, w0, w1, 1, power));
  const trunk = trunkGeometry(layout, tree.current_round, 1);
  stroke(trunk.points, trunk.baseWidth, trunk.tipWidth, trunkTaper);
  const bx = 480 + layout.offset,
    rootScale = trunkBaseWidth(tree.current_round) / 28;
  addPt(bx - 62 * rootScale, 886);
  addPt(bx + 58 * rootScale, 886);
  for (const t of trunk.twigs) stroke(t.points, t.width, t.tipWidth);
  for (const n of layout.nodes) {
    const terminal = !hasChildren.has(n.id);
    stroke(n.points, n.width, terminal ? 1 : n.width * 0.5);
    addPt(n.bloomX + flowerBounds.left, n.bloomY + flowerBounds.top);
    addPt(n.bloomX + flowerBounds.right, n.bloomY + flowerBounds.bottom);
    for (const t of branchTwigs(n, terminal)) stroke(t.points, t.width, t.tipWidth);
  }
  for (const f of layout.fruit) {
    addPt(f.x - fruitPaintRadius, f.y - fruitPaintRadius);
    addPt(f.x + fruitPaintRadius, f.y + fruitPaintRadius);
    addPt(f.x + f.stemX, f.y + f.stemY);
  }
  const x = minX - 2,
    y = minY - 2;
  return {
    x,
    y,
    width: maxX + 2 - x,
    height: maxY + 2 - y
  };
}
export function trunkGeometry(layout, round, maturity = 0, visibleTop = layout.top) {
  const g = clamp(maturity, 0, 1),
    apex = layout.top - 12;
  const top = visibleTop + (apex - visibleTop) * g,
    baseWidth = trunkBaseWidth(round),
    tipWidth = 0.85 - 0.3 * g;
  // Cache immutable per-layout trunk metadata (seed, sorted roots, bendStart) across frames.
  let meta = layout._trunkMeta;
  if (!meta) {
    let bendStart = layout.top + 54;
    const roots = [];
    for (const n of layout.nodes) {
      if (!n.parentId) {
        roots.push(n.py);
        if (n.py - 14 < bendStart) bendStart = n.py - 14;
      }
    }
    roots.sort((a, b) => b - a);
    meta = {
      bendStart,
      stops: [...roots, layout.top + 40],
      s: seed(JSON.stringify([layout.treeSeed, layout.nodes.map(n => n.id)]))
    };
    layout._trunkMeta = meta;
  }
  const { bendStart, stops, s } = meta;
  const center = y => {
    const t = clamp((bendStart - y) / (bendStart - apex), 0, 1);
    return layout.tx(y) + g * (Math.sin(t * Math.PI) * 8 - t * 6);
  };
  const points = new Array(33);
  for (let k = 0; k < 33; k++) {
    const y = 885 - ((885 - top) * k) / 32;
    points[k] = [center(y) + (J(k + 900) - 0.5) * 2.5, y];
  }
  const twigs = [-1, 1].map((side, k) => {
    const y = top + (k === 0 ? 32 : 19),
      x = center(y),
      endY = top + (k === 0 ? 6 : -5),
      endX = x + side * (18 + J(s + k) * 12);
    return { ...curvedTwig([x, y], [endX, endY], side * 4, k === 0 ? 1.8 : 1.1, 0.2), progress: 1 };
  });
  // Decorative shoots on bare stretches of the leader, so a lone late topic
  // does not stand on an empty pole. They carry no question.
  let side = J(s + 5) < 0.5 ? 1 : -1;
  for (let i = 0; i < stops.length - 1; i++) {
    const gap = stops[i] - stops[i + 1];
    if (gap < 46) continue;
    const count = Math.floor(gap / 38);
    for (let j = 1; j <= count; j++) {
      const y = stops[i] - (gap * j) / (count + 1);
      if (y < top) continue;
      const x = center(y),
        l = 24 + J(s + 30 + i * 7 + j) * 18;
      side = -side;
      twigs.push({
        ...curvedTwig([x, y], [x + side * l * 0.8, y - l * 0.75], side * 3, 2.4, 0.3),
        progress: 1
      });
    }
  }
  return { points, top, baseWidth, tipWidth, twigs };
}
export function replayFrame(layout, elapsed) {
  let start = 0;
  for (const band of layout.rounds) {
    if (elapsed < start + band.duration) {
      const local = elapsed - start;
      return {
        round: band.round,
        local,
        top: band.bottom - band.height * ease(local / 550),
        maturity: 0,
        fruitElapsed: -Infinity,
        playing: true,
        stage: 'round-' + band.round
      };
    }
    start += band.duration;
  }
  const tail = elapsed - start,
    end = 1400 + 1000 + Math.max(0, layout.fruit.length - 1) * 60;
  return {
    round: layout.rounds.at(-1).round,
    local: Infinity,
    top: layout.top,
    maturity: ease(tail / 1400),
    fruitElapsed: tail - 1400,
    playing: tail < end,
    stage: tail < 1400 ? 'finishing' : tail < end ? 'fruit' : 'complete'
  };
}
function growingLayout(from, to, progress) {
  if (!from || progress >= 1) return to;
  const mix = (a, b) => a + (b - a) * progress,
    previous = new Map(from.nodes.map(n => [n.id, n]));
  const nodes = to.nodes.map(n => {
    const old = previous.get(n.id);
    if (!old) return n;
    const result = { ...n };
    for (const key of ['x', 'y', 'px', 'py', 'cx', 'cy', 'bloomX', 'bloomY'])
      result[key] = mix(old[key], n[key]);
    result.points = branchPoints(result);
    return result;
  });
  const byId = new Map(nodes.map(n => [n.id, n]));
  for (const n of [...nodes].sort((a, b) => a.depth - b.depth))
    if (n.parentId) {
      const p = point(byId.get(n.parentId), n.attachT);
      const adjusted = {
        ...n,
        px: p.x,
        py: p.y,
        cx: n.cx + (p.x - n.px) / 2,
        cy: n.cy + (p.y - n.py) / 2
      };
      const bloom = point(adjusted, n.bloomT);
      Object.assign(adjusted, { bloomX: bloom.x, bloomY: bloom.y, points: branchPoints(adjusted) });
      byId.set(n.id, adjusted);
    }
  return {
    ...to,
    nodes: nodes.map(n => byId.get(n.id)),
    offset: mix(from.offset, to.offset),
    top: mix(from.top, to.top),
    tx: y => mix(from.tx(y), to.tx(y))
  };
}
function layoutFingerprint(tree) {
  let out = `${tree.session_id}|${tree.current_round}|${tree.status === 'complete' ? 1 : 0}`;
  for (const n of tree.nodes) {
    out += `;${n.id}:${n.round}:${n.depends_on.join(',')}`;
    if (n.chapter_id) out += `:${n.chapter_id}`;
    if (n.rephrases) out += `~${n.rephrases}`;
  }
  return out;
}
function rootsD(offset, visibleRound) {
  const bx = 480 + offset,
    rootScale = trunkBaseWidth(visibleRound) / 28;
  return `M${bx - 62 * rootScale} 886 Q${bx - 24 * rootScale} 883 ${bx - 9 * rootScale} 859 L${bx - 4 * rootScale} 875 Q${bx - 26 * rootScale} 885 ${bx - 62 * rootScale} 886Z M${bx + 58 * rootScale} 886 Q${bx + 22 * rootScale} 884 ${bx + 9 * rootScale} 863 L${bx + 5 * rootScale} 877 Q${bx + 24 * rootScale} 885 ${bx + 58 * rootScale} 886Z`;
}
const NS = 'http://www.w3.org/2000/svg',
  colors = ['#7fa392', '#c9a36a', '#8ea1b8', '#a7a886', '#c29a8c', '#86a4a4'],
  names = { pending: '待回答', answered: '已答', needs_review: '待复核', deferred: '待定', unclear: '没看懂' },
  symbols = {
    pending: 'tree-bud',
    answered: 'tree-flower',
    needs_review: 'tree-yellow-leaf',
    deferred: 'tree-deferred',
    unclear: 'tree-unclear'
  };
function svg(tag, attrs = {}, text) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
// Group-level watercolor filter: runs once for all washes instead of N times per frame.
// 2 octaves match the 8px Gaussian low-pass cutoff with identical visual softness and lower cost.
const defs = `<defs>
<filter id="wash" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency=".025" numOctaves="2" seed="7"/><feDisplacementMap in="SourceGraphic" scale="18"/><feGaussianBlur stdDeviation="8"/></filter>
<filter id="ink" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence baseFrequency=".6" numOctaves="1" seed="2"/><feDisplacementMap in="SourceGraphic" scale="1.3"/></filter>
<filter id="dry"><feTurbulence type="fractalNoise" baseFrequency=".7 .35" numOctaves="2" seed="5"/><feColorMatrix values="0 0 0 0 .95 0 0 0 0 .92 0 0 0 0 .86 0 0 0 -2 1.25"/><feComposite in2="SourceGraphic" operator="in"/></filter>
<g id="tree-bud"><path d="M0 -6.2 C3.4 -2.6 3.6 1.8 0 3.6 C-3.6 1.8 -3.4 -2.6 0 -6.2Z" fill="#2f2c26"/><path d="M0 3.4 L0 6" stroke="#2f2c26" stroke-width="1"/></g>
<g id="tree-flower">${flowers.map(flower => {
  const { x, y, petal, opacity } = flower;
  const petals = petalCenters(flower).map(([cx, cy]) =>
    `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${petal}" fill="#f7f2e8" stroke="#8b8270" stroke-width="${flowerStroke}" opacity="${opacity}"/>`
  );
  return petals.join('') + `<circle cx="${x}" cy="${y}" r="${(petal * 0.55).toFixed(2)}" fill="#c08a4a" opacity="${opacity}"/>`;
}).join('')}</g>
<g id="tree-yellow-leaf"><ellipse rx="9" ry="3.6" fill="#c9a25e" opacity=".75"/></g>
<g id="tree-deferred"><circle r="5.7" fill="#e5e8e4" stroke="#566d70" stroke-width="1"/>
<path d="M-1.5 -2.1v4.2m3 -4.2v4.2" fill="none" stroke="#566d70" stroke-width="1.2" stroke-linecap="round"/></g>
<g id="tree-unclear"><circle r="6" fill="#f7e3d2" stroke="#78452b" stroke-width="1"/>
<path d="M-2 -1.75c0 -2.15 4 -2.3 4 -.25C2 -.5 0 -.4 0 .8" fill="none" stroke="#78452b" stroke-width="1.45" stroke-linecap="round"/>
<circle cy="3" r=".8" fill="#78452b"/></g></defs>`;
export function createDecisionTree(
  container,
  { onNode = () => {}, onFruit = () => {}, onCameraChange = () => {} } = {}
) {
  const canvas = container.querySelector('#tree-canvas');
  canvas.innerHTML = defs;
  const washes = svg('g', {
      class: 'tree-washes',
      filter: 'url(#wash)',
      'aria-hidden': 'true',
      'pointer-events': 'none'
    }),
    wood = svg('g', {
      class: 'tree-wood',
      fill: '#2f2c26',
      filter: 'url(#ink)',
      'pointer-events': 'none',
      'aria-hidden': 'true'
    }),
    texture = svg('g', {
      fill: '#2f2c26',
      filter: 'url(#dry)',
      opacity: '.12',
      'pointer-events': 'none',
      'aria-hidden': 'true'
    }),
    tips = svg('g'),
    fruits = svg('g');
  canvas.append(washes, wood, texture, tips, fruits);

  // Persistent SVG layers avoid per-frame DOM teardown and allow O(1) idle/waiting frames.
  const trunkPath = svg('path', { class: 'tree-trunk' }),
    trunkTexPath = svg('path'),
    rootsPath = svg('path', { class: 'tree-roots' }),
    trunkTwigsLayer = svg('g'),
    branchesLayer = svg('g'),
    branchTwigsLayer = svg('g'),
    branchTexLayer = svg('g');
  wood.append(trunkPath, trunkTwigsLayer, rootsPath, branchesLayer, branchTwigsLayer);
  texture.append(trunkTexPath, branchTexLayer);

  const branchPool = new Map(),
    washPool = new Map(),
    trunkTwigPaths = [],
    views = new Map(),
    fruitViews = new Map(),
    reduced = matchMedia('(prefers-reduced-motion: reduce)'),
    tooltip = document.querySelector('#tip'),
    replayButton = container.querySelector('[data-tree-replay]');
  let tree,
    layout,
    lastLayoutKey = '',
    previousLayout,
    roundLayouts = null,
    settledCache = null,
    options = {},
    newRound = 0,
    growingAt = 0,
    frame = 0,
    zoom = 1,
    panX = 0,
    panY = 0,
    camFrame = 0,
    targetZoom = 1,
    targetPanX = 0,
    targetPanY = 0,
    velPanX = 0,
    velPanY = 0,
    panActive = false,
    lastStaticKey = '',
    lastTrunkKey = '',
    lastRootsD = '',
    lastTrunkD = '',
    lastTrunkTip = '',
    completionFrom = 0,
    completionTarget = 0,
    completionAt = 0,
    completionStartTop,
    lastTrunkTop,
    replayStarted = null,
    fruitingAt = -Infinity;
  const completion = now =>
    reduced.matches
      ? completionTarget
      : completionFrom + (completionTarget - completionFrom) * ease((now - completionAt) / 1400);
  function ensureRoundLayouts() {
    if (roundLayouts || !layout || !tree) return;
    roundLayouts = new Map(
      layout.rounds.map(({ round }) => [
        round,
        round === tree.current_round
          ? layout
          : layoutTree({
              ...tree,
              current_round: round,
              nodes: tree.nodes.filter(n => n.round <= round)
            })
      ])
    );
  }
  function buildSettledCache(curLayout) {
    const hasChildren = new Set();
    for (const n of curLayout.nodes) if (n.parentId) hasChildren.add(n.parentId);
    const byId = new Map();
    for (const n of curLayout.nodes) {
      const terminal = !hasChildren.has(n.id),
        twigs = branchTwigs(n, terminal);
      byId.set(n.id, {
        node: n,
        terminal,
        branchD: taper(n.points, n.width, terminal ? 1 : n.width * 0.5, 1),
        twigs,
        twigFullD: twigs.map(tw => taper(tw.points, tw.width, tw.tipWidth, 1)),
        washD: washCloudPath(n)
      });
    }
    return { layout: curLayout, hasChildren, byId };
  }
  function hideTip() {
    if (tooltip) tooltip.hidden = true;
  }
  function fruitState(group, fruit) {
    const state = options.fruitStates?.get(fruit.id) ?? 'ready',
      ready = state === 'ready',
      title = `第 ${fruit.number} 章 · ${tree.nodes.find(n => n.id === fruit.id).question}`;
    group.dataset.availability = state;
    group.setAttribute('aria-disabled', String(!ready));
    group.setAttribute(
      'aria-label',
      (ready ? '文档章节：' : state === 'failed' ? '章节待重试：' : '章节生成中：') + title
    );
    group.querySelector('title').textContent =
      (ready ? '打开章节：' : state === 'failed' ? '章节待重试：' : '章节生成中：') + title;
    const body = group.querySelector('.fruit-body');
    body.setAttribute('fill', ready ? 'var(--fruit, #a4543e)' : '#efe9dc');
    body.setAttribute('stroke-dasharray', ready ? 'none' : '1.4 1.4');
    group.querySelector('.fruit-number').setAttribute('fill', ready ? '#fffaf0' : '#625b4e');
  }
  function showFruitTip(fruit, event) {
    if (!tooltip) return;
    const state = options.fruitStates?.get(fruit.id) ?? 'ready';
    tooltip.replaceChildren();
    const line = document.createElement('div');
    line.textContent =
      (state === 'ready' ? '可阅读 · ' : state === 'failed' ? '待重试 · ' : '生成中 · ') +
      `第 ${fruit.number} 章 · ${tree.nodes.find(n => n.id === fruit.id).question}`;
    tooltip.append(line);
    tooltip.hidden = false;
    const box = event.currentTarget.getBoundingClientRect();
    tooltip.style.left = Math.max(8, Math.min(innerWidth - 264, box.right + 8)) + 'px';
    tooltip.style.top =
      Math.max(8, Math.min(innerHeight - tooltip.offsetHeight - 8, box.top - 10)) + 'px';
  }
  function showTip(id, event) {
    const n = tree.nodes.find(n => n.id === id);
    if (!n || !tooltip) return;
    tooltip.replaceChildren();
    const rootId = settledCache?.byId.get(id)?.node.rootId ?? layout.nodes.find(p => p.id === id).rootId;
    const root = tree.nodes.find(r => r.id === rootId);
    for (const [cls, text] of [
      ['k', `第 ${n.round} 轮 · ${root.question}${n.status === 'needs_review' ? ' · 需复核' : ''}`],
      ['', n.question],
      ['a', displayAnswer(n, options.drafts?.get(n.id) ?? n.answer)]
    ]) {
      const p = document.createElement('div');
      p.className = cls;
      p.textContent = text;
      tooltip.append(p);
    }
    tooltip.hidden = false;
    const box = event.currentTarget.getBoundingClientRect();
    tooltip.style.left = Math.max(8, Math.min(innerWidth - 264, box.right + 8)) + 'px';
    tooltip.style.top =
      Math.max(8, Math.min(innerHeight - tooltip.offsetHeight - 8, box.top - 10)) + 'px';
  }
  function stopCameraMotion() {
    if (camFrame) {
      cancelAnimationFrame(camFrame);
      camFrame = 0;
    }
    targetZoom = zoom;
    targetPanX = panX;
    targetPanY = panY;
    velPanX = 0;
    velPanY = 0;
  }
  function clampPan(bounds, z, px, py) {
    const maxX = Math.max(0, (bounds.width * (1 - 1 / z)) / 2 + bounds.width * 0.25),
      maxY = Math.max(0, (bounds.height * (1 - 1 / z)) / 2 + bounds.height * 0.25);
    return [clamp(px, -maxX, maxX), clamp(py, -maxY, maxY)];
  }
  function fit() {
    if (!layout) return;
    const bounds = cameraFrame(tree, layout),
      w = bounds.width / zoom,
      h = bounds.height / zoom;
    [panX, panY] = zoom <= 1.001 && !panActive ? [0, 0] : clampPan(bounds, zoom, panX, panY);
    canvas.setAttribute(
      'viewBox',
      `${bounds.x + (bounds.width - w) / 2 + panX} ${bounds.y + (bounds.height - h) / 2 + panY} ${w} ${h}`
    );
    canvas.dataset.scale = String(zoom);
  }
  function stepCamera() {
    camFrame = 0;
    if (!layout) return;
    const bounds = cameraFrame(tree, layout);
    if (Math.abs(velPanX) > 0.08 || Math.abs(velPanY) > 0.08) {
      targetPanX += velPanX;
      targetPanY += velPanY;
      velPanX *= 0.86;
      velPanY *= 0.86;
      [targetPanX, targetPanY] = clampPan(bounds, targetZoom, targetPanX, targetPanY);
    } else {
      velPanX = velPanY = 0;
    }
    const alpha = reduced.matches ? 1 : 0.26;
    zoom += (targetZoom - zoom) * alpha;
    panX += (targetPanX - panX) * alpha;
    panY += (targetPanY - panY) * alpha;
    const done =
      Math.abs(targetZoom - zoom) < 0.001 &&
      Math.abs(targetPanX - panX) < 0.15 &&
      Math.abs(targetPanY - panY) < 0.15 &&
      velPanX === 0 &&
      velPanY === 0;
    if (done) {
      zoom = targetZoom;
      panX = targetPanX;
      panY = targetPanY;
    }
    fit();
    onCameraChange();
    if (!done && !reduced.matches) camFrame = requestAnimationFrame(stepCamera);
  }
  function kickCamera() {
    if (reduced.matches) {
      stepCamera();
      return;
    }
    if (!camFrame) camFrame = requestAnimationFrame(stepCamera);
  }
  container.querySelectorAll('[data-tree-zoom]').forEach(b =>
    b.addEventListener('click', () => {
      stopCameraMotion();
      const m = b.dataset.treeZoom;
      if (m === 'fit') {
        zoom = targetZoom = 1;
        panX = targetPanX = 0;
        panY = targetPanY = 0;
      } else {
        zoom = targetZoom = clamp(zoom * (m === 'in' ? 1.3 : 1 / 1.3), 0.7, 4);
      }
      fit();
      onCameraChange();
    })
  );
  replayButton?.addEventListener('click', () => {
    if (reduced.matches) return;
    ensureRoundLayouts();
    stopCameraMotion();
    replayStarted = performance.now();
    zoom = targetZoom = 1;
    panX = targetPanX = 0;
    panY = targetPanY = 0;
    lastStaticKey = '';
    hideTip();
    fit();
    kick();
  });

  // Smooth wheel zoom (anchored at pointer) and drag-to-pan with inertia on real browsers.
  const viewport = container.querySelector?.('.tree-viewport');
  if (viewport && typeof canvas.getBoundingClientRect === 'function') {
    viewport.addEventListener(
      'wheel',
      event => {
        if (!layout || event.ctrlKey === false && Math.abs(event.deltaY) < 1) return;
        event.preventDefault();
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const bounds = cameraFrame(tree, layout),
          prevZoom = targetZoom,
          factor = Math.exp(-event.deltaY * 0.0018),
          nextZoom = clamp(prevZoom * factor, 0.7, 4);
        if (Math.abs(nextZoom - prevZoom) < 1e-4) return;
        const nx = (event.clientX - rect.left) / rect.width - 0.5,
          ny = (event.clientY - rect.top) / rect.height - 0.5,
          oldW = bounds.width / prevZoom,
          oldH = bounds.height / prevZoom,
          newW = bounds.width / nextZoom,
          newH = bounds.height / nextZoom;
        targetZoom = nextZoom;
        if (nextZoom <= 1.001) {
          targetPanX = 0;
          targetPanY = 0;
        } else {
          [targetPanX, targetPanY] = clampPan(
            bounds,
            nextZoom,
            targetPanX + nx * (oldW - newW),
            targetPanY + ny * (oldH - newH)
          );
        }
        velPanX = velPanY = 0;
        kickCamera();
      },
      { passive: false }
    );
    let drag = null;
    viewport.addEventListener('pointerdown', event => {
      if (!layout || event.button !== 0 || zoom <= 1.01) return;
      if (event.target?.closest?.('.tree-node, .tree-fruit, .tree-controls')) return;
      stopCameraMotion();
      drag = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        lastT: performance.now(),
        moved: false
      };
    });
    viewport.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.id || !layout) return;
      const dxPx = event.clientX - drag.lastX,
        dyPx = event.clientY - drag.lastY;
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
        drag.moved = true;
        panActive = true;
        viewport.classList.add('is-panning');
        viewport.setPointerCapture?.(event.pointerId);
      }
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const bounds = cameraFrame(tree, layout),
        scaleX = bounds.width / zoom / rect.width,
        scaleY = bounds.height / zoom / rect.height,
        sx = -dxPx * scaleX,
        sy = -dyPx * scaleY,
        now = performance.now(),
        dt = Math.max(8, now - drag.lastT);
      [panX, panY] = clampPan(bounds, zoom, panX + sx, panY + sy);
      targetPanX = panX;
      targetPanY = panY;
      velPanX = (sx / dt) * 16;
      velPanY = (sy / dt) * 16;
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
      drag.lastT = now;
      fit();
      onCameraChange();
    });
    const endDrag = event => {
      if (!drag || event.pointerId !== drag.id) return;
      const wasMoved = drag.moved;
      drag = null;
      panActive = false;
      viewport.classList.remove('is-panning');
      if (wasMoved && !reduced.matches && (Math.abs(velPanX) > 0.3 || Math.abs(velPanY) > 0.3)) {
        kickCamera();
      } else {
        velPanX = velPanY = 0;
      }
    };
    viewport.addEventListener('pointerup', endDrag);
    viewport.addEventListener('pointercancel', endDrag);
  }

  function syncTrunk(trunk) {
    const d = taper(trunk.points, trunk.baseWidth, trunk.tipWidth, 1, trunkTaper),
      tipStr = trunk.tipWidth.toFixed(3);
    if (d !== lastTrunkD) {
      trunkPath.setAttribute('d', d);
      trunkTexPath.setAttribute('d', d);
      lastTrunkD = d;
    }
    if (tipStr !== lastTrunkTip) {
      trunkPath.setAttribute('data-tip-width', tipStr);
      lastTrunkTip = tipStr;
    }
    let activeCount = 0;
    for (let i = 0; i < trunk.twigs.length; i++) {
      const twig = trunk.twigs[i];
      if (twig.progress <= 0) continue;
      let path = trunkTwigPaths[activeCount];
      if (!path) {
        path = svg('path', { class: 'tree-completion-twig' });
        trunkTwigPaths.push(path);
        trunkTwigsLayer.append(path);
      }
      const td = taper(twig.points, twig.width, twig.tipWidth, twig.progress);
      if (path._d !== td) {
        path.setAttribute('d', td);
        path._d = td;
      }
      activeCount++;
    }
    while (trunkTwigPaths.length > activeCount) {
      trunkTwigPaths.pop().remove();
    }
  }

  function syncBranchesAndWashes(drawing, nodeProgress, useSettled, visibleRound) {
    const rd = rootsD(drawing.offset, visibleRound);
    if (rd !== lastRootsD) {
      rootsPath.setAttribute('d', rd);
      lastRootsD = rd;
    }
    const activeIds = new Set();
    const hasChildren = useSettled
      ? settledCache.hasChildren
      : new Set(drawing.nodes.map(n => n.parentId));

    for (const n of drawing.nodes) {
      activeIds.add(n.id);
      const p = nodeProgress(n),
        cached = useSettled ? settledCache.byId.get(n.id) : null;

      // 1. Watercolor wash
      let wash = washPool.get(n.id);
      if (p > 0) {
        if (!wash) {
          wash = {
            path: svg('path', {
              class: 'tree-wash',
              'data-node-id': n.id,
              fill: colors[(n.round - 1) % colors.length]
            }),
            attached: false,
            lastD: '',
            lastOp: ''
          };
          washPool.set(n.id, wash);
        }
        if (!wash.attached) {
          washes.append(wash.path);
          wash.attached = true;
        }
        const wd = cached ? cached.washD : washCloudPath(n);
        if (wd !== wash.lastD) {
          wash.path.setAttribute('d', wd);
          wash.lastD = wd;
        }
        const op = String(0.24 * p);
        if (op !== wash.lastOp) {
          wash.path.setAttribute('opacity', op);
          wash.lastOp = op;
        }
      } else if (wash?.attached) {
        wash.path.remove();
        wash.attached = false;
      }

      // 2. Branch, dry-brush texture, and progressive side twigs
      let entry = branchPool.get(n.id);
      if (!entry) {
        entry = {
          branch: svg('path', {
            class: 'tree-branch',
            'data-round': n.round,
            'data-to': n.id,
            'data-from': n.parentId ?? ''
          }),
          tex: null,
          twigs: [],
          attached: false,
          texAttached: false,
          lastD: '',
          lastTwigDs: []
        };
        branchPool.set(n.id, entry);
      }
      const terminal = cached ? cached.terminal : !hasChildren.has(n.id),
        d = cached && p >= 1 ? cached.branchD : taper(n.points, n.width, terminal ? 1 : n.width * 0.5, p);
      if (d !== entry.lastD) {
        entry.branch.setAttribute('d', d);
        entry.lastD = d;
      }
      if (!entry.attached) {
        branchesLayer.append(entry.branch);
        entry.attached = true;
      }
      if (n.width > 3) {
        if (!entry.tex) entry.tex = svg('path');
        if (entry.tex._d !== d) {
          entry.tex.setAttribute('d', d);
          entry.tex._d = d;
        }
        if (!entry.texAttached) {
          branchTexLayer.append(entry.tex);
          entry.texAttached = true;
        }
      } else if (entry.texAttached) {
        entry.tex.remove();
        entry.texAttached = false;
      }

      // Progressive side-twig growth: side shoot unfurls from 0.68->1.0, tip shoot from 0.86->1.0.
      const twigs = cached ? cached.twigs : p > 0.68 ? branchTwigs(n, terminal) : [];
      let visibleTwigs = 0;
      if (p > 0.68) {
        for (let ti = 0; ti < twigs.length; ti++) {
          const tp = p >= 1 ? 1 : ti === 0 ? ease((p - 0.68) / 0.32) : ease((p - 0.86) / 0.14);
          if (tp <= 0) continue;
          let tPath = entry.twigs[visibleTwigs];
          if (!tPath) {
            tPath = svg('path');
            entry.twigs.push(tPath);
            branchTwigsLayer.append(tPath);
          }
          const td =
            cached && tp >= 1
              ? cached.twigFullD[ti]
              : taper(twigs[ti].points, twigs[ti].width, twigs[ti].tipWidth, tp);
          if (entry.lastTwigDs[visibleTwigs] !== td) {
            tPath.setAttribute('d', td);
            entry.lastTwigDs[visibleTwigs] = td;
          }
          visibleTwigs++;
        }
      }
      while (entry.twigs.length > visibleTwigs) {
        entry.twigs.pop().remove();
        entry.lastTwigDs.pop();
      }

      // 3. Question bud/flower/leaf anchor
      const view = views.get(n.id);
      if (view) {
        const tf = `translate(${n.bloomX} ${n.bloomY})`;
        if (view._tf !== tf) {
          view.setAttribute('transform', tf);
          view._tf = tf;
        }
        const visible = p >= 0.95 || options.drafts?.has(n.id);
        if (
          visible &&
          view.dataset.visible !== 'true' &&
          view.dataset.status === 'answered' &&
          !reduced.matches
        ) {
          view.querySelector('use').animate(
            [
              { opacity: 0, transform: 'scale(.12) rotate(-8deg)' },
              { opacity: 1, transform: 'scale(1.12) rotate(2deg)', offset: 0.68 },
              { opacity: 1, transform: 'scale(.97) rotate(-.5deg)', offset: 0.86 },
              { opacity: 1, transform: 'scale(1) rotate(0deg)' }
            ],
            { duration: 520, easing: 'cubic-bezier(.22,1,.36,1)' }
          );
        }
        const visStr = String(Boolean(visible));
        if (view.dataset.visible !== visStr) {
          view.dataset.visible = visStr;
          view.style.opacity = visible ? '1' : '0';
          view.style.pointerEvents = visible ? 'auto' : 'none';
          view.setAttribute('tabindex', visible ? '0' : '-1');
          view.setAttribute('aria-hidden', String(!visible));
        }
      }
    }

    // Prune any branches/washes not present in current visible drawing (e.g., replay early rounds).
    for (const [id, entry] of branchPool) {
      if (activeIds.has(id)) continue;
      if (entry.attached) {
        entry.branch.remove();
        entry.attached = false;
      }
      if (entry.texAttached) {
        entry.tex.remove();
        entry.texAttached = false;
      }
      while (entry.twigs.length) {
        entry.twigs.pop().remove();
        entry.lastTwigDs.pop();
      }
    }
    for (const [id, wash] of washPool) {
      if (!activeIds.has(id) && wash.attached) {
        wash.path.remove();
        wash.attached = false;
      }
    }
  }

  function draw(now) {
    frame = 0;
    if (!layout) return;
    const replay =
        replayStarted !== null && !reduced.matches
          ? replayFrame(layout, now - replayStarted)
          : null,
      visibleRound = replay?.round ?? tree.current_round,
      local = replay?.local ?? now - growingAt,
      progress = reduced.matches ? 1 : ease(local / 550);
    if (replay) ensureRoundLayouts();
    const target = replay ? (roundLayouts.get(visibleRound) ?? layout) : layout;
    const fromLayout = replay ? roundLayouts.get(visibleRound - 1) : previousLayout;
    const isInterpolating = Boolean(fromLayout && progress < 1);
    const drawing = isInterpolating ? growingLayout(fromLayout, target, progress) : target;

    if (replay) {
      for (const view of views.values()) {
        if (Number(view.dataset.round) > visibleRound && view.dataset.visible !== 'false') {
          view.style.opacity = '0';
          view.style.pointerEvents = 'none';
          view.dataset.visible = 'false';
          view.setAttribute('tabindex', '-1');
          view.setAttribute('aria-hidden', 'true');
        }
      }
    }
    const nodeProgress = n =>
      reduced.matches
        ? 1
        : replay && n.round > visibleRound
          ? 0
          : n.round < (replay ? visibleRound : newRound) || (!replay && n.round !== newRound)
            ? 1
            : ease((local - 250 - n.roundDepth * 200) / 850);
    const roundActive =
        !reduced.matches &&
        (replay
          ? replay.stage.startsWith('round-')
          : Boolean(newRound) &&
            local < (layout.rounds.find(r => r.round === newRound)?.duration ?? 1100)),
      maturity = replay?.maturity ?? completion(now),
      finishing =
        !reduced.matches &&
        !replay &&
        completionFrom !== completionTarget &&
        now - completionAt < 1400,
      fruitActive =
        tree.status === 'complete' &&
        !reduced.matches &&
        !replay &&
        now - fruitingAt < 1000 + layout.fruit.length * 60,
      active = Boolean(replay?.playing || roundActive || finishing || fruitActive),
      waiting = options.waiting && !completionTarget && !reduced.matches && !replay?.playing;

    const useSettled = !isInterpolating && drawing === layout;
    const staticKey =
      !roundActive && !replay?.playing && useSettled
        ? `${lastLayoutKey}|r${visibleRound}|d${options.drafts?.size ?? 0}`
        : '';

    // Fast path: during idle waiting or settled state, branches/washes/nodes are untouched.
    if (!staticKey || staticKey !== lastStaticKey) {
      syncBranchesAndWashes(drawing, nodeProgress, useSettled, visibleRound);
      lastStaticKey = staticKey;
    }

    // Organic dual-harmonic waiting breath at full 60/120fps — only mutates the trunk apex.
    const extension = waiting
        ? 7 + 10 * (0.5 + 0.4 * Math.sin(now / 850) + 0.1 * Math.sin(now / 1370))
        : 0,
      trunkTop =
        replay || roundActive
          ? drawing.top +
            (fromLayout ? 0 : (1 - progress) * (target.segment.get(visibleRound) || 0))
          : completionTarget
            ? completionStartTop
            : layout.top - extension;
    const trunkRound = replay ? visibleRound : tree.current_round;
    const trunkKey = useSettled
      ? `${lastLayoutKey}|${trunkRound}|${maturity.toFixed(5)}|${trunkTop.toFixed(4)}`
      : '';
    if (!trunkKey || trunkKey !== lastTrunkKey) {
      const trunk = trunkGeometry(drawing, trunkRound, maturity, trunkTop);
      lastTrunkTop = trunk.top;
      syncTrunk(trunk);
      lastTrunkKey = trunkKey;
    }

    for (const [_, group] of fruitViews) {
      const index = Number(group.dataset.index),
        rawP = reduced.matches
          ? 1
          : clamp(((replay?.fruitElapsed ?? now - fruitingAt) - index * 60) / 1000, 0, 1),
        opacityP = reduced.matches ? 1 : ease(rawP),
        scaleP = reduced.matches ? 1 : rawP <= 0 ? 0 : rawP >= 1 ? 1 : easeOutBack(rawP);
      const vis = opacityP > 0 ? 'visible' : 'hidden';
      if (group.style.visibility !== vis) group.style.visibility = vis;
      const opStr = String(opacityP);
      if (group.style.opacity !== opStr) group.style.opacity = opStr;
      const pe = opacityP > 0.9 ? 'auto' : 'none';
      if (group.style.pointerEvents !== pe) {
        group.style.pointerEvents = pe;
        group.setAttribute('tabindex', opacityP > 0.9 ? '0' : '-1');
      }
      const ah = String(opacityP <= 0);
      if (group.getAttribute('aria-hidden') !== ah) group.setAttribute('aria-hidden', ah);
      const scaleTf = `scale(${scaleP})`;
      const growth = group._growth ?? (group._growth = group.querySelector('.fruit-growth'));
      if (growth._tf !== scaleTf) {
        growth.setAttribute('transform', scaleTf);
        growth._tf = scaleTf;
      }
    }
    canvas.classList.toggle('is-waiting', Boolean(waiting));
    canvas.dataset.growing = String(active);
    canvas.dataset.waiting = String(Boolean(options.waiting));
    canvas.dataset.completion = maturity.toFixed(3);
    canvas.dataset.replaying = String(Boolean(replay?.playing));
    canvas.dataset.visibleRound = String(visibleRound);
    canvas.dataset.growthStage =
      replay?.stage ??
      (active ? 'growing' : waiting ? 'waiting' : completionTarget ? 'complete' : 'idle');
    if (replayButton) {
      replayButton.hidden = tree.status !== 'complete' || !completionTarget || reduced.matches;
      replayButton.disabled = Boolean(replay?.playing);
      replayButton.textContent = replay?.playing ? '生长回放中…' : '重看生长';
    }
    if (replay && !replay.playing) replayStarted = null;
    if (active || waiting) frame = requestAnimationFrame(draw);
  }
  function kick() {
    if (reduced.matches) {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      draw(performance.now());
      return;
    }
    if (!frame) frame = requestAnimationFrame(draw);
  }
  reduced.addEventListener('change', () => {
    stopCameraMotion();
    canvas.getAnimations({ subtree: true }).forEach(a => a.finish());
    if (reduced.matches) {
      replayStarted = null;
      fruitingAt = -Infinity;
      completionFrom = completionTarget;
      newRound = 0;
    }
    lastStaticKey = '';
    lastTrunkKey = '';
    kick();
  });
  return {
    update(next, opts = {}) {
      const previous = tree,
        now = performance.now();
      tree = next;
      options = opts;
      const nextKey = layoutFingerprint(tree),
        layoutChanged = nextKey !== lastLayoutKey;
      if (!previous || previous.current_round !== tree.current_round) previousLayout = layout;
      if (layoutChanged) {
        layout = layoutTree(tree);
        settledCache = buildSettledCache(layout);
        roundLayouts = null;
        lastLayoutKey = nextKey;
        lastStaticKey = '';
        lastTrunkKey = '';
      }
      const target =
        (tree.status === 'complete' || opts.finished) &&
        tree.nodes.length > 0 &&
        tree.nodes.every(n => n.status === 'answered')
          ? 1
          : 0;
      if (!previous) {
        completionFrom = completionTarget = target;
        completionAt = now;
        completionStartTop = layout.top;
        newRound = target ? 0 : tree.current_round;
        growingAt = now;
        if (tree.status === 'complete' && target && !reduced.matches) {
          ensureRoundLayouts();
          replayStarted = now;
        }
      } else {
        if (target !== completionTarget) {
          completionFrom = completion(now);
          completionTarget = target;
          completionAt = now;
          completionStartTop = lastTrunkTop ?? layout.top;
        }
        if (previous.current_round !== tree.current_round) {
          newRound = tree.current_round;
          growingAt = now;
          completionStartTop = layout.top;
          stopCameraMotion();
          zoom = targetZoom = 1;
          panX = targetPanX = 0;
          panY = targetPanY = 0;
          lastStaticKey = '';
        }
      }
      if (previous && previous.status !== 'complete' && tree.status === 'complete' && target)
        fruitingAt = now + Math.max(0, 1400 - (now - completionAt));
      if (tree.status !== 'complete' || !target) {
        replayStarted = null;
        for (const group of fruitViews.values()) group.remove();
        fruitViews.clear();
        fruitingAt = -Infinity;
      }
      for (const n of tree.nodes) {
        const p = settledCache.byId.get(n.id).node;
        let view = views.get(n.id);
        if (!view) {
          view = svg('g', {
            class: 'tree-node',
            role: 'button',
            tabindex: 0,
            'data-node-id': n.id
          });
          view.append(
            svg('circle', { r: 11, fill: 'transparent', class: 'tree-hit' }),
            svg('use', { class: 'tree-symbol', 'pointer-events': 'none' })
          );
          tips.append(view);
          views.set(n.id, view);
          view.addEventListener('click', () => {
            hideTip();
            onNode(n.id, view);
          });
          view.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              hideTip();
              onNode(n.id, view);
            }
          });
          view.addEventListener('mouseenter', e => showTip(n.id, e));
          view.addEventListener('mouseleave', hideTip);
          view.addEventListener('focus', e => showTip(n.id, e));
          view.addEventListener('blur', hideTip);
        }
        const local = opts.drafts?.has(n.id),
          answer = opts.drafts?.get(n.id) ?? n.answer,
          status = n.status === 'needs_review' ? 'needs_review'
            : isUnclear(answer) ? 'unclear'
              : isDeferred(answer) ? 'deferred'
                : local ? 'answered' : n.status,
          prior = view.dataset.status;
        view.dataset.status = status;
        view.dataset.round = String(n.round);
        view.dataset.local = String(Boolean(local));
        const tf = `translate(${p.bloomX} ${p.bloomY})`;
        if (view._tf !== tf) {
          view.setAttribute('transform', tf);
          view._tf = tf;
        }
        view.setAttribute(
          'aria-label',
          `第 ${n.round} 轮，${n.question}，${names[status]}${local ? '，本轮未提交' : ''}`
        );
        const symbol = view._symbol ?? (view._symbol = view.querySelector('use'));
        const href = '#' + symbols[status];
        if (symbol._href !== href) {
          symbol.setAttribute('href', href);
          symbol._href = href;
        }
        const rot = status === 'needs_review' ? `rotate(${p.angle})` : '';
        if (symbol._rot !== rot) {
          symbol.setAttribute('transform', rot);
          symbol._rot = rot;
        }
        if (status === 'unclear' || status === 'deferred')
          symbol.getAnimations().forEach(animation => animation.cancel());
        else if (prior && prior !== status && !reduced.matches) {
          if (status === 'answered') {
            symbol.animate(
              [
                { opacity: 0.12, transform: 'scale(.14) rotate(-8deg)' },
                { opacity: 1, transform: 'scale(1.14) rotate(2deg)', offset: 0.66 },
                { opacity: 1, transform: 'scale(.97) rotate(-.5deg)', offset: 0.85 },
                { opacity: 1, transform: 'scale(1) rotate(0deg)' }
              ],
              { duration: 520, easing: 'cubic-bezier(.22,1,.36,1)' }
            );
          } else {
            symbol.animate(
              [
                { opacity: 0.15, transform: 'scale(.2)' },
                { opacity: 1, transform: 'scale(1.06)', offset: 0.72 },
                { opacity: 1, transform: 'scale(1)' }
              ],
              { duration: 520, easing: 'cubic-bezier(.22,1,.36,1)' }
            );
          }
        }
        view.classList.toggle('is-current', opts.currentId === n.id);
      }
      if (tree.status === 'complete' && target)
        layout.fruit.forEach(fruit => {
          let group = fruitViews.get(fruit.id);
          if (group) {
            fruitState(group, fruit);
            return;
          }
          group = svg('g', {
            class: 'tree-fruit',
            role: 'button',
            tabindex: -1,
            'data-fruit-id': fruit.id,
            'data-index': fruit.number - 1,
            transform: `translate(${fruit.x} ${fruit.y})`
          });
          const body = svg('g', { class: 'fruit-growth' });
          body.append(
            svg('circle', {
              r: fruitRadius,
              stroke: '#75675f',
              'stroke-width': '.5',
              class: 'fruit-body'
            }),
            svg('ellipse', {
              cx: 1.8,
              cy: -fruitRadius,
              rx: 2.6,
              ry: 1,
              fill: '#888875',
              transform: `rotate(-24 1.8 ${-fruitRadius})`
            }),
            svg(
              'text',
              {
                class: 'fruit-number',
                'font-size': Math.min(12, 24 / String(fruit.number).length),
                'text-anchor': 'middle',
                'dominant-baseline': 'central',
                'aria-hidden': 'true',
                'pointer-events': 'none'
              },
              fruit.number
            )
          );
          group._growth = body;
          group.append(
            svg('title'),
            svg('path', {
              d: `M${fruit.stemX} ${fruit.stemY} Q${fruit.stemX - 2} ${-fruitRadius - 5} 0 ${-fruitRadius}`,
              fill: 'none',
              stroke: '#2f2c26',
              'stroke-width': '.85',
              'pointer-events': 'none'
            }),
            body,
            svg('circle', { r: 16, fill: 'transparent', class: 'fruit-hit' })
          );
          group.addEventListener('click', () => {
            hideTip();
            onFruit(fruit);
          });
          group.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              hideTip();
              onFruit(fruit);
            }
          });
          group.addEventListener('mouseenter', e => showFruitTip(fruit, e));
          group.addEventListener('focus', e => showFruitTip(fruit, e));
          group.addEventListener('mouseleave', hideTip);
          group.addEventListener('blur', hideTip);
          fruits.append(group);
          fruitViews.set(fruit.id, group);
          fruitState(group, fruit);
        });
      fit();
      kick();
    },
    focusNode(id) {
      const n = settledCache?.byId.get(id)?.node ?? layout?.nodes.find(n => n.id === id);
      if (!n) return;
      stopCameraMotion();
      zoom = targetZoom = 2.5;
      canvas.setAttribute('viewBox', `${n.bloomX - 200} ${n.bloomY - 180} 400 360`);
      views.get(id)?.focus();
    },
    getLayout() {
      return layout;
    },
    destroy() {
      if (frame) cancelAnimationFrame(frame);
      stopCameraMotion();
      hideTip();
    }
  };
}
