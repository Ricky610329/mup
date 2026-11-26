(() => {
  'use strict';

  // =====================================================================
  // Constants
  // =====================================================================
  const SVGNS = 'http://www.w3.org/2000/svg';
  const FONT = '"Segoe UI Variable Text", "Segoe UI", -apple-system, "PingFang TC", "Microsoft JhengHei UI", "Microsoft JhengHei", "Noto Sans TC", sans-serif';
  // earthy palette: no blue or purple set; shape and line weight carry the type, colour comes second
  const PALETTE = ['#2F7D6B', '#B5543A', '#8A6A32', '#8E3B4F', '#3E6B73', '#66752F', '#4B5563'];
  const DEFAULT_COLOR = '#4B5563';
  const LAYOUT_ZH = { tree: '樹狀', vertical: '樹狀', horizontal: '橫向', lanes: '分層', force: '力導向' };
  // sw = line weight; dashed + bare (no fill) mark things outside the system or light-weight stores
  const TYPES = {
    client:   { shape: 'pill',     color: '#8E3B4F', sw: 1.5 },
    service:  { shape: 'rect',     color: '#2F7D6B', sw: 2.2 },
    process:  { shape: 'rect',     color: '#3E6B73', sw: 1.5 },
    database: { shape: 'cylinder', color: '#B5543A', sw: 2.6 },
    cache:    { shape: 'cylinder', color: '#B5543A', sw: 1.5, dashed: true },
    queue:    { shape: 'hexagon',  color: '#8A6A32', sw: 2 },
    external: { shape: 'rect',     color: '#4B5563', sw: 1.5, dashed: true, bare: true },
    decision: { shape: 'diamond',  color: '#66752F', sw: 2 },
    start:    { shape: 'pill',     color: '#2F7D6B', sw: 1.5 },
    end:      { shape: 'pill',     color: '#BE3B30', sw: 3.6 }
  };
  const SHAPES = ['rect', 'circle', 'diamond', 'pill', 'cylinder', 'hexagon'];
  const LAYOUTS = ['tree', 'vertical', 'horizontal', 'lanes', 'force'];
  const LAYOUT_ALIASES = {
    tree: 'tree', vertical: 'vertical', tb: 'tree', topdown: 'tree', 'top-down': 'tree', top_down: 'tree', 'top-to-bottom': 'tree', hierarchy: 'tree', hierarchical: 'tree', layered: 'tree', dagre: 'tree', dag: 'tree',
    horizontal: 'horizontal', lr: 'horizontal', 'left-right': 'horizontal', left_right: 'horizontal', 'left-to-right': 'horizontal', h: 'horizontal',
    lanes: 'lanes', lane: 'lanes', swimlane: 'lanes', swimlanes: 'lanes', layers: 'lanes', layer: 'lanes', rows: 'lanes', bands: 'lanes',
    force: 'force', organic: 'force', graph: 'force', radial: 'force', spring: 'force'
  };
  const CURVES = ['bezier', 'straight', 'step'];
  const STYLES = ['solid', 'dashed', 'dotted'];
  const DIRECTIONS = ['forward', 'backward', 'both', 'none'];
  const LIGHT = { bg: '#EEF0EE', surface: '#FFFFFF', text: '#17202C', edge: '#7C8696', label: '#4B5563', groupText: '#4B5563' };
  const DARK = { bg: '#0F1318', surface: '#1A2028', text: '#E9EDF2', edge: '#6E7886', label: '#A8B1BD', groupText: '#A8B1BD' };

  // =====================================================================
  // State
  // =====================================================================
  let nodes = [];          // {id,label,shape,type,color,group,highlight,x,y,w,h,lines,pinned}
  let edges = [];          // {from,to,label,style,animated,curve,color,direction,_mid,_pts,_d}
  let groups = [];         // {id,label,color,_box}
  let layout = 'tree';
  let defaultCurve = 'bezier';
  let dark = false;
  let autoFit = true;      // false once the user pans/zooms
  let selection = null;    // {type:'node',id} | {type:'edge',ref}
  let layoutDir = 'TB';
  let lastFlow = new Set();
  let laneInfo = null;

  const svg = document.getElementById('svgRoot');
  const defs = svg.querySelector('defs');
  const groupsLayer = document.getElementById('groupsLayer');
  const edgesLayer = document.getElementById('edgesLayer');
  const nodesLayer = document.getElementById('nodesLayer');
  const overlayLayer = document.getElementById('overlayLayer');
  const canvasArea = document.getElementById('canvasArea');
  const statusLine = document.getElementById('statusLine');
  let aiText = '', aiTimer = null;   // note about the last model action, shown in the status line for 4s
  const emptyState = document.getElementById('emptyState');
  const nodeEls = new Map();
  let renderedEdgeKeys = new Set();
  let edgeTimer = null;

  let vbX = 0, vbY = 0, vbW = 800, vbH = 600;

  const theme = () => (dark ? DARK : LIGHT);
  const ok = (text, data) => ({ content: data === undefined ? [{ type: 'text', text }] : [{ type: 'text', text }, { type: 'data', data }], isError: false });
  const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });
  function el(tag, attrs, parent) {
    const e = document.createElementNS(SVGNS, tag);
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  // =====================================================================
  // Colour + text helpers
  // =====================================================================
  let _cx = null;
  function cx2d() { return _cx || (_cx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })); }
  function toHex(c) {
    if (typeof c !== 'string') return null;
    const t = c.trim();
    if (!t || t.length > 80 || !(window.CSS && CSS.supports && CSS.supports('color', t))) return null;
    const ctx = cx2d();
    ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = t; ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
  }
  function rgbOf(hex) { return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]; }
  function mix(hexA, hexB, t) { // t of B
    const a = rgbOf(hexA), b = rgbOf(hexB);
    return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
  }
  function rgba(hex, a) { const [r, g, b] = rgbOf(hex); return `rgba(${r},${g},${b},${a})`; }

  const measureCtx = document.createElement('canvas').getContext('2d');
  function textWidth(s, size, weight) { measureCtx.font = `${weight || 500} ${size}px ${FONT}`; return measureCtx.measureText(s).width; }
  // Greedy wrap that treats every CJK character as a break opportunity
  function wrapLines(text, maxW, size, weight) {
    const tokens = String(text).match(/[⺀-鿿豈-﫿＀-￯]|[^\s⺀-鿿豈-﫿＀-￯]+|\s+/g) || [''];
    const lines = []; let cur = '';
    for (const tk of tokens) {
      if (/^\s+$/.test(tk)) { if (cur) cur += ' '; continue; }
      const trial = cur + tk;
      if (cur && textWidth(trial.trimEnd(), size, weight) > maxW) { lines.push(cur.trimEnd()); cur = tk; }
      else cur = trial;
    }
    if (cur.trim()) lines.push(cur.trimEnd());
    if (!lines.length) lines.push('');
    if (lines.length > 4) { lines.length = 4; lines[3] = lines[3].replace(/.{0,2}$/, '…'); }
    return lines;
  }

  // Node geometry from its label and shape
  function measureNode(n) {
    const maxW = n.shape === 'diamond' ? 150 : n.shape === 'circle' ? 100 : 190;
    n.lines = wrapLines(n.label, maxW, 13, 400);
    const tw = Math.max(...n.lines.map(l => textWidth(l, 13, 400)));
    const th = n.lines.length * 17;
    switch (n.shape) {
      case 'circle': { const d = Math.max(64, Math.ceil(Math.hypot(tw, th) + 18)); n.w = d; n.h = d; break; }
      case 'diamond': n.w = Math.max(110, Math.ceil((tw + 22) * 1.7)); n.h = Math.max(70, Math.ceil((th + 12) * 2.1)); break;
      case 'pill': n.w = Math.max(104, Math.ceil(tw + 44)); n.h = Math.max(42, th + 22); break;
      case 'hexagon': n.w = Math.max(110, Math.ceil(tw + 52)); n.h = Math.max(48, th + 24); break;
      case 'cylinder': n.w = Math.max(100, Math.ceil(tw + 36)); n.h = Math.max(58, th + 38); break;
      default: n.w = Math.max(100, Math.ceil(tw + 36)); n.h = Math.max(44, th + 24);
    }
  }

  // =====================================================================
  // Lookup / parsing helpers
  // =====================================================================
  const nodeMap = () => new Map(nodes.map(n => [n.id, n]));
  const getNode = (id) => nodes.find(n => n.id === id);
  function normId(v) {
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    if (typeof v === 'string') return v.trim();
    return '';
  }
  function resolveNodeRef(ref) {
    const id = normId(ref);
    if (!id) return null;
    let n = getNode(id);
    if (n) return n;
    const low = id.toLowerCase();
    const byId = nodes.filter(x => x.id.toLowerCase() === low);
    if (byId.length === 1) return byId[0];
    const byLabel = nodes.filter(x => x.label.trim().toLowerCase() === low);
    return byLabel.length === 1 ? byLabel[0] : null;
  }
  function findGroup(ref) {
    const t = normId(ref);
    if (!t) return null;
    const low = t.toLowerCase();
    return groups.find(g => g.id === t) || groups.find(g => g.label === t) || groups.find(g => g.id.toLowerCase() === low || g.label.toLowerCase() === low) || null;
  }
  function idsHint() {
    if (!nodes.length) return 'The diagram has no nodes yet.';
    return `Existing node ids: ${nodes.slice(0, 40).map(n => n.id).join(', ')}${nodes.length > 40 ? ', ...' : ''}.`;
  }
  function pickEnum(v, list, aliases) {
    if (v === undefined || v === null || v === '') return { value: undefined };
    const k = String(v).trim().toLowerCase();
    const m = aliases ? aliases[k] : (list.includes(k) ? k : undefined);
    return m ? { value: m } : { error: `"${String(v).slice(0, 30)}" is not valid; use one of: ${list.join(', ')}.` };
  }
  function ensureGroup(ref, color) {
    let g = findGroup(ref);
    if (g) return g;
    const label = normId(ref);
    if (!label) return null;
    g = { id: label, label, color: color || PALETTE[groups.length % PALETTE.length], _box: null };
    groups.push(g);
    return g;
  }

  // Build node from loose input; returns {node} | {error}
  function buildNode(item, idx, hints) {
    if (typeof item === 'string' || typeof item === 'number') item = { id: item };
    if (!item || typeof item !== 'object') return { error: `nodes[${idx}] must be an object like {"id":"api","label":"API"} or a string.` };
    const id = normId(item.id ?? item.name ?? item.key ?? item.label ?? item.title);
    if (!id) return { error: `nodes[${idx}] has no id. Example: {"id":"api","label":"API"}.` };
    const labelRaw = item.label ?? item.name ?? item.title ?? item.text ?? id;
    const label = String(labelRaw).replace(/\s+/g, ' ').trim().slice(0, 120) || id;
    const t = pickEnum(item.type ?? item.kind, Object.keys(TYPES));
    if (t.error) { hints.push(`node "${id}": type ${t.error}`); }
    const s = pickEnum(item.shape, SHAPES);
    if (s.error) { hints.push(`node "${id}": shape ${s.error}`); }
    let color;
    if (item.color !== undefined && item.color !== null && item.color !== '') {
      color = toHex(String(item.color));
      if (!color) hints.push(`node "${id}": colour "${String(item.color).slice(0, 20)}" not recognised, default used`);
    }
    const group = normId(item.group ?? item.layer ?? item.cluster ?? item.lane);
    return { node: { id, label, type: t.value || null, shape: s.value || null, color: color || null, group: group || null, highlight: false } };
  }
  function finalizeNode(n) {
    const preset = n.type ? TYPES[n.type] : null;
    n.shape = n.shape || (preset ? preset.shape : 'rect');
    n.dashed = !!(preset && preset.dashed);
    n.bare = !!(preset && preset.bare);
    n.sw = preset ? preset.sw : 2;
    const g = n.group ? findGroup(n.group) : null;
    n._color = n.color || (g ? g.color : (preset ? preset.color : DEFAULT_COLOR));
    measureNode(n);
  }

  function parseEdgeEnds(item) {
    if (typeof item === 'string') {
      const m = item.match(/^\s*(.+?)\s*(?:<->|-->|->|=>|→|—>)\s*(.+?)\s*(?::\s*(.*))?$/);
      return m ? { from: m[1], to: m[2], label: m[3] || '' } : null;
    }
    if (Array.isArray(item)) return item.length >= 2 ? { from: item[0], to: item[1], label: item[2] ?? '' } : null;
    if (item && typeof item === 'object') {
      const from = item.from ?? item.source ?? item.src ?? item.start ?? item.a ?? item.parent;
      const to = item.to ?? item.target ?? item.dst ?? item.end ?? item.b ?? item.child;
      return { ...item, from, to };
    }
    return null;
  }
  function buildEdge(item, idx, hints) {
    const p = parseEdgeEnds(item);
    const f = p ? normId(p.from) : '', t = p ? normId(p.to) : '';
    if (!p || !f || !t) return { error: `edges[${idx}] needs from and to node ids. Example: {"from":"web","to":"api","label":"HTTPS"} (source/target also work).` };
    const st = pickEnum(p.style, STYLES); if (st.error) hints.push(`edge ${f}->${t}: style ${st.error}`);
    const cu = pickEnum(p.curve, CURVES); if (cu.error) hints.push(`edge ${f}->${t}: curve ${cu.error}`);
    let dir = pickEnum(p.direction, DIRECTIONS); if (dir.error) { hints.push(`edge ${f}->${t}: direction ${dir.error}`); dir = {}; }
    if (p.directed === false && !dir.value) dir = { value: 'none' };
    let color;
    if (p.color) { color = toHex(String(p.color)); if (!color) hints.push(`edge ${f}->${t}: colour not recognised`); }
    const label = p.label === undefined || p.label === null ? '' : String(p.label).replace(/\s+/g, ' ').trim().slice(0, 80);
    return { edge: { from: f, to: t, label, style: st.value || 'solid', animated: p.animated === true || p.animated === 'true', curve: cu.value || null, color: color || null, direction: dir.value || 'forward', _mid: null, _pts: null } };
  }

  // =====================================================================
  // Layout engine
  // =====================================================================
  const NODESEP = 44, RANKSEP_TB = 78, RANKSEP_LR = 120, LANE_GAP = 40;

  function layered(dir, lanes) {
    const real = nodes.filter(n => n.w);
    const N = real.length;
    const idx = new Map(real.map((n, i) => [n.id, i]));
    const horiz = dir === 'LR';
    const rExt = (n) => (horiz ? n.w : n.h);   // extent along rank axis
    const oExt = (n) => (horiz ? n.h : n.w);   // extent along order axis

    // edges between real nodes
    const E = [];
    edges.forEach((e, k) => { if (e._skip) return; const u = idx.get(e.from), v = idx.get(e.to); if (u === undefined || v === undefined || u === v) return; E.push({ k, u, v }); });

    // --- cycle breaking (Eades-Lin-Smyth ordering; edges pointing backwards get reversed) ---
    const outE = Array.from({ length: N }, () => []), inE = Array.from({ length: N }, () => []);
    E.forEach((e, i) => { outE[e.u].push(i); inE[e.v].push(i); });
    const od = outE.map(l => l.length), idg = inE.map(l => l.length);
    const remaining = new Set(); for (let i = 0; i < N; i++) remaining.add(i);
    const dropNode = (x) => { remaining.delete(x); outE[x].forEach(ei => { idg[E[ei].v]--; }); inE[x].forEach(ei => { od[E[ei].u]--; }); };
    const s1 = [], s2 = [];
    while (remaining.size) {
      let progress = true;
      while (progress) {
        progress = false;
        for (const x of [...remaining]) if (remaining.has(x) && od[x] === 0) { s2.unshift(x); dropNode(x); progress = true; }
        for (const x of [...remaining]) if (remaining.has(x) && idg[x] === 0) { s1.push(x); dropNode(x); progress = true; }
      }
      if (remaining.size) { let best = -1, bv = -Infinity; for (const x of remaining) { const v = od[x] - idg[x]; if (v > bv) { bv = v; best = x; } } s1.push(best); dropNode(best); }
    }
    const posO = new Array(N); s1.concat(s2).forEach((x, i) => { posO[x] = i; });
    const rev = new Set(); E.forEach((e, i) => { if (posO[e.u] > posO[e.v]) rev.add(i); });
    const D = E.map((e, i) => (rev.has(i) ? { a: e.v, b: e.u, i } : { a: e.u, b: e.v, i }));
    const indeg = new Array(N).fill(0), dout = Array.from({ length: N }, () => []);
    D.forEach(d => { indeg[d.b]++; dout[d.a].push(d.b); });

    // topological order
    const topo = []; const deg = indeg.slice();
    const q = []; for (let i = 0; i < N; i++) if (!deg[i]) q.push(i);
    while (q.length) { const u = q.shift(); topo.push(u); dout[u].forEach(v => { if (--deg[v] === 0) q.push(v); }); }

    // --- ranking ---
    const rank = new Array(N).fill(0);
    const laneRows = [];       // for lanes: rows per lane
    const laneOf = new Array(N).fill(0);
    const groupOrder = groups.map(g => g.id);
    let laneCount = 0;
    if (lanes) {
      const gi = (n) => { const g = n.group ? findGroup(n.group) : null; const i = g ? groupOrder.indexOf(g.id) : -1; return i; };
      real.forEach((n, i) => { const k = gi(n); laneOf[i] = k >= 0 ? k : groupOrder.length; });
      const used = [...new Set(laneOf)].sort((a, b) => a - b);
      const remap = new Map(used.map((v, i) => [v, i]));
      for (let i = 0; i < N; i++) laneOf[i] = remap.get(laneOf[i]);
      laneCount = used.length;
      const sub = new Array(N).fill(0);
      topo.forEach(u => dout[u].forEach(v => { if (laneOf[u] === laneOf[v] && sub[v] < sub[u] + 1) sub[v] = sub[u] + 1; }));
      const rows = new Array(laneCount).fill(1);
      for (let i = 0; i < N; i++) rows[laneOf[i]] = Math.max(rows[laneOf[i]], sub[i] + 1);
      const offset = []; let acc = 0; rows.forEach((r, l) => { offset[l] = acc; acc += r; laneRows[l] = r; });
      for (let i = 0; i < N; i++) rank[i] = offset[laneOf[i]] + sub[i];
    } else {
      topo.forEach(u => dout[u].forEach(v => { if (rank[v] < rank[u] + 1) rank[v] = rank[u] + 1; }));
      for (let t = topo.length - 1; t >= 0; t--) { // pull sources next to their first child
        const u = topo[t];
        if (!indeg[u] && dout[u].length) rank[u] = Math.min(...dout[u].map(v => rank[v])) - 1;
      }
      const mn = Math.min(0, ...rank); for (let i = 0; i < N; i++) rank[i] -= mn;
    }
    const R = N ? Math.max(...rank) + 1 : 0;

    // --- items (real + dummy) ---
    const items = real.map((n, i) => ({ real: true, node: n, rank: rank[i], ext: oExt(n), up: [], down: [], ord: 0, pos: 0, g: n.group ? (findGroup(n.group) || {}).id : null }));
    const chains = new Map(); // edge k -> {items:[...dummies in low->high order], flipped}
    const sameRank = [];
    E.forEach((e, i) => {
      let lo = e.u, hi = e.v, flipped = false;
      if (rank[lo] > rank[hi]) { lo = e.v; hi = e.u; flipped = true; }
      if (rank[lo] === rank[hi]) { sameRank.push(e); chains.set(e.k, { mids: [], flipped: false, same: true }); return; }
      const mids = []; let prev = lo;
      for (let r = rank[lo] + 1; r < rank[hi]; r++) {
        const d = { real: false, rank: r, ext: 10, up: [], down: [], ord: 0, pos: 0, g: null };
        items.push(d); const di = items.length - 1;
        items[prev].down.push(di); d.up.push(prev); mids.push(di); prev = di;
      }
      items[prev].down.push(hi); items[hi].up.push(prev);
      chains.set(e.k, { mids, flipped });
    });

    const layers = Array.from({ length: R }, () => []);
    // initial order: DFS following down links in input order
    const seen = new Set();
    const dfs = (i) => { if (seen.has(i)) return; seen.add(i); layers[items[i].rank].push(i); items[i].down.forEach(dfs); };
    items.forEach((it, i) => { if (!it.up.length) dfs(i); });
    items.forEach((it, i) => dfs(i));
    const setPos = () => layers.forEach(l => l.forEach((i, p) => { items[i].pos = p; }));
    setPos();

    const crossings = () => {
      let c = 0;
      for (let r = 0; r < R - 1; r++) {
        const segs = [];
        layers[r].forEach(i => items[i].down.forEach(j => segs.push([items[i].pos, items[j].pos])));
        for (let a = 0; a < segs.length; a++) for (let b = a + 1; b < segs.length; b++) {
          if ((segs[a][0] - segs[b][0]) * (segs[a][1] - segs[b][1]) < 0) c++;
        }
      }
      return c;
    };
    const hasGroups = !lanes && groups.length && items.some(it => it.g);
    const sortLayer = (r, useUp) => {
      const l = layers[r];
      const bary = new Map();
      l.forEach(i => {
        const nb = useUp ? items[i].up : items[i].down;
        bary.set(i, nb.length ? nb.reduce((s, j) => s + items[j].pos, 0) / nb.length : items[i].pos);
      });
      let gb = null;
      if (hasGroups) {
        const sums = new Map();
        l.forEach(i => { const g = items[i].g; if (g) { const s = sums.get(g) || [0, 0]; s[0] += bary.get(i); s[1]++; sums.set(g, s); } });
        gb = new Map(l.map(i => [i, items[i].g ? sums.get(items[i].g)[0] / sums.get(items[i].g)[1] : bary.get(i)]));
      }
      l.sort((a, b) => (gb ? (gb.get(a) - gb.get(b)) : 0) || (bary.get(a) - bary.get(b)) || (items[a].pos - items[b].pos));
      l.forEach((i, p) => { items[i].pos = p; });
    };
    let best = layers.map(l => l.slice()), bestC = crossings();
    for (let it = 0; it < 14 && bestC > 0; it++) {
      if (it % 2 === 0) for (let r = 1; r < R; r++) sortLayer(r, true);
      else for (let r = R - 2; r >= 0; r--) sortLayer(r, false);
      const c = crossings();
      if (c < bestC) { bestC = c; best = layers.map(l => l.slice()); }
    }
    layers.forEach((l, r) => { l.length = 0; best[r].forEach(i => l.push(i)); });
    setPos();

    // --- coordinates along the order axis ---
    const sepOf = (a, b) => (items[a].ext + items[b].ext) / 2 + (items[a].real && items[b].real ? NODESEP : items[a].real || items[b].real ? NODESEP * 0.5 : 18);
    layers.forEach(l => { let x = 0; l.forEach((i, p) => { if (p) x += sepOf(l[p - 1], i); items[i].ord = x; }); });
    const settle = (l) => {
      for (let pass = 0; pass < 24; pass++) {
        for (let p = 1; p < l.length; p++) {
          const a = items[l[p - 1]], b = items[l[p]], need = sepOf(l[p - 1], l[p]), gap = b.ord - a.ord;
          if (gap < need - 0.01) { const d = (need - gap) / 2; a.ord -= d; b.ord += d; }
        }
      }
      for (let p = 1; p < l.length; p++) { const need = items[l[p - 1]].ord + sepOf(l[p - 1], l[p]); if (items[l[p]].ord < need) items[l[p]].ord = need; }
    };
    const align = (r, useUp, both) => {
      const l = layers[r];
      l.forEach(i => {
        const nb = both ? items[i].up.concat(items[i].down) : (useUp ? items[i].up : items[i].down);
        if (nb.length) items[i].ord = nb.reduce((s, j) => s + items[j].ord, 0) / nb.length;
      });
      settle(l);
    };
    for (let it = 0; it < 6; it++) {
      for (let r = 1; r < R; r++) align(r, true, false);
      for (let r = R - 2; r >= 0; r--) align(r, false, false);
    }
    for (let r = 0; r < R; r++) align(r, true, true);
    for (let r = R - 1; r >= 0; r--) align(r, false, true);

    // --- coordinates along the rank axis ---
    const rsize = new Array(R).fill(0);
    items.forEach(it => { if (it.real) rsize[it.rank] = Math.max(rsize[it.rank], rExt(it.node)); });
    const rankSep = horiz ? RANKSEP_LR : RANKSEP_TB;
    const laneStart = new Set();
    if (lanes) { let a = 0; laneRows.forEach(rw => { laneStart.add(a); a += rw; }); }
    const rpos = []; let acc = 0;
    for (let r = 0; r < R; r++) {
      if (r === 0) acc = rsize[0] / 2;
      else acc += rsize[r - 1] / 2 + rankSep + rsize[r] / 2 + (lanes && laneStart.has(r) ? LANE_GAP : 0);
      rpos[r] = acc;
    }
    const toXY = (o, r) => (horiz ? { x: rpos[r], y: o } : { x: o, y: rpos[r] });

    real.forEach((n, i) => { const p = toXY(items[i].ord, items[i].rank); n.x = p.x; n.y = p.y; });
    // routes
    edges.forEach(e => { e._mid = null; });
    chains.forEach((c, k) => {
      const e = edges[k]; if (!e) return;
      let pts = c.mids.map(i => toXY(items[i].ord, items[i].rank));
      if (c.flipped) pts = pts.reverse();
      e._mid = pts;
    });
    // lane bands
    let bands = null;
    if (lanes) {
      bands = [];
      let a = 0;
      laneRows.forEach((rw, l) => {
        const r0 = a, r1 = a + rw - 1; a += rw;
        const top = rpos[r0] - rsize[r0] / 2 - 34, bottom = rpos[r1] + rsize[r1] / 2 + 22;
        bands.push({ lane: l, top, bottom });
      });
    }
    return { bands, laneGroups: lanes ? (() => {
      const m = new Array(laneCount).fill(null);
      real.forEach((n, i) => { const g = n.group ? findGroup(n.group) : null; if (g) m[laneOf[i]] = g.id; });
      return m;
    })() : null };
  }

  function forceLayout() {
    const real = nodes;
    const n = real.length;
    // deterministic start on a circle
    real.forEach((nd, i) => { const a = (i / Math.max(1, n)) * Math.PI * 2; nd.x = Math.cos(a) * (120 + n * 14); nd.y = Math.sin(a) * (90 + n * 11); });
    const idx = new Map(real.map((nd, i) => [nd.id, i]));
    const link = []; edges.forEach(e => { const u = idx.get(e.from), v = idx.get(e.to); if (u !== undefined && v !== undefined && u !== v) link.push([u, v]); });
    const vx = new Array(n).fill(0), vy = new Array(n).fill(0);
    for (let it = 0; it < 320; it++) {
      const temp = 1 - it / 320;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const a = real[i], b = real[j];
        let dx = b.x - a.x, dy = b.y - a.y; let d2 = dx * dx + dy * dy; if (d2 < 1) { dx = (i - j) || 1; dy = 1; d2 = 2; }
        const d = Math.sqrt(d2);
        const minD = (Math.max(a.w, a.h) + Math.max(b.w, b.h)) / 2 + 40;
        const f = (9000 / d2) * temp + (d < minD ? (minD - d) * 0.35 : 0);
        const fx = dx / d * f, fy = dy / d * f;
        vx[i] -= fx; vy[i] -= fy; vx[j] += fx; vy[j] += fy;
      }
      link.forEach(([u, v]) => {
        const a = real[u], b = real[v]; const dx = b.x - a.x, dy = b.y - a.y; const d = Math.hypot(dx, dy) || 1;
        const rest = (Math.max(a.w, a.h) + Math.max(b.w, b.h)) / 2 + 90;
        const f = (d - rest) * 0.04 * temp; vx[u] += dx / d * f; vy[u] += dy / d * f; vx[v] -= dx / d * f; vy[v] -= dy / d * f;
      });
      for (let i = 0; i < n; i++) { real[i].x += vx[i] * 0.6; real[i].y += vy[i] * 0.6; vx[i] *= 0.55; vy[i] *= 0.55; }
    }
    edges.forEach(e => { e._mid = null; });
  }

  // Compute positions, routes, group boxes for the current layout
  function runLayout(resetPins) {
    if (resetPins) nodes.forEach(n => { n.pinned = false; });
    nodes.forEach(n => { if (!n.w) finalizeNode(n); });
    const m = nodeMap();
    edges.forEach(e => { e._skip = !(m.has(e.from) && m.has(e.to)); });
    layoutDir = layout === 'horizontal' ? 'LR' : layout === 'force' ? 'AUTO' : 'TB';
    let info = null;
    if (nodes.length) {
      if (layout === 'force') forceLayout();
      else info = layered(layout === 'horizontal' ? 'LR' : 'TB', layout === 'lanes');
      // center around origin
      const b = bounds(false);
      const cxm = (b.minX + b.maxX) / 2, cym = (b.minY + b.maxY) / 2;
      nodes.forEach(n => { n.x -= cxm; n.y -= cym; });
      edges.forEach(e => { if (e._mid) e._mid = e._mid.map(p => ({ x: p.x - cxm, y: p.y - cym })); });
      if (info && info.bands) info.bands.forEach(bd => { bd.top -= cym; bd.bottom -= cym; });
    }
    nodes.forEach(n => { if (n.pinned) { n.x = n.px; n.y = n.py; } });
    laneInfo = layout === 'lanes' ? info : null;
    computeGroupBoxes(info);
  }
  function computeGroupBoxes(info) {
    groups.forEach(g => { g._box = null; });
    const members = new Map();
    nodes.forEach(n => { const g = n.group ? findGroup(n.group) : null; if (g) { (members.get(g.id) || members.set(g.id, []).get(g.id)).push(n); } });
    if (info && info.bands) {
      const b = bounds(false);
      const x0 = b.minX - 46, x1 = b.maxX + 46;
      info.bands.forEach((bd, l) => {
        const gid = info.laneGroups[l]; const g = gid ? groups.find(x => x.id === gid) : null;
        if (!g) return;
        let top = bd.top, bottom = bd.bottom;
        (members.get(g.id) || []).forEach(n => { top = Math.min(top, n.y - n.h / 2 - 34); bottom = Math.max(bottom, n.y + n.h / 2 + 22); });
        g._box = { x: x0, y: top, w: x1 - x0, h: bottom - top };
      });
    } else {
      members.forEach((ms, gid) => {
        const g = groups.find(x => x.id === gid);
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        ms.forEach(n => { minX = Math.min(minX, n.x - n.w / 2); maxX = Math.max(maxX, n.x + n.w / 2); minY = Math.min(minY, n.y - n.h / 2); maxY = Math.max(maxY, n.y + n.h / 2); });
        g._box = { x: minX - 22, y: minY - 36, w: maxX - minX + 44, h: maxY - minY + 58 };
      });
    }
  }
  function bounds(includeGroups) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    nodes.forEach(n => { minX = Math.min(minX, n.x - n.w / 2); maxX = Math.max(maxX, n.x + n.w / 2); minY = Math.min(minY, n.y - n.h / 2); maxY = Math.max(maxY, n.y + n.h / 2); });
    if (includeGroups) groups.forEach(g => { if (g._box) { minX = Math.min(minX, g._box.x); maxX = Math.max(maxX, g._box.x + g._box.w); minY = Math.min(minY, g._box.y); maxY = Math.max(maxY, g._box.y + g._box.h); } });
    if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    return { minX, minY, maxX, maxY };
  }

  // =====================================================================
  // Edge geometry
  // =====================================================================
  function sideDepth(n, p, vertical) { // distance from centre to boundary at offset p along the other axis
    const hw = n.w / 2, hh = n.h / 2;
    if (n.shape === 'circle') { const r = hw; const k = Math.min(1, Math.abs(p) / r); return Math.sqrt(1 - k * k) * r; }
    if (n.shape === 'diamond') { return vertical ? hh * (1 - Math.min(1, Math.abs(p) / hw)) : hw * (1 - Math.min(1, Math.abs(p) / hh)); }
    return vertical ? hh : hw;
  }
  function pickSide(n, toward, dir) {
    const dx = toward.x - n.x, dy = toward.y - n.y;
    if (dir === 'TB') { if (Math.abs(dy) > 1) return dy > 0 ? 'bottom' : 'top'; return dx >= 0 ? 'right' : 'left'; }
    if (dir === 'LR') { if (Math.abs(dx) > 1) return dx > 0 ? 'right' : 'left'; return dy >= 0 ? 'bottom' : 'top'; }
    return Math.abs(dx) / n.w > Math.abs(dy) / n.h ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'bottom' : 'top');
  }
  function portPoint(n, side, off) {
    switch (side) {
      case 'bottom': return { x: n.x + off, y: n.y + sideDepth(n, off, true) };
      case 'top': return { x: n.x + off, y: n.y - sideDepth(n, off, true) };
      case 'right': return { x: n.x + sideDepth(n, off, false), y: n.y + off };
      default: return { x: n.x - sideDepth(n, off, false), y: n.y + off };
    }
  }
  function computeEdgeGeometry() {
    const m = nodeMap();
    const uses = new Map(); // nodeId|side -> [{e,end,key}]
    const ready = [];
    edges.forEach(e => {
      e._pts = null; e._loop = false;
      const a = m.get(e.from), b = m.get(e.to);
      if (!a || !b) return;
      if (a === b) { e._loop = true; return; }
      let mid = e._mid || [];
      if (a.pinned || b.pinned || (layoutDir === 'AUTO')) mid = [];
      const nextA = mid[0] || b, prevB = mid.length ? mid[mid.length - 1] : a;
      const sa = pickSide(a, nextA, layoutDir === 'AUTO' ? 'AUTO' : layoutDir);
      const sb = pickSide(b, prevB, layoutDir === 'AUTO' ? 'AUTO' : layoutDir);
      const ka = a.id + '|' + sa, kb = b.id + '|' + sb;
      (uses.get(ka) || uses.set(ka, []).get(ka)).push({ e, end: 'a', key: (sa === 'top' || sa === 'bottom') ? nextA.x : nextA.y });
      (uses.get(kb) || uses.set(kb, []).get(kb)).push({ e, end: 'b', key: (sb === 'top' || sb === 'bottom') ? prevB.x : prevB.y });
      e._geo = { a, b, sa, sb, mid };
      ready.push(e);
    });
    const offs = new Map();
    uses.forEach((list, k) => {
      list.sort((p, q) => p.key - q.key);
      const [id, side] = k.split('|');
      const n = m.get(id);
      const span = (side === 'top' || side === 'bottom') ? n.w : n.h;
      const step = list.length > 1 ? Math.min(22, (span * 0.7) / (list.length - 1)) : 0;
      list.forEach((u, i) => offs.set(u.e.from + '>' + u.e.to + '#' + edges.indexOf(u.e) + u.end, (i - (list.length - 1) / 2) * step));
    });
    ready.forEach(e => {
      const g = e._geo, i = edges.indexOf(e);
      const p0 = portPoint(g.a, g.sa, offs.get(e.from + '>' + e.to + '#' + i + 'a') || 0);
      const p1 = portPoint(g.b, g.sb, offs.get(e.from + '>' + e.to + '#' + i + 'b') || 0);
      e._pts = [p0, ...g.mid, p1];
      e._startSide = g.sa; e._endSide = g.sb;
    });
  }

  function pathFor(e) {
    const curve = e.curve || defaultCurve;
    if (e._loop) {
      const n = getNode(e.from); if (!n) return '';
      const x = n.x + n.w / 2, y = n.y;
      return `M ${x} ${y - 8} C ${x + 38} ${y - 34}, ${x + 38} ${y + 34}, ${x} ${y + 8}`;
    }
    const pts = e._pts; if (!pts || pts.length < 2) return '';
    const vertical = e._startSide === 'top' || e._startSide === 'bottom';
    const f = (v) => Math.round(v * 10) / 10;
    if (curve === 'straight') return 'M ' + pts.map(p => `${f(p.x)} ${f(p.y)}`).join(' L ');
    if (curve === 'step') {
      // orthogonal polyline with rounded corners
      const poly = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        if (Math.abs(a.x - b.x) > 1 && Math.abs(a.y - b.y) > 1) {
          if (vertical) { const my = (a.y + b.y) / 2; poly.push({ x: a.x, y: my }, { x: b.x, y: my }); }
          else { const mx = (a.x + b.x) / 2; poly.push({ x: mx, y: a.y }, { x: mx, y: b.y }); }
        }
        poly.push(b);
      }
      const r = 10; let d = `M ${f(poly[0].x)} ${f(poly[0].y)}`;
      for (let i = 1; i < poly.length - 1; i++) {
        const p = poly[i - 1], c = poly[i], nx = poly[i + 1];
        const l1 = Math.hypot(c.x - p.x, c.y - p.y), l2 = Math.hypot(nx.x - c.x, nx.y - c.y);
        const rr = Math.min(r, l1 / 2, l2 / 2);
        if (rr < 1) { d += ` L ${f(c.x)} ${f(c.y)}`; continue; }
        const s = { x: c.x + (p.x - c.x) / l1 * rr, y: c.y + (p.y - c.y) / l1 * rr };
        const t = { x: c.x + (nx.x - c.x) / l2 * rr, y: c.y + (nx.y - c.y) / l2 * rr };
        d += ` L ${f(s.x)} ${f(s.y)} Q ${f(c.x)} ${f(c.y)} ${f(t.x)} ${f(t.y)}`;
      }
      const last = poly[poly.length - 1]; return d + ` L ${f(last.x)} ${f(last.y)}`;
    }
    // bezier: Catmull-Rom through the points, tangents aligned with the ports
    const dirOf = (side) => (side === 'bottom' ? { x: 0, y: 1 } : side === 'top' ? { x: 0, y: -1 } : side === 'right' ? { x: 1, y: 0 } : { x: -1, y: 0 });
    const ds = dirOf(e._startSide), de = dirOf(e._endSide);
    const k = Math.max(30, Math.min(90, Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y) * 0.35));
    const P = [{ x: pts[0].x - ds.x * k, y: pts[0].y - ds.y * k }, ...pts, { x: pts[pts.length - 1].x - de.x * k, y: pts[pts.length - 1].y - de.y * k }];
    let d = `M ${f(pts[0].x)} ${f(pts[0].y)}`;
    for (let i = 1; i < P.length - 2; i++) {
      const p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2];
      const t = pts.length === 2 ? 0.5 : 1 / 6;
      let c1, c2;
      if (pts.length === 2) { c1 = { x: p1.x + ds.x * k, y: p1.y + ds.y * k }; c2 = { x: p2.x + de.x * k, y: p2.y + de.y * k }; }
      else { c1 = { x: p1.x + (p2.x - p0.x) * t, y: p1.y + (p2.y - p0.y) * t }; c2 = { x: p2.x - (p3.x - p1.x) * t, y: p2.y - (p3.y - p1.y) * t }; }
      d += ` C ${f(c1.x)} ${f(c1.y)}, ${f(c2.x)} ${f(c2.y)}, ${f(p2.x)} ${f(p2.y)}`;
    }
    return d;
  }

  // =====================================================================
  // Rendering
  // =====================================================================
  function markerFor(color, kind) {
    const id = 'mk-' + color.replace('#', '') + '-' + kind;
    if (!defs.querySelector('#' + id)) {
      const m = el('marker', { id, markerWidth: 10, markerHeight: 8, refX: 9, refY: 4, orient: kind === 'start' ? 'auto-start-reverse' : 'auto', markerUnits: 'userSpaceOnUse' }, defs);
      el('polygon', { points: '0 0.5, 10 4, 0 7.5', fill: color }, m);
    }
    return `url(#${id})`;
  }

  function shapeAttrs(n) {
    const hw = n.w / 2, hh = n.h / 2;
    switch (n.shape) {
      case 'circle': return ['circle', { cx: 0, cy: 0, r: hw }];
      case 'diamond': return ['polygon', { points: `0,${-hh} ${hw},0 0,${hh} ${-hw},0` }];
      case 'pill': return ['rect', { x: -hw, y: -hh, width: n.w, height: n.h, rx: hh }];
      case 'hexagon': { const k = Math.min(18, hw * 0.3); return ['polygon', { points: `${-hw + k},${-hh} ${hw - k},${-hh} ${hw},0 ${hw - k},${hh} ${-hw + k},${hh} ${-hw},0` }]; }
      case 'cylinder': { const ry = Math.min(11, n.h * 0.2); return ['path', { d: `M ${-hw} ${-hh + ry} A ${hw} ${ry} 0 0 1 ${hw} ${-hh + ry} L ${hw} ${hh - ry} A ${hw} ${ry} 0 0 1 ${-hw} ${hh - ry} Z` }]; }
      default: return ['rect', { x: -hw, y: -hh, width: n.w, height: n.h, rx: 10 }];
    }
  }

  function shapeEl(n, parent, attrs) { const [tag, a] = shapeAttrs(n); return el(tag, { ...a, ...attrs }, parent); }

  function buildNodeContent(n) {
    const th = theme();
    const color = n._color, sw = n.sw || 2;
    const fill = n.bare ? th.bg : mix(th.surface, color, dark ? 0.26 : 0.13);
    const stroke = dark ? mix(color, '#FFFFFF', 0.15) : color;
    const inner = el('g', { class: 'inner' });
    // selection ring (2px ink) and the AI's pointer (2px mark, 1px ink outside) sit under the shape; CSS shows them
    shapeEl(n, inner, { class: 'sel-ring', fill: 'none', stroke: th.text, 'stroke-width': sw + 4 });
    const ptr = el('g', { class: 'ptr' }, inner);
    shapeEl(n, ptr, { fill: 'none', stroke: th.text, 'stroke-width': sw + 7 });
    shapeEl(n, ptr, { fill: 'none', stroke: '#FFD84A', 'stroke-width': sw + 5 });
    const shape = shapeEl(n, inner, { class: 'shape', fill, stroke, 'stroke-width': sw });
    if (n.dashed) shape.setAttribute('stroke-dasharray', '6 4');
    if (n.shape === 'cylinder') {
      const ry = Math.min(11, n.h * 0.2), hw = n.w / 2, hh = n.h / 2;
      const arc = el('path', { d: `M ${-hw} ${-hh + ry} A ${hw} ${ry} 0 0 0 ${hw} ${-hh + ry}`, fill: 'none', stroke, 'stroke-width': Math.max(1, sw * 0.7), opacity: 0.8 }, inner);
      if (n.dashed) arc.setAttribute('stroke-dasharray', '6 4');
    }
    const dy = n.shape === 'cylinder' ? Math.min(11, n.h * 0.2) / 2 + 1 : 0;
    const lh = 17, y0 = -((n.lines.length - 1) * lh) / 2 + dy;
    // the AI's highlighter stroke behind the label (shown by CSS only while the node is marked)
    const tw = Math.max(...n.lines.map(l => textWidth(l, 13, 400))), top = y0 - lh / 2 - 1, hlH = n.lines.length * lh + 2;
    el('rect', { class: 'hl', x: -tw / 2 - 5, y: top, width: tw + 10, height: hlH }, inner);
    el('rect', { class: 'hl-line', x: -tw / 2 - 5, y: top + hlH - 2, width: tw + 10, height: 2 }, inner);
    n.lines.forEach((ln, i) => {
      const t = el('text', { x: 0, y: y0 + i * lh, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: th.text, 'font-size': 13, 'font-weight': 400, 'font-family': FONT }, inner);
      t.textContent = ln;
    });
    return inner;
  }

  function nodePos(n) { return `translate(${Math.round(n.x * 10) / 10}px,${Math.round(n.y * 10) / 10}px)`; }

  function buildNodeEl(n, enter, delay) {
    const g = el('g', { class: 'node' + (n.highlight ? ' highlight' : ''), 'data-id': n.id });
    g.style.transform = nodePos(n);
    const body = buildNodeContent(n);
    g.appendChild(body);
    // connect handle
    const h = el('g', { class: 'handle' }, g);
    const hy = n.h / 2 + 2;
    el('circle', { class: 'hit', cx: 0, cy: hy, r: 13 }, h);
    el('circle', { cx: 0, cy: hy, r: 6 }, h);
    return g;
  }

  function render(opts) {
    opts = opts || {};
    const th = theme();
    // keep every node measured
    nodes.forEach(n => { if (!n.w) finalizeNode(n); });

    // nodes (keyed)
    const ids = new Set(nodes.map(n => n.id));
    for (const [id, g] of nodeEls) {
      if (!ids.has(id)) {
        if (opts.ghosts) { g.style.transition = 'opacity 300ms, transform 300ms'; g.style.opacity = '0'; setTimeout(() => g.remove(), 320); }
        else g.remove();
        nodeEls.delete(id);
      }
    }
    const animateMove = !!opts.animateMove;
    let order = 0;
    nodes.forEach(n => {
      let g = nodeEls.get(n.id);
      const isNew = !g;
      if (g && opts.rebuild) { g.remove(); g = null; }
      if (!g) {
        const enter = !!opts.enterIds && opts.enterIds.has(n.id);
        g = buildNodeEl(n, enter, enter ? order++ * 55 : 0);
        nodesLayer.appendChild(g);
        nodeEls.set(n.id, g);
      } else {
        g.classList.toggle('moving', animateMove);
        g.style.transform = nodePos(n);
        g.classList.toggle('highlight', !!n.highlight);
      }
      g.classList.toggle('selected', !!(selection && selection.type === 'node' && selection.id === n.id));
      if (animateMove) setTimeout(() => g.classList.remove('moving'), 420);
    });

    // edges + groups: fade while nodes glide, then redraw
    const drawStatic = () => { drawGroups(); drawEdges(opts); edgesLayer.classList.remove('hidden'); groupsLayer.classList.remove('hidden'); };
    clearTimeout(edgeTimer);
    if (animateMove && nodes.length) {
      edgesLayer.classList.add('hidden'); groupsLayer.classList.add('hidden');
      edgeTimer = setTimeout(drawStatic, 380);
    } else drawStatic();

    updateInfo();
    updateSelectionUi();
  }

  function drawGroups() {
    const th = theme();
    groupsLayer.innerHTML = '';
    computeGroupBoxesLive();
    groups.forEach(g => {
      const b = g._box; if (!b) return;
      const c = g.color;
      const gg = el('g', { class: 'group-box', 'data-group': g.id }, groupsLayer);
      el('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: 4, fill: rgba(c, dark ? 0.10 : 0.06), stroke: rgba(c, dark ? 0.6 : 0.5), 'stroke-width': 1 }, gg);
      const t = el('text', { x: b.x + 12, y: b.y + 19, 'dominant-baseline': 'central', 'font-size': 12, 'font-weight': 600, 'font-family': FONT, fill: dark ? mix(c, '#FFFFFF', 0.5) : mix(c, '#000000', 0.35) }, gg);
      t.textContent = g.label;
    });
  }
  // lanes keep their band extents; clusters follow the nodes (also while the user drags)
  function computeGroupBoxesLive() {
    if (layout === 'lanes' && laneInfo) computeGroupBoxes(laneInfo); else computeGroupBoxes(null);
  }

  function edgeKey(e) { return e.from + '>' + e.to + '|' + e.label; }

  function drawEdges(opts) {
    const th = theme();
    edgesLayer.innerHTML = '';
    computeEdgeGeometry();
    const newKeys = new Set();
    const used = new Set();
    edges.forEach((e, i) => {
      if (e._skip) return;
      const d = pathFor(e); if (!d) return;
      const key = edgeKey(e); newKeys.add(key);
      const isNew = opts && opts.animateEdges && !renderedEdgeKeys.has(key);
      const color = e.color || th.edge;
      const flashing = !!(opts && opts.flashEdges && opts.flashEdges.has(e));
      const g = el('g', { class: 'edge' + (selection && selection.type === 'edge' && selection.ref === e ? ' selected' : '') + (flashing ? ' flash' : ''), 'data-from': e.from, 'data-to': e.to }, edgesLayer);
      g.__edge = e;
      const line = el('path', { class: 'line' + (e.animated ? ' animated' : ''), d, fill: 'none', stroke: color, 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
      if (e.style === 'dashed' && !e.animated) line.setAttribute('stroke-dasharray', '7 5');
      if (e.style === 'dotted' && !e.animated) line.setAttribute('stroke-dasharray', '1.5 5');
      const dir = e.direction;
      if (dir === 'forward' || dir === 'both') line.setAttribute('marker-end', markerFor(color, 'end'));
      if (dir === 'backward' || dir === 'both') line.setAttribute('marker-start', markerFor(color, 'start'));
      el('path', { class: 'hit', d }, g);
      if (flashing) {
        const under = el('path', { class: 'mark-under', d });
        g.insertBefore(under, line);
        try { g.style.setProperty('--len', Math.ceil(line.getTotalLength()) + 2); } catch (err) {}
      }
      e._d = d;
      if (e.label) {
        let mid;
        try { const len = line.getTotalLength(); mid = line.getPointAtLength(len / 2); } catch (err) { mid = { x: 0, y: 0 }; }
        const w = textWidth(e.label, 12, 400) + 10;
        el('rect', { x: mid.x - w / 2, y: mid.y - 9, width: w, height: 18, fill: th.bg }, g);   // plain text on the line, backed by the canvas colour
        const t = el('text', { x: mid.x, y: mid.y, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 12, 'font-weight': 400, 'font-family': FONT, fill: th.label }, g);
        t.textContent = e.label;
      }
    });
    renderedEdgeKeys = newKeys;
  }

  function updateInfo() {
    emptyState.classList.toggle('show', nodes.length === 0);
    document.querySelectorAll('.layout-btn').forEach(b => b.classList.toggle('active', b.dataset.layout === (layout === 'vertical' ? 'tree' : layout)));
    renderStatus();
  }
  // status line: a selection, or node and edge counts as badges, or a note about what the AI just did
  const ICON = {
    'mouse-pointer-2': '<path d="M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z"/>',
    'workflow': '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/>',
    'square': '<rect width="18" height="18" x="3" y="3" rx="2"/>',
    'arrow-right': '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>'
  };
  const icon = (n, cls) => `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;
  function renderStatus() {
    const nE = edges.filter(e => !e._skip).length;
    if (aiText) { statusLine.innerHTML = '<span class="note"><i class="sq"></i><span class="t"></span></span>'; statusLine.querySelector('.t').textContent = aiText; return; }
    let h;
    if (selection && selection.type === 'node' && getNode(selection.id)) h = `<span class="sel">${icon('mouse-pointer-2', 's')}<span class="t">「${escHtml(getNode(selection.id).label)}」</span></span>`;
    else if (selection && selection.type === 'edge' && getNode(selection.ref.from) && getNode(selection.ref.to)) h = `<span class="sel">${icon('mouse-pointer-2', 's')}<span class="t">「${escHtml(getNode(selection.ref.from).label)}」→「${escHtml(getNode(selection.ref.to).label)}」</span></span>`;
    else if (!nodes.length) h = `<span class="badge">${icon('workflow', 's')}尚無節點</span>`;
    else h = `<span class="badge" title="節點">${icon('square', 's')}<span class="num">${nodes.length}</span></span><span class="badge" title="連線">${icon('arrow-right', 's')}<span class="num">${nE}</span></span>`;
    statusLine.innerHTML = h;
  }
  function aiNote(text) {
    aiText = text; renderStatus();
    clearTimeout(aiTimer); aiTimer = setTimeout(() => { aiText = ''; renderStatus(); }, 4000);
  }
  function escHtml(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  function rerenderAll() { nodeEls.forEach(g => g.remove()); nodeEls.clear(); defs.innerHTML = ''; render({ rebuild: true }); }

  // =====================================================================
  // View (pan / zoom / fit)
  // =====================================================================
  function canvasSize() { const r = svg.getBoundingClientRect(); return { w: Math.max(1, r.width), h: Math.max(1, r.height) }; }
  function applyViewBox() { svg.setAttribute('viewBox', `${vbX} ${vbY} ${vbW} ${vbH}`); }
  function fitView(animate) {
    const cs = canvasSize();
    if (!nodes.length) { vbW = cs.w; vbH = cs.h; vbX = -vbW / 2; vbY = -vbH / 2; applyViewBox(); return; }
    const b = bounds(true);
    const pad = Math.max(16, Math.min(48, Math.min(cs.w, cs.h) * 0.07));
    const cw = b.maxX - b.minX, ch = b.maxY - b.minY;
    const scale = Math.min((cs.w - pad * 2) / Math.max(1, cw), (cs.h - pad * 2) / Math.max(1, ch), 1.5);
    vbW = cs.w / scale; vbH = cs.h / scale;
    vbX = (b.minX + b.maxX) / 2 - vbW / 2; vbY = (b.minY + b.maxY) / 2 - vbH / 2;
    applyViewBox();
  }
  function toSvgPoint(clientX, clientY) {
    const r = svg.getBoundingClientRect(); const s = vbW / r.width;
    return { x: vbX + (clientX - r.left) * s, y: vbY + (clientY - r.top) * s };
  }
  function ensureVisible(ids) {
    const targets = ids.map(getNode).filter(Boolean);
    if (!targets.length) return;
    let dx = 0, dy = 0;
    const t = targets[targets.length - 1];
    const m = 30;
    if (t.x - t.w / 2 < vbX + m) dx = (t.x - t.w / 2) - (vbX + m);
    else if (t.x + t.w / 2 > vbX + vbW - m) dx = (t.x + t.w / 2) - (vbX + vbW - m);
    if (t.y - t.h / 2 < vbY + m) dy = (t.y - t.h / 2) - (vbY + m);
    else if (t.y + t.h / 2 > vbY + vbH - m) dy = (t.y + t.h / 2) - (vbY + vbH - m);
    if (dx || dy) { vbX += dx; vbY += dy; applyViewBox(); }
  }
  // after a model-driven change: refit, or just bring the touched nodes into view when the user is zoomed in manually
  function showChange(ids) { if (autoFit) fitView(); else ensureVisible(ids || []); }

  if (window.ResizeObserver) {
    new ResizeObserver(() => {
      const cs = canvasSize();
      if (autoFit) fitView();
      else { const s = vbW / Math.max(1, cs.w); vbH = cs.h * s; applyViewBox(); }
    }).observe(canvasArea);
  }

  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = toSvgPoint(e.clientX, e.clientY);
    const f = Math.exp(e.deltaY * 0.0015);
    const scale = canvasSize().w / vbW;
    const ns = Math.min(4, Math.max(0.05, scale / f));
    const nw = canvasSize().w / ns, nh = canvasSize().h / ns;
    const rx = (p.x - vbX) / vbW, ry = (p.y - vbY) / vbH;
    vbX = p.x - rx * nw; vbY = p.y - ry * nh; vbW = nw; vbH = nh;
    autoFit = false; applyViewBox();
  }, { passive: false });

  // =====================================================================
  // User interaction: select, drag, connect, rename, delete
  // =====================================================================
  let drag = null;   // {type:'pan'|'node'|'connect', ...}
  const tell = (action, summary, data) => { if (typeof mup !== 'undefined') mup.notifyInteraction(action, summary, data); };
  const labelOf = (n) => (n.label === n.id ? `"${n.label}"` : `"${n.label}" (${n.id})`);

  function capture(id) { try { svg.setPointerCapture(id); } catch (err) {} }
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    closeEditor(true);
    svg.focus({ preventScroll: true });
    const handle = e.target.closest('.handle');
    const nodeG = e.target.closest('.node');
    const edgeG = e.target.closest('.edge');
    if (handle && nodeG) {
      const n = getNode(nodeG.dataset.id);
      drag = { type: 'connect', n, pid: e.pointerId };
      svg.classList.add('connecting'); capture(e.pointerId); e.preventDefault(); return;
    }
    if (nodeG) {
      const n = getNode(nodeG.dataset.id);
      const p = toSvgPoint(e.clientX, e.clientY);
      drag = { type: 'node', n, g: nodeG, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y, px: p.x, py: p.y, moved: false, pid: e.pointerId };
      select({ type: 'node', id: n.id });
      capture(e.pointerId); e.preventDefault(); return;
    }
    if (edgeG && edgeG.__edge) { select({ type: 'edge', ref: edgeG.__edge }); e.preventDefault(); return; }
    select(null);
    drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: vbX, vy: vbY, pid: e.pointerId, moved: false };
    svg.classList.add('panning'); capture(e.pointerId);
  });

  svg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = svg.getBoundingClientRect(); const s = vbW / r.width;
    if (drag.type === 'pan') {
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      vbX = drag.vx - dx * s; vbY = drag.vy - dy * s; autoFit = false; applyViewBox();
    } else if (drag.type === 'node') {
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      drag.moved = true; drag.g.classList.add('dragging');
      const n = drag.n; n.x = drag.ox + dx * s; n.y = drag.oy + dy * s; n.pinned = true; n.px = n.x; n.py = n.y;
      drag.g.style.transform = nodePos(n);
      drawGroups(); drawEdges({});
    } else if (drag.type === 'connect') {
      const p = toSvgPoint(e.clientX, e.clientY);
      overlayLayer.innerHTML = '';
      const a = drag.n; const q = { x: a.x, y: a.y + a.h / 2 };
      el('path', { class: 'connect-line', d: `M ${q.x} ${q.y} C ${q.x} ${q.y + 40}, ${p.x} ${p.y - 40}, ${p.x} ${p.y}` }, overlayLayer);
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const tn = under && under.closest && under.closest('.node');
      nodeEls.forEach((g, id) => g.classList.toggle('selected', !!tn && tn.dataset.id === id && id !== a.id));
    }
  });

  function endDrag(e) {
    if (!drag) return;
    const d = drag; drag = null;
    svg.classList.remove('panning', 'connecting');
    try { svg.releasePointerCapture(d.pid); } catch (err) {}
    if (d.type === 'node') {
      d.g.classList.remove('dragging');
      if (d.moved) {
        const n = d.n;
        tell('move-node', `User dragged node ${labelOf(n)} from (${Math.round(d.ox)}, ${Math.round(d.oy)}) to (${Math.round(n.x)}, ${Math.round(n.y)}). Its connections were re-routed; the node is now pinned there until the next layout change.`, { id: n.id, x: Math.round(n.x), y: Math.round(n.y), from: { x: Math.round(d.ox), y: Math.round(d.oy) } });
        pushState();
      }
    } else if (d.type === 'connect') {
      overlayLayer.innerHTML = '';
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const tn = under && under.closest && under.closest('.node');
      const target = tn ? getNode(tn.dataset.id) : null;
      updateSelectionUi();
      if (target && target !== d.n) userConnect(d.n, target);
    }
  }
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);

  svg.addEventListener('dblclick', (e) => {
    const nodeG = e.target.closest('.node');
    if (nodeG) { openEditor(getNode(nodeG.dataset.id), false); return; }
    if (!e.target.closest('.edge')) { autoFit = true; fitView(); }
  });
  svg.addEventListener('keydown', (e) => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && selection) { e.preventDefault(); userDeleteSelection(); }
    if (e.key === 'Escape') select(null);
  });

  function select(sel) {
    selection = sel;
    nodeEls.forEach((g, id) => g.classList.toggle('selected', !!(sel && sel.type === 'node' && sel.id === id)));
    edgesLayer.querySelectorAll('.edge').forEach(g => g.classList.toggle('selected', !!(sel && sel.type === 'edge' && g.__edge === sel.ref)));
    updateSelectionUi();
  }
  function updateSelectionUi() { document.getElementById('delBtn').disabled = !selection; document.getElementById('menuDel').disabled = !selection; renderStatus(); }

  function userConnect(a, b) {
    if (edges.some(e => e.from === a.id && e.to === b.id)) return;
    edges.push({ from: a.id, to: b.id, label: '', style: 'solid', animated: false, curve: null, color: null, direction: 'forward', _mid: null, _pts: null });
    render({ animateEdges: true });
    tell('connect-nodes', `User connected ${labelOf(a)} -> ${labelOf(b)} (new edge, no label).`, { from: a.id, to: b.id });
    pushState();
  }
  function userDeleteSelection() {
    if (!selection) return;
    if (selection.type === 'node') {
      const n = getNode(selection.id); if (!n) return;
      const cnt = edges.filter(e => e.from === n.id || e.to === n.id).length;
      removeNodeData(n.id); selection = null;
      relayoutAfterEdit();
      tell('delete-node', `User deleted node ${labelOf(n)} and its ${cnt} connected edge${cnt === 1 ? '' : 's'}. ${nodes.length} nodes remain.`, { id: n.id, label: n.label, edgesRemoved: cnt });
    } else {
      const e = selection.ref; const i = edges.indexOf(e); if (i < 0) return;
      edges.splice(i, 1); selection = null;
      render({}); pushState();
      tell('delete-edge', `User deleted the edge ${e.from} -> ${e.to}${e.label ? ` ("${e.label}")` : ''}.`, { from: e.from, to: e.to, label: e.label });
    }
  }
  function relayoutAfterEdit() { relayout(false); render({ animateMove: true, ghosts: true }); showChange([]); pushState(); }

  // inline label editor
  let editor = null;
  function openEditor(n, isNew) {
    if (!n) return;
    closeEditor(true);
    const r = svg.getBoundingClientRect(), cr = canvasArea.getBoundingClientRect(); const s = r.width / vbW;
    const input = document.createElement('input');
    input.className = 'inline-edit'; input.value = isNew ? '' : n.label; input.placeholder = '節點名稱'; input.maxLength = 120;
    const w = Math.max(120, n.w * s);
    input.style.width = w + 'px';
    input.style.left = Math.max(4, Math.min(cr.width - w - 4, (n.x - vbX) * s + (r.left - cr.left) - w / 2)) + 'px';
    input.style.top = Math.max(4, (n.y - vbY) * s + (r.top - cr.top) - 14) + 'px';
    canvasArea.appendChild(input);
    editor = { input, n, isNew, old: n.label };
    input.focus(); input.select();
    input.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter' && !ev.isComposing) closeEditor(true); if (ev.key === 'Escape') closeEditor(false); });
    input.addEventListener('blur', () => closeEditor(true));
  }
  function closeEditor(commit) {
    if (!editor) return;
    const { input, n, isNew, old } = editor; editor = null;
    const val = input.value.replace(/\s+/g, ' ').trim();
    input.remove();
    if (!commit || !val) {
      if (isNew) { removeNodeData(n.id); relayoutAfterEdit(); }
      return;
    }
    if (val === old && !isNew) return;
    n.label = val; n.w = 0; finalizeNode(n);
    if (isNew) {
      tell('add-node', `User added node ${labelOf(n)}${n.group ? ` in group "${n.group}"` : ''} (not connected yet).`, { id: n.id, label: n.label });
    } else {
      tell('rename-node', `User renamed node ${n.id} from "${old}" to "${val}".`, { id: n.id, from: old, to: val });
    }
    rebuildNodeEl(n); render({}); pushState();
  }
  function rebuildNodeEl(n) { const g = nodeEls.get(n.id); if (g) { g.remove(); nodeEls.delete(n.id); } }

  document.getElementById('addBtn').addEventListener('click', () => {
    let k = nodes.length + 1; while (getNode('n' + k)) k++;
    const id = 'n' + k;
    const n = { id, label: '新節點', type: null, shape: 'rect', color: null, group: null, highlight: false, x: 0, y: 0, pinned: true };
    finalizeNode(n);
    const c = { x: vbX + vbW / 2, y: vbY + vbH / 2 };
    n.x = c.x; n.y = c.y; n.px = n.x; n.py = n.y;
    nodes.push(n);
    render({ enterIds: new Set([id]) });
    select({ type: 'node', id });
    setTimeout(() => openEditor(n, true), 80);
  });
  // the ellipsis menu: fit and delete live here when the panel is narrow
  const menuEl = document.getElementById('menu'), moreBtn = document.getElementById('moreBtn');
  function setMenu(open) { menuEl.hidden = !open; moreBtn.setAttribute('aria-expanded', String(open)); }
  moreBtn.addEventListener('click', (e) => { e.stopPropagation(); setMenu(menuEl.hidden); });
  document.addEventListener('click', (e) => { if (!menuEl.hidden && !menuEl.contains(e.target)) setMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menuEl.hidden) { setMenu(false); moreBtn.focus(); } });
  const doFit = () => { autoFit = true; fitView(); };
  document.getElementById('delBtn').addEventListener('click', userDeleteSelection);
  document.getElementById('fitBtn').addEventListener('click', doFit);
  document.getElementById('menuDel').addEventListener('click', () => { setMenu(false); userDeleteSelection(); });
  document.getElementById('menuFit').addEventListener('click', () => { setMenu(false); doFit(); });
  document.getElementById('clearBtn').addEventListener('click', () => {
    setMenu(false);
    if (!nodes.length) return;
    const n = nodes.length, m = edges.length;
    clearAll(); render({}); fitView(); pushState();
    tell('clear', `User cleared the diagram (${n} nodes, ${m} edges removed).`, { nodes: n, edges: m });
  });
  document.querySelectorAll('.layout-btn').forEach(btn => btn.addEventListener('click', () => {
    const l = btn.dataset.layout; if (l === layout && !nodes.some(n => n.pinned)) return;
    if (!nodes.length) { layout = l; updateInfo(); return; }
    layout = l; relayout(true); render({ animateMove: true }); autoFit = true; fitView(); pushState();
    tell('set-layout', `User switched the layout to "${l}"${l === 'lanes' && !groups.length ? ' (no groups, so everything is in one lane)' : ''}.`, { layout: l });
  }));

  // =====================================================================
  // Data operations (shared by UI and functions)
  // =====================================================================
  function relayout(resetPins) { runLayout(resetPins); }

  function removeNodeData(id) {
    const i = nodes.findIndex(n => n.id === id); if (i < 0) return 0;
    nodes.splice(i, 1);
    const before = edges.length;
    edges = edges.filter(e => e.from !== id && e.to !== id);
    selection = selection && selection.type === 'node' && selection.id === id ? null : selection;
    // drop empty groups
    groups = groups.filter(g => nodes.some(n => n.group && findGroupId(n.group) === g.id));
    return before - edges.length;
  }
  function findGroupId(ref) { const g = findGroup(ref); return g ? g.id : null; }
  function clearAll() {
    nodes = []; edges = []; groups = []; selection = null; laneInfo = null;
    nodeEls.forEach(g => g.remove()); nodeEls.clear(); defs.innerHTML = ''; renderedEdgeKeys = new Set();
    groupsLayer.innerHTML = ''; edgesLayer.innerHTML = '';
  }

  // =====================================================================
  // State summary for the host/LLM
  // =====================================================================
  function structure() {
    return {
      layout, curve: defaultCurve,
      nodes: nodes.map(n => ({ id: n.id, label: n.label, type: n.type, shape: n.shape, color: n._color, group: n.group ? (findGroup(n.group) || {}).label || n.group : null, x: Math.round(n.x), y: Math.round(n.y) })),
      edges: edges.filter(e => !e._skip).map(e => ({ from: e.from, to: e.to, label: e.label, style: e.style })),
      groups: groups.map(g => ({ id: g.id, label: g.label, color: g.color, nodeIds: nodes.filter(n => n.group && findGroupId(n.group) === g.id).map(n => n.id) }))
    };
  }
  function pushState() {
    if (typeof mup === 'undefined') return;
    if (!nodes.length) { mup.updateState('Empty diagram', { nodes: 0, edges: 0, layout }); return; }
    const gs = groups.map(g => `${g.label}(${nodes.filter(n => n.group && findGroupId(n.group) === g.id).length})`);
    const ids = nodes.slice(0, 24).map(n => n.id).join(', ') + (nodes.length > 24 ? ', ...' : '');
    const summary = `${nodes.length} nodes, ${edges.filter(e => !e._skip).length} edges, ${layout} layout${gs.length ? '; groups: ' + gs.join(' | ') : ''}; node ids: ${ids}`;
    mup.updateState(summary.slice(0, 480), { nodes: nodes.length, edges: edges.length, layout, groups: gs.length });
  }

  // =====================================================================
  // MUP functions
  // =====================================================================
  function reg(name, usage, fn) {
    mup.registerFunction(name, async (p, source) => {
      try {
        if (typeof p === 'string') { try { p = JSON.parse(p); } catch (e) { p = {}; } }
        if (!p || typeof p !== 'object' || Array.isArray(p)) p = {};
        return await fn(p, source === 'llm');
      } catch (e) {
        return fail(`${name} could not be completed. Expected arguments: ${usage}`);
      }
    });
  }
  const summaryLine = () => `Diagram: ${nodes.length} nodes, ${edges.filter(e => !e._skip).length} edges, layout ${layout}.`;
  function parseLayout(v) { const k = String(v).trim().toLowerCase(); return LAYOUT_ALIASES[k] || null; }
  function applyEdgeFields(e, p, hints) {
    const st = pickEnum(p.style, STYLES); if (st.error) return `style ${st.error}`; if (st.value) e.style = st.value;
    const cu = pickEnum(p.curve, CURVES); if (cu.error) return `curve ${cu.error}`; if (cu.value) e.curve = cu.value;
    const di = pickEnum(p.direction, DIRECTIONS); if (di.error) return `direction ${di.error}`; if (di.value) e.direction = di.value;
    if (p.animated !== undefined) e.animated = p.animated === true || p.animated === 'true';
    if (p.color !== undefined && p.color !== '') { const c = toHex(String(p.color)); if (!c) return `colour "${String(p.color).slice(0, 20)}" not recognised (use hex like #3b82f6 or a CSS name)`; e.color = c; }
    return null;
  }

  reg('setDiagram', '{"nodes":[{"id":"a","label":"A"}],"edges":[{"from":"a","to":"b"}],"groups":[...]?,"layout":"tree|horizontal|lanes|force"?}', async (p, ai) => {
    let rawNodes = p.nodes, rawEdges = p.edges ?? p.links ?? p.connections ?? [];
    if (typeof rawNodes === 'string') { try { rawNodes = JSON.parse(rawNodes); } catch (e) {} }
    if (typeof rawEdges === 'string') { try { rawEdges = JSON.parse(rawEdges); } catch (e) { rawEdges = rawEdges.split(/\r?\n/).map(s => s.trim()).filter(Boolean); } }
    let rawGroups = p.groups ?? [];
    if (typeof rawGroups === 'string') { try { rawGroups = JSON.parse(rawGroups); } catch (e) { rawGroups = []; } }
    if (!Array.isArray(rawNodes) || !rawNodes.length) return fail('nodes must be a non-empty array. Example: {"nodes":[{"id":"web","label":"Web"},{"id":"api","label":"API"}],"edges":[{"from":"web","to":"api","label":"HTTPS"}]}');
    if (!Array.isArray(rawEdges)) return fail('edges must be an array of {from, to, label?}. Example: [{"from":"web","to":"api"}] (source/target also work).');
    if (!Array.isArray(rawGroups)) rawGroups = [];
    if (rawNodes.length > 150) return fail('At most 150 nodes are supported in one diagram.');
    let lay = layout;
    if (p.layout !== undefined && p.layout !== null && p.layout !== '') { lay = parseLayout(p.layout); if (!lay) return fail(`layout "${String(p.layout).slice(0, 20)}" is not valid. Use one of: ${LAYOUTS.join(', ')}.`); }
    let curve = defaultCurve;
    if (p.curve !== undefined && p.curve !== null && p.curve !== '') { const c = pickEnum(p.curve, CURVES); if (c.error) return fail(`curve ${c.error}`); curve = c.value; }

    const hints = [], newNodes = [], seen = new Set();
    for (let i = 0; i < rawNodes.length; i++) {
      const r = buildNode(rawNodes[i], i, hints);
      if (r.error) return fail(r.error + ' Nothing was changed.');
      if (seen.has(r.node.id)) return fail(`Duplicate node id "${r.node.id}" (nodes[${i}]). Ids must be unique. Nothing was changed.`);
      seen.add(r.node.id); newNodes.push(r.node);
    }
    const newGroups = [];
    for (const gi of rawGroups) {
      const o = typeof gi === 'string' ? { id: gi } : gi;
      const gid = normId(o && (o.id ?? o.name ?? o.label)); if (!gid) continue;
      let color; if (o.color) { color = toHex(String(o.color)); if (!color) hints.push(`group "${gid}": colour not recognised, automatic colour used`); }
      newGroups.push({ id: gid, label: String(o.label ?? gid).replace(/\s+/g, ' ').trim().slice(0, 60) || gid, color: color || PALETTE[newGroups.length % PALETTE.length], _box: null });
    }
    const newEdges = [];
    for (let i = 0; i < rawEdges.length; i++) { const r = buildEdge(rawEdges[i], i, hints); if (r.error) return fail(r.error + ' Nothing was changed.'); newEdges.push(r.edge); }

    // commit
    clearAll();
    nodes = newNodes; groups = newGroups; edges = newEdges; layout = lay; defaultCurve = curve;
    nodes.forEach(n => { if (n.group) { const g = findGroup(n.group); if (!g) { const ng = ensureGroup(n.group); hints.push(`group "${ng.label}" created from node "${n.id}"`); } } });
    const implicit = [];
    edges.forEach(e => {
      ['from', 'to'].forEach(k => {
        const hit = resolveNodeRef(e[k]);
        if (hit) { e[k] = hit.id; return; }
        const id = e[k]; nodes.push({ id, label: id, type: null, shape: null, color: null, group: null, highlight: false }); implicit.push(id);
      });
    });
    nodes.forEach(n => { n.w = 0; });
    relayout(true);
    render({ enterIds: new Set(nodes.map(n => n.id)), animateEdges: true, flashEdges: null });
    autoFit = true; fitView();
    pushState();
    if (ai) { flashNodes(nodes.map(n => n.id)); aiNote(`建立了流程圖：${nodes.length} 個節點，${edges.length} 條連線`); }
    const extra = [];
    if (implicit.length) extra.push(`Created ${implicit.length} node(s) from unknown edge ends: ${[...new Set(implicit)].join(', ')}.`);
    if (hints.length) extra.push(`Notes: ${hints.slice(0, 5).map(h => h.replace(/.$/, '')).join('; ')}.`);
    return ok(`Diagram set: ${nodes.length} nodes, ${edges.length} edges, layout ${layout}${groups.length ? `, groups: ${groups.map(g => g.label).join(', ')}` : ''}. Node ids: ${nodes.slice(0, 40).map(n => n.id).join(', ')}. ${extra.join(' ')}`.trim(), { nodeIds: nodes.map(n => n.id), layout, groups: groups.map(g => g.id) });
  });

  reg('addNode', '{"id":"cache","label":"Redis"?,"type":"cache"?,"shape":"..."?,"color":"#..."?,"group":"..."?}', async (p, ai) => {
    const id = normId(p.id ?? p.name ?? p.label);
    if (!id) return fail('id is required. Example: {"id":"cache","label":"Redis","type":"cache","group":"Data"}');
    if (getNode(id)) return fail(`Node "${id}" already exists. Use updateNode to change it, or pick another id. ${idsHint()}`);
    const hints = [];
    const r = buildNode({ ...p, id }, 0, hints);
    if (r.error) return fail(r.error);
    const n = r.node;
    if (n.group) ensureGroup(n.group);
    nodes.push(n); finalizeNode(n);
    relayout(false);
    render({ enterIds: new Set([id]), animateMove: true, ghosts: false });
    showChange([id]);
    if (ai) { flashNodes([id]); aiNote(`新增了節點「${n.label}」`); }
    pushState();
    return ok(`Node "${id}" added (${nodes.length} nodes). Connect it with addEdge, e.g. {"from":"${nodes.find(x => x.id !== id) ? nodes.find(x => x.id !== id).id : 'a'}","to":"${id}"}. ${hints.length ? 'Notes: ' + hints.map(h => h.replace(/.$/, '')).join('; ') + '.' : ''}`.trim(), { id, nodes: nodes.length });
  });

  reg('addEdge', '{"from":"a","to":"b","label":"..."?,"style":"solid|dashed|dotted"?,"animated":false?,"curve":"bezier|straight|step"?,"color":"#..."?,"direction":"forward|backward|both|none"?}', async (p, ai) => {
    const r = buildEdge(p, 0, []);
    if (r.error) return fail(r.error);
    const e = r.edge;
    const a = resolveNodeRef(e.from), b = resolveNodeRef(e.to);
    if (!a || !b) return fail(`${!a ? `Source "${e.from}"` : `Target "${e.to}"`} is not an existing node. ${idsHint()} Add it first with addNode.`);
    e.from = a.id; e.to = b.id;
    const msgErr = applyEdgeFields(e, p); if (msgErr) return fail(`Invalid ${msgErr}`);
    if (edges.some(x => x.from === e.from && x.to === e.to && x.label === e.label)) return fail(`An edge ${e.from} -> ${e.to}${e.label ? ` labelled "${e.label}"` : ''} already exists. Use updateEdge to change it.`);
    edges.push(e);
    relayout(false);
    render({ animateMove: true, animateEdges: true, flashEdges: ai ? new Set([e]) : null });
    showChange([a.id, b.id]);
    if (ai) aiNote(`連接了「${a.label}」與「${b.label}」`);
    pushState();
    return ok(`Edge ${e.from} -> ${e.to}${e.label ? ` ("${e.label}")` : ''} added. ${summaryLine()}`, { from: e.from, to: e.to, edges: edges.length });
  });

  function findEdges(p) {
    const f = resolveNodeRef(p.from ?? p.source ?? p.src), t = resolveNodeRef(p.to ?? p.target ?? p.dst);
    return { f, t, list: f && t ? edges.filter(e => e.from === f.id && e.to === t.id) : [] };
  }
  reg('updateEdge', '{"from":"a","to":"b","label":"..."?,"style":"..."?,"animated":true?,"curve":"..."?,"color":"..."?,"direction":"..."?,"match":"current label"?}', async (p, ai) => {
    const { f, t, list } = findEdges(p);
    if (!normId(p.from ?? p.source ?? p.src) || !normId(p.to ?? p.target ?? p.dst)) return fail('from and to are required. Example: {"from":"api","to":"db","label":"SQL"}');
    if (!f || !t) return fail(`${!f ? `Source "${normId(p.from ?? p.source)}"` : `Target "${normId(p.to ?? p.target)}"`} is not an existing node. ${idsHint()}`);
    let cand = list;
    if (!cand.length) return fail(`No edge ${f.id} -> ${t.id}. Existing edges from ${f.id}: ${edges.filter(e => e.from === f.id).map(e => `${e.from}->${e.to}`).join(', ') || '(none)'}. Use addEdge to create one.`);
    if (p.match !== undefined) cand = cand.filter(e => e.label === String(p.match));
    if (cand.length > 1 && p.match === undefined) cand = [cand[0]];
    if (!cand.length) return fail(`No edge ${f.id} -> ${t.id} with label "${String(p.match)}".`);
    const e = cand[0];
    const done = [];
    if (p.label !== undefined && p.label !== null) { e.label = String(p.label).replace(/\s+/g, ' ').trim().slice(0, 80); done.push('label'); }
    const before = JSON.stringify([e.style, e.curve, e.direction, e.animated, e.color]);
    const msgErr = applyEdgeFields(e, p); if (msgErr) return fail(`Invalid ${msgErr}`);
    if (JSON.stringify([e.style, e.curve, e.direction, e.animated, e.color]) !== before) done.push('style');
    if (!done.length) return fail('Nothing to change. Pass at least one of: label, style, animated, curve, color, direction. Example: {"from":"api","to":"db","label":"SQL"}');
    render({ flashEdges: ai ? new Set([e]) : null });
    if (ai) aiNote(`修改了「${f.label}」到「${t.label}」的連線`);
    pushState();
    return ok(`Edge ${e.from} -> ${e.to} updated (${done.join(', ')}).`, { from: e.from, to: e.to, label: e.label });
  });

  reg('removeEdge', '{"from":"a","to":"b","label":"..."?}', async (p, ai) => {
    if (!normId(p.from ?? p.source ?? p.src) || !normId(p.to ?? p.target ?? p.dst)) return fail('from and to are required. Example: {"from":"api","to":"cache"}');
    const { f, t, list } = findEdges(p);
    if (!f || !t) return fail(`${!f ? `Source "${normId(p.from ?? p.source)}"` : `Target "${normId(p.to ?? p.target)}"`} is not an existing node. ${idsHint()}`);
    let victims = list; if (p.label !== undefined && p.label !== '') victims = victims.filter(e => e.label === String(p.label));
    if (!victims.length) return fail(`No edge ${f.id} -> ${t.id}${p.label ? ` with label "${p.label}"` : ''}. Use getDiagram to list edges.`);
    edges = edges.filter(e => !victims.includes(e));
    relayout(false);
    render({ animateMove: true });
    showChange([]);
    if (ai) { flashNodes([f.id, t.id]); aiNote(`移除了 ${victims.length} 條連線`); }
    pushState();
    return ok(`Removed ${victims.length} edge(s) ${f.id} -> ${t.id}. ${summaryLine()}`, { removed: victims.length });
  });

  reg('updateNode', '{"id":"api","label":"..."?,"color":"#..."?,"type":"..."?,"shape":"..."?,"group":"..."?,"highlight":true?}', async (p, ai) => {
    const ref = p.id ?? p.nodeId;
    if (!normId(ref)) return fail(`id is required. ${idsHint()} Example: {"id":"api","label":"API v2","highlight":true}`);
    const n = resolveNodeRef(ref);
    if (!n) return fail(`Node "${normId(ref)}" not found. ${idsHint()}`);
    const done = [], hints = [];
    if (p.label !== undefined && p.label !== null) { const l = String(p.label).replace(/\s+/g, ' ').trim().slice(0, 120); if (!l) return fail('label cannot be empty.'); n.label = l; done.push('label'); }
    if (p.color !== undefined && p.color !== '') { const c = toHex(String(p.color)); if (!c) return fail(`colour "${String(p.color).slice(0, 20)}" not recognised. Use hex like "#3b82f6" or a CSS name like "teal".`); n.color = c; done.push('color'); }
    if (p.type !== undefined && p.type !== '') { const t = pickEnum(p.type, Object.keys(TYPES)); if (t.error) return fail(`type ${t.error}`); n.type = t.value; n.shape = null; done.push('type'); }
    if (p.shape !== undefined && p.shape !== '') { const s = pickEnum(p.shape, SHAPES); if (s.error) return fail(`shape ${s.error}`); n.shape = s.value; done.push('shape'); }
    if (p.group !== undefined && p.group !== null) { const gname = normId(p.group); if (gname) { const g = ensureGroup(gname); n.group = g.id; } else n.group = null; groups = groups.filter(g => nodes.some(x => x.group && findGroupId(x.group) === g.id)); done.push('group'); }
    if (p.highlight !== undefined) { n.highlight = p.highlight === true || p.highlight === 'true'; done.push(`highlight=${n.highlight}`); }
    if (!done.length) return fail('Nothing to change. Pass at least one of: label, color, type, shape, group, highlight. Example: {"id":"' + n.id + '","highlight":true}');
    const structural = done.some(d => /label|type|shape|group/.test(d));
    n.w = 0; finalizeNode(n);
    if (structural) relayout(false);
    rerenderNode(n);
    render({ animateMove: structural });
    showChange([n.id]);
    if (ai) { flashNodes([n.id]); aiNote(p.highlight === true || p.highlight === 'true' ? `標示了節點「${n.label}」` : `修改了節點「${n.label}」`); }
    pushState();
    return ok(`Node "${n.id}" updated: ${done.join(', ')}.`, { id: n.id, label: n.label, color: n._color, group: n.group });
  });
  function rerenderNode(n) { const g = nodeEls.get(n.id); if (g) { g.remove(); nodeEls.delete(n.id); } }

  reg('removeNode', '{"id":"cache"}', async (p, ai) => {
    const ref = p.id ?? p.nodeId;
    if (!normId(ref)) return fail(`id is required. ${idsHint()} Example: {"id":"cache"}`);
    const n = resolveNodeRef(ref);
    if (!n) return fail(`Node "${normId(ref)}" not found. ${idsHint()}`);
    const cnt = removeNodeData(n.id);
    relayout(false);
    render({ animateMove: true, ghosts: true });
    showChange([]);
    if (ai) aiNote(`移除了節點「${n.label}」`);
    pushState();
    return ok(`Node "${n.id}" removed together with ${cnt} edge(s). ${summaryLine()} ${idsHint()}`, { removed: n.id, edgesRemoved: cnt, remaining: nodes.length });
  });

  reg('setLayout', '{"layout":"tree|horizontal|lanes|force","curve":"bezier|straight|step"?}', async (p, ai) => {
    if (p.layout === undefined || p.layout === null || p.layout === '') return fail(`layout is required: one of ${LAYOUTS.join(', ')}. Example: {"layout":"horizontal"}`);
    const lay = parseLayout(p.layout);
    if (!lay) return fail(`layout "${String(p.layout).slice(0, 20)}" is not valid. Use one of: ${LAYOUTS.join(', ')}.`);
    if (p.curve !== undefined && p.curve !== '') { const c = pickEnum(p.curve, CURVES); if (c.error) return fail(`curve ${c.error}`); defaultCurve = c.value; }
    layout = lay;
    if (!nodes.length) { updateInfo(); return ok(`Layout set to ${lay}; the diagram is empty.`); }
    relayout(true);
    render({ animateMove: true });
    autoFit = true; fitView();
    pushState();
    if (ai) aiNote(`改用「${LAYOUT_ZH[lay]}」版面`);
    const note = lay === 'lanes' && !groups.length ? ' (no groups defined, so everything sits in one lane; add groups to get layers)' : '';
    return ok(`Layout is now ${lay}${note}. ${summaryLine()}`, { layout: lay });
  });

  reg('getDiagram', 'no arguments', async () => {
    const s = structure();
    let data = s;
    if (JSON.stringify(s).length > 7000) data = { ...s, nodes: s.nodes.map(({ x, y, ...r }) => r), note: 'positions omitted to fit the size limit' };
    const gl = s.groups.map(g => `${g.label}[${g.nodeIds.join(',')}]`).join(' ');
    const nl = s.nodes.slice(0, 60).map(n => `${n.id}${n.type ? ':' + n.type : ''} "${n.label}"${n.group ? ' @' + n.group : ''}`).join('; ');
    const el2 = s.edges.slice(0, 80).map(e => `${e.from}->${e.to}${e.label ? ' "' + e.label + '"' : ''}`).join('; ');
    return ok(`Layout ${s.layout}. ${s.nodes.length} nodes: ${nl}${s.nodes.length > 60 ? '; ...' : ''}.\n${s.edges.length} edges: ${el2 || '(none)'}${s.edges.length > 80 ? '; ...' : ''}.${gl ? `\nGroups: ${gl}` : ''}`, data);
  });

  reg('clear', 'no arguments', async (p, ai) => {
    const n = nodes.length;
    clearAll(); render({}); fitView(); pushState();
    if (ai && n) aiNote('清空了流程圖');
    return ok(n ? `Diagram cleared (${n} nodes removed).` : 'The diagram was already empty.');
  });

  reg('fitView', 'no arguments', async () => {
    if (!nodes.length) return ok('Nothing to fit: the diagram is empty.');
    autoFit = true; fitView();
    return ok('View fitted to the whole diagram.');
  });

  function exportSvgString() {
    const th = theme();
    const b = bounds(true); const pad = 28;
    const w = Math.ceil(b.maxX - b.minX + pad * 2), h = Math.ceil(b.maxY - b.minY + pad * 2);
    const root = document.createElementNS(SVGNS, 'svg');
    root.setAttribute('xmlns', SVGNS); root.setAttribute('width', w); root.setAttribute('height', h);
    root.setAttribute('viewBox', `${Math.floor(b.minX - pad)} ${Math.floor(b.minY - pad)} ${w} ${h}`);
    el('rect', { x: Math.floor(b.minX - pad), y: Math.floor(b.minY - pad), width: w, height: h, fill: th.bg }, root);
    root.appendChild(defs.cloneNode(true));
    [groupsLayer, edgesLayer, nodesLayer].forEach(layer => {
      const c = layer.cloneNode(true);
      c.removeAttribute('class'); c.removeAttribute('id');
      c.querySelectorAll('.hit, .handle, .sel-ring, .ptr, .hl, .hl-line, .mark-under').forEach(x => x.remove());
      c.querySelectorAll('[style]').forEach(x => { const t = x.style.transform; x.removeAttribute('style'); if (t) x.setAttribute('transform', t.replace(/px/g, '')); });
      c.querySelectorAll('[class]').forEach(x => x.removeAttribute('class'));
      c.querySelectorAll('.edge-enter').forEach(x => x.classList.remove('edge-enter'));
      root.appendChild(c);
    });
    return { str: new XMLSerializer().serializeToString(root), w, h };
  }
  reg('exportSVG', 'no arguments', async () => {
    if (!nodes.length) return fail('Nothing to export: the diagram is empty. Create one with setDiagram first.');
    return { content: [{ type: 'text', text: exportSvgString().str }], isError: false };
  });
  reg('exportPNG', 'no arguments', async () => {
    if (!nodes.length) return fail('Nothing to export: the diagram is empty. Create one with setDiagram first.');
    const { str, w, h } = exportSvgString();
    return await new Promise((resolve) => {
      const url = URL.createObjectURL(new Blob([str], { type: 'image/svg+xml;charset=utf-8' }));
      const img = new Image();
      img.onload = () => {
        try {
          const sc = Math.min(2, 2400 / Math.max(w, h));
          const c = document.createElement('canvas'); c.width = Math.ceil(w * sc); c.height = Math.ceil(h * sc);
          const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
          URL.revokeObjectURL(url);
          resolve({ content: [{ type: 'text', text: `PNG ${c.width}x${c.height}` }, { type: 'image', data: c.toDataURL('image/png').split(',')[1], mimeType: 'image/png' }], isError: false });
        } catch (err) { URL.revokeObjectURL(url); resolve(fail('The PNG could not be rendered. Use getDiagram for the structure instead.')); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(fail('The PNG could not be rendered. Use getDiagram for the structure instead.')); };
      img.src = url;
    });
  });

  // brief highlight for model-driven changes
  function flashNodes(ids) {
    ids.forEach(id => { const g = nodeEls.get(id); if (!g) return; g.classList.remove('flash'); void g.getBoundingClientRect(); g.classList.add('flash'); setTimeout(() => g.classList.remove('flash'), 2900); });
  }

  // =====================================================================
  // Theme / lifecycle
  // =====================================================================
  function applyTheme(t) {
    const d = t === 'dark';
    document.body.classList.toggle('dark', d);
    if (d !== dark) { dark = d; if (nodes.length) rerenderAll(); }
  }
  mup.onThemeChange(applyTheme);
  mup.onReady((params) => {
    if (params && params.theme) applyTheme(params.theme);
    fitView(); updateInfo(); pushState();
  });
  applyViewBox();
  updateInfo();
})();
