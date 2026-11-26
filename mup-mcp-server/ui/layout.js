// ---- Grid geometry and automatic arrangement (pure functions, no DOM access; unit-tested with node:vm) ----
//
// Two units are in play.
//   cell: the public unit, about LAYOUT_TARGET_CELL px. manifest.grid, `set-layout`, `get-layout`, saved layouts and the
//         panel's gridAllocation all speak cells. The column count follows the canvas width and the cells fill it exactly,
//         so a cell is 210 to 240 px wide at any window size; the row height makes a whole number of rows fill the height.
//   unit: a quarter cell (LAYOUT_SUB per cell). GridStack works in units, so a tile edge can sit on any quarter cell and
//         two panels can share an odd number of cells evenly.
// Automatic arrangement (arrangePanels) tiles the canvas with the open panels, in the order they were opened.

const LAYOUT_TARGET_CELL = 220;
const LAYOUT_MIN_COLS = 2;
const LAYOUT_MAX_COLS = 12;
const LAYOUT_DEFAULT_W = 2;
const LAYOUT_DEFAULT_H = 2;
const LAYOUT_MIN_CELL_H = 120;
const LAYOUT_SUB = 4;

// A hinted minimum counts so many px per cell (the 220 px cell is a size to aim for, not the smallest usable one).
const LAYOUT_MIN_CELL_W_PX = 160;
const LAYOUT_MIN_CELL_H_PX = 150;
const LAYOUT_HEADER_PX = 39;      // name bar and frame lines inside a tile; the body (what a panel draws in) is the rest
const LAYOUT_GAP_PX = 12;         // visible gap between tiles (GridStack margin on both sides)
const LAYOUT_ASPECT_TOL = 1.15;   // a tile this close to the aspectRatio a panel states costs nothing
const LAYOUT_ASPECT_HARD = 1.5;   // and is never stretched beyond this factor from it (the rest of the slot stays empty)
const LAYOUT_SOFT_TOL = 1.6;      // proportions that are fine for panels that state no aspectRatio
const LAYOUT_SHARE_TOL = 1.6;     // a tile may take this factor more or less of the canvas than its preferred size's share, free of charge
const LAYOUT_TILE_TOL = 1.5;      // and no tile, whatever it holds, should be more elongated than this (width : height or the reverse)
const LAYOUT_SCROLL_ROW = 0.55;   // when scrolling cannot be avoided, a row is at least this share of the visible height
const LAYOUT_CONTENT_CAP = 0.65;  // a panel that asks for more height to show its content gets at most this share
const LAYOUT_MAX_COMPOSITIONS = 12; // above this many panels only evenly filled rows and columns are tried

function layoutGeometry(width, height) {
  const w = Math.max(1, Number(width) || 0);
  const h = Math.max(1, Number(height) || 0);
  const cols = Math.min(LAYOUT_MAX_COLS, Math.max(LAYOUT_MIN_COLS, Math.round(w / LAYOUT_TARGET_CELL)));
  const cellW = w / cols;
  const rows = Math.max(2, Math.round(h / cellW));
  const cellH = Math.max(LAYOUT_MIN_CELL_H, Math.floor(h / rows));
  const unitW = cellW / LAYOUT_SUB;
  const unitH = cellH / LAYOUT_SUB;
  return {
    cols, rows, cellW, cellH, sub: LAYOUT_SUB,
    W: w, H: h,
    ucols: cols * LAYOUT_SUB, unitW, unitH,
    vrows: Math.max(1, Math.floor(h / unitH + 1e-6)), // units of height that fit the visible canvas
  };
}

function layoutPositiveInt(v) {
  return Number.isInteger(v) && v >= 1 ? v : null;
}

function layoutPositiveNumber(v) {
  return typeof v === 'number' && isFinite(v) && v > 0 ? v : null;
}

/**
 * What a manifest's grid hints mean in px of the canvas at hand (a tile includes its name bar).
 *   minW, minH   usable minimum: minWidth x minHeight at LAYOUT_MIN_CELL_W_PX x LAYOUT_MIN_CELL_H_PX per cell
 *                (raised to contentH when the panel measured that its page needs more height)
 *   maxW, maxH   how far the panel is worth growing: maxWidth x maxHeight cells; no maximum means no limit
 *   prefW, prefH preferredWidth x preferredHeight cells (else the minimum, else 2x2)
 *   aspect       grid.aspectRatio (width / height of the panel's body), or null
 *   rho          the body shape the panel would like: aspect, else the shape of its preferred size
 */
function panelHints(grid, geo, contentH) {
  const g = grid && typeof grid === 'object' ? grid : {};
  const minCellsW = layoutPositiveInt(g.minWidth) || 1;
  const minCellsH = layoutPositiveInt(g.minHeight) || 1;
  let minW = Math.min(minCellsW * LAYOUT_MIN_CELL_W_PX, Math.max(80, geo.W - LAYOUT_GAP_PX - geo.unitW));
  let minH = Math.min(minCellsH * LAYOUT_MIN_CELL_H_PX, Math.max(80, geo.H - LAYOUT_GAP_PX - geo.unitH));
  if (contentH > 0) minH = Math.max(minH, Math.min(contentH + LAYOUT_HEADER_PX, LAYOUT_CONTENT_CAP * geo.H));
  const mw = layoutPositiveInt(g.maxWidth);
  const mh = layoutPositiveInt(g.maxHeight);
  const maxW = mw ? Math.max(minW, mw * geo.cellW - LAYOUT_GAP_PX) : Infinity;
  const maxH = mh ? Math.max(minH, mh * geo.cellH - LAYOUT_GAP_PX) : Infinity;
  const pw = layoutPositiveInt(g.preferredWidth) || Math.max(minCellsW, LAYOUT_DEFAULT_W);
  const ph = layoutPositiveInt(g.preferredHeight) || Math.max(minCellsH, LAYOUT_DEFAULT_H);
  const prefW = Math.min(maxW, Math.max(minW, pw * geo.cellW - LAYOUT_GAP_PX));
  const prefH = Math.min(maxH, Math.max(minH, ph * geo.cellH - LAYOUT_GAP_PX));
  let aspect = layoutPositiveNumber(g.aspectRatio);
  if (aspect) aspect = Math.min(5, Math.max(0.2, aspect));
  const rho = aspect || Math.min(3, Math.max(0.35, prefW / Math.max(60, prefH - LAYOUT_HEADER_PX)));
  return { minW, minH, maxW, maxH, prefW, prefH, aspect, rho };
}

/**
 * Starting size of a panel placed by hand-arranged (manual) layouts, in units: its preferred size, at most half the
 * columns wide (so two panels fit side by side), at most its maximum and the visible rows tall, at least its minimum.
 * Returns { w, h, minW, minH } in units.
 */
function panelGridSize(grid, geo) {
  const hs = panelHints(grid, geo, 0);
  const minW = Math.min(geo.ucols, Math.max(1, Math.ceil((hs.minW + LAYOUT_GAP_PX) / geo.unitW)));
  const minH = Math.max(1, Math.ceil((hs.minH + LAYOUT_GAP_PX) / geo.unitH));
  let w = Math.round((hs.prefW + LAYOUT_GAP_PX) / geo.unitW);
  let h = Math.round((hs.prefH + LAYOUT_GAP_PX) / geo.unitH);
  w = Math.max(minW, Math.min(w, Math.ceil(geo.ucols / 2)));
  h = Math.max(minH, Math.min(h, geo.vrows));
  return { w, h, minW, minH };
}

// ---- Automatic arrangement ----

/**
 * Split `total` over items in proportion to `weights`, each kept within [lo, hi] (hi may be Infinity).
 * When every item is capped the sizes add up to less than `total`. When the minimums exceed `total` each item gets its
 * minimum and ok is false.
 */
function layoutDistribute(total, weights, lo, hi) {
  const n = weights.length;
  const size = new Array(n).fill(0);
  const fixed = new Array(n).fill(false);
  let minSum = 0;
  for (let i = 0; i < n; i++) minSum += lo[i];
  if (minSum > total + 1e-6) return { sizes: lo.slice(), ok: false };
  for (let pass = 0; pass <= n; pass++) {
    let free = total;
    let wsum = 0;
    for (let i = 0; i < n; i++) { if (fixed[i]) free -= size[i]; else wsum += Math.max(weights[i], 1e-9); }
    if (wsum <= 0) break;
    let lowGap = 0;
    let highGap = 0;
    const want = new Array(n);
    for (let i = 0; i < n; i++) {
      if (fixed[i]) continue;
      want[i] = free * Math.max(weights[i], 1e-9) / wsum;
      if (want[i] < lo[i]) lowGap += lo[i] - want[i];
      else if (want[i] > hi[i]) highGap += want[i] - hi[i];
    }
    if (lowGap === 0 && highGap === 0) { for (let i = 0; i < n; i++) if (!fixed[i]) size[i] = want[i]; break; }
    for (let i = 0; i < n; i++) {
      if (fixed[i]) continue;
      if (lowGap >= highGap ? want[i] < lo[i] : want[i] > hi[i]) { size[i] = lowGap >= highGap ? lo[i] : hi[i]; fixed[i] = true; }
    }
  }
  return { sizes: size, ok: true };
}

/**
 * Floats to whole units: floor, then hand the remaining units to the largest fractions (never beyond a cap), then lift
 * anything under its floor (`lows`, in units) by taking units from the neighbour with the most to spare.
 */
function layoutIntegerize(values, unit, caps, lows) {
  const scaled = values.map((v) => v / unit);
  const out = scaled.map((v) => Math.floor(v + 1e-9));
  const target = Math.round(scaled.reduce((a, b) => a + b, 0) - 1e-9);
  let have = out.reduce((a, b) => a + b, 0);
  const order = scaled.map((v, i) => i).sort((a, b) => (scaled[b] - out[b]) - (scaled[a] - out[a]) || a - b);
  for (const i of order) {
    if (have >= target) break;
    if (caps && out[i] + 1 > Math.floor(caps[i] / unit + 1e-6)) continue;
    out[i]++; have++;
  }
  if (lows) {
    for (let i = 0; i < out.length; i++) {
      while (out[i] < lows[i]) {
        let donor = -1;
        for (let j = 0; j < out.length; j++) if (j !== i && out[j] - lows[j] > 0 && (donor < 0 || out[j] - lows[j] > out[donor] - lows[donor])) donor = j;
        if (donor < 0) break;
        out[donor]--; out[i]++;
      }
    }
  }
  return out;
}

/** px rounded up to whole units: a tile cannot be smaller than its minimum once it is snapped to the grid. */
function layoutQuant(px, unit) {
  return Math.ceil(px / unit - 1e-6) * unit;
}

function layoutDev(vw, vh, p) {
  const r = vw / Math.max(1, vh - LAYOUT_HEADER_PX);
  const tol = p.aspect ? LAYOUT_ASPECT_TOL : LAYOUT_SOFT_TOL;
  return Math.max(0, Math.abs(Math.log(r / p.rho)) - Math.log(tol));
}

/**
 * One candidate: panels (in order) cut into strips of `counts` panels each. rowsMode: strips are rows stacked top to
 * bottom; otherwise columns side by side. Returns the tiles in px (slot boxes, gaps included), their cost, and whether
 * every minimum is met.
 *  1. strip thickness follows the shape the panels in it would like, within the strip's min and max;
 *  2. along the strip each panel gets space in proportion to its natural size, within its own min, max and shape;
 *  3. what no panel can use (everything capped) stays as empty margin: strips are centred in the canvas.
 */
function layoutEvalStrips(P, counts, rowsMode, W, H, env) {
  const gap = env.gap;
  const HD = LAYOUT_HEADER_PX;
  const strips = [];
  let k = 0;
  for (const c of counts) { strips.push(P.slice(k, k + c)); k += c; }
  const thickTotal = rowsMode ? H : W;
  const crossUnit = rowsMode ? env.unitW : env.unitH;
  const thickUnit = rowsMode ? env.unitH : env.unitW;

  const tLo = [];
  const tHi = [];
  const tWeight = [];
  for (const S of strips) {
    let lo = 0;
    let hi = 0;
    for (const p of S) {
      lo = Math.max(lo, layoutQuant((rowsMode ? p.minH : p.minW) + gap, thickUnit));
      hi = Math.max(hi, (rowsMode ? p.maxH : p.maxW) + gap);
    }
    let nat;
    if (rowsMode) {
      let sr = 0;
      for (const p of S) sr += p.rho;
      nat = HD + (W - S.length * gap) / sr + gap;
    } else {
      let si = 0;
      for (const p of S) si += 1 / p.rho;
      nat = (H - S.length * (gap + HD)) / si + gap;
    }
    tLo.push(lo); tHi.push(hi); tWeight.push(Math.min(hi, Math.max(lo, nat)));
  }
  const thick = layoutDistribute(thickTotal, tWeight, tLo, tHi);
  let ok = thick.ok;
  const T = thick.sizes;

  const tiles = [];
  const stripTotals = [];
  strips.forEach((S, si) => {
    const t = T[si];
    const wts = [];
    const lo = [];
    const hi = [];
    for (const p of S) {
      if (rowsMode) {
        const body = Math.max(1, t - gap - HD);
        wts.push(p.rho * body + gap);
        lo.push(layoutQuant(p.minW + gap, crossUnit));
        hi.push(Math.min(p.maxW + gap, p.aspect ? LAYOUT_ASPECT_HARD * p.rho * body + gap : Infinity));
      } else {
        const vw = Math.max(1, t - gap);
        wts.push(HD + vw / p.rho + gap);
        lo.push(layoutQuant(p.minH + gap, crossUnit));
        hi.push(Math.min(p.maxH + gap, p.aspect ? HD + vw * LAYOUT_ASPECT_HARD / p.rho + gap : Infinity));
      }
    }
    const cross = layoutDistribute(rowsMode ? W : H, wts, lo, hi);
    if (!cross.ok) ok = false;
    let used = 0;
    S.forEach((p, j) => {
      const c = cross.sizes[j];
      let w;
      let h;
      if (rowsMode) {
        w = c;
        h = Math.min(t, p.maxH + gap, p.aspect ? HD + (c - gap) * LAYOUT_ASPECT_HARD / p.rho + gap : Infinity);
      } else {
        h = c;
        w = Math.min(t, p.maxW + gap, p.aspect ? LAYOUT_ASPECT_HARD * p.rho * Math.max(1, c - gap - HD) + gap : Infinity);
      }
      used += c;
      tiles.push({ p, strip: si, w, h });
    });
    stripTotals.push(used);
  });

  let waste = W * H;
  let shape = 0;
  let deficit = 0;
  let sumArea = 0;
  let sumPref = 0;
  for (const tl of tiles) { sumArea += (tl.w - gap) * (tl.h - gap); sumPref += tl.p.prefW * tl.p.prefH; }
  for (const tl of tiles) {
    const vw = tl.w - gap;
    const vh = tl.h - gap;
    waste -= vw * vh;
    shape += vw * vh * ((tl.p.aspect ? 2 : 0.6) * Math.pow(layoutDev(vw, vh, tl.p), 2)
      + 3 * Math.pow(Math.max(0, Math.abs(Math.log(vw / vh)) - Math.log(LAYOUT_TILE_TOL)), 2));
    // sizes stay in proportion to what the panels asked for: one panel does not squeeze the others
    const off = Math.max(0, Math.abs(Math.log((vw * vh / sumArea) / (tl.p.prefW * tl.p.prefH / sumPref))) - Math.log(LAYOUT_SHARE_TOL));
    shape += vw * vh * 0.5 * off * off;
    deficit += Math.max(0, tl.p.minW - vw) + Math.max(0, tl.p.minH - vh);
  }
  if (deficit > 0.5) ok = false;
  return { ok, cost: waste + shape, tiles, T, strips, stripTotals, rowsMode, counts, thickTotal };
}

function layoutCompositions(n) {
  const out = [];
  if (n <= LAYOUT_MAX_COMPOSITIONS) {
    for (let mask = 0; mask < (1 << (n - 1)); mask++) {
      const counts = [];
      let run = 1;
      for (let i = 0; i < n - 1; i++) {
        if (mask & (1 << i)) { counts.push(run); run = 1; } else run++;
      }
      counts.push(run);
      out.push(counts);
    }
  } else {
    for (let r = 1; r <= n; r++) {
      const base = Math.floor(n / r);
      const extra = n % r;
      out.push(Array.from({ length: r }, (_, i) => base + (i < extra ? 1 : 0)));
      if (extra) out.push(Array.from({ length: r }, (_, i) => base + (i >= r - extra ? 1 : 0)));
    }
  }
  return out.sort((a, b) => a.length - b.length);
}

/** Height (px) that a row-by-row arrangement needs when the visible height is not enough for every minimum; null when a row cannot fit its panels across. */
function layoutScrollHeight(P, counts, W, H, env) {
  let total = 0;
  let k = 0;
  for (const c of counts) {
    const S = P.slice(k, k + c);
    k += c;
    let minAcross = 0;
    let lo = 0;
    let sr = 0;
    for (const p of S) { minAcross += layoutQuant(p.minW + env.gap, env.unitW); lo = Math.max(lo, layoutQuant(p.minH + env.gap, env.unitH)); sr += p.rho; }
    if (minAcross > W + 1e-6) return null;
    const nat = LAYOUT_HEADER_PX + (W - S.length * env.gap) / sr + env.gap;
    total += Math.max(lo, Math.min(nat, LAYOUT_SCROLL_ROW * H));
  }
  return total;
}

/**
 * Turn the winning candidate into whole-unit boxes. Whatever the panels cannot use (everything capped) is left as margin
 * around the whole arrangement, which is centred; inside it tiles start at the top left of their strip.
 */
function layoutSnap(ev, geo, scroll) {
  const items = [];
  const rowsMode = ev.rowsMode;
  const gap = LAYOUT_GAP_PX;
  const thickUnit = rowsMode ? geo.unitH : geo.unitW;
  const crossUnit = rowsMode ? geo.unitW : geo.unitH;
  const thickCap = rowsMode ? geo.vrows : geo.ucols;
  const crossCap = rowsMode ? geo.ucols : geo.vrows;
  const need = (px, unit) => Math.max(1, Math.ceil((px + gap) / unit - 1e-6));
  const tLows = ev.strips.map((S) => Math.max(...S.map((p) => need(rowsMode ? p.minH : p.minW, thickUnit))));
  const Tu = layoutIntegerize(ev.T, thickUnit, null, tLows);
  const crossUnits = ev.strips.map((S, si) => {
    const mine = ev.tiles.filter((x) => x.strip === si);
    const caps = mine.map((x) => (rowsMode ? x.p.maxW : x.p.maxH) + gap);
    const lows = mine.map((x) => need(rowsMode ? x.p.minW : x.p.minH, crossUnit));
    return layoutIntegerize(mine.map((x) => (rowsMode ? x.w : x.h)), crossUnit, caps, lows);
  });
  const thickUsed = Tu.reduce((a, b) => a + b, 0);
  const crossUsed = Math.max(...crossUnits.map((c) => c.reduce((a, b) => a + b, 0)));
  const thickStart = scroll ? 0 : Math.max(0, Math.floor((thickCap - thickUsed) / 2));
  const crossStart = Math.max(0, Math.floor((crossCap - crossUsed) / 2));
  let t0 = thickStart;
  ev.strips.forEach((S, si) => {
    const mine = ev.tiles.filter((x) => x.strip === si);
    let c0 = crossStart;
    mine.forEach((tl, j) => {
      const own = rowsMode ? tl.h : tl.w;
      const ownLow = need(rowsMode ? tl.p.minH : tl.p.minW, thickUnit);
      const ownU = Math.max(Math.min(ownLow, Tu[si]), Math.min(Tu[si], Math.round(own / thickUnit)));
      const cu = crossUnits[si][j];
      items.push(rowsMode
        ? { id: tl.p.id, x: c0, y: t0, w: cu, h: ownU }
        : { id: tl.p.id, x: t0, y: c0, w: ownU, h: cu });
      c0 += cu;
    });
    t0 += Tu[si];
  });
  return { items, rowsUsed: thickStart + thickUsed };
}

/**
 * Tile the canvas with the panels, in the order given.
 *   panels: [{ id, grid, contentH? }]   grid is the manifest's grid object (any hint may be missing)
 *   geo:    layoutGeometry(...)
 * Candidates are cuts of the ordered list into rows (stacked) or into columns (side by side); every cut is laid out
 * with tiles of the shape each panel would like, and the one with the least empty canvas and the least stretching wins.
 * Panels never go below their minimum: when no candidate fits the visible height the panels are laid out in rows
 * as few as the width allows and the canvas scrolls. Returns { items: [{id, x, y, w, h}] in units, scroll, rowsUsed }.
 */
function arrangePanels(panels, geo) {
  const n = panels.length;
  if (n === 0) return { items: [], scroll: false, rowsUsed: 0 };
  const W = geo.W;
  const H = geo.H;
  const env = { gap: LAYOUT_GAP_PX, unitW: geo.unitW, unitH: geo.unitH };
  const P = panels.map((p) => ({ id: p.id, ...panelHints(p.grid, geo, p.contentH) }));
  const comps = layoutCompositions(n);

  let best = null;
  for (const rowsMode of [true, false]) {
    for (const counts of comps) {
      const ev = layoutEvalStrips(P, counts, rowsMode, W, H, env);
      if (!ev.ok) continue;
      if (!best || ev.cost < best.cost - 1) best = ev;
    }
  }
  if (best) {
    const snapped = layoutSnap(best, geo, false);
    return { items: snapped.items, scroll: false, rowsUsed: snapped.rowsUsed, mode: best.rowsMode ? 'rows' : 'columns', counts: best.counts };
  }

  let pick = null;
  for (const counts of comps) {
    const need = layoutScrollHeight(P, counts, W, H, env);
    if (need == null) continue;
    if (!pick || need < pick.need - 1) pick = { counts, need };
  }
  if (!pick) pick = { counts: P.map(() => 1), need: layoutScrollHeight(P, P.map(() => 1), W, H, env) || H };
  const ev = layoutEvalStrips(P, pick.counts, true, W, Math.max(H, pick.need), env);
  const snapped = layoutSnap(ev, geo, true);
  return { items: snapped.items, scroll: true, rowsUsed: snapped.rowsUsed, mode: 'rows', counts: pick.counts };
}

// ---- Placement among hand-arranged panels (manual layouts) ----

function layoutOverlaps(nodes, x, y, w, h) {
  for (const n of nodes) {
    if (x < n.x + n.w && x + w > n.x && y < n.y + n.h && y + h > n.y) return true;
  }
  return false;
}

/** First free spot (row by row) for a w x h box. limitRows: the box must end within that many rows (null: any row). */
function findFreeSpot(nodes, cols, w, h, limitRows) {
  if (w > cols) return null;
  let bottom = 0;
  for (const n of nodes) bottom = Math.max(bottom, n.y + n.h);
  const lastY = limitRows == null ? bottom : limitRows - h;
  for (let y = 0; y <= lastY; y++) {
    for (let x = 0; x + w <= cols; x++) {
      if (!layoutOverlaps(nodes, x, y, w, h)) return { x, y };
    }
  }
  return null;
}

/**
 * Where a new panel goes next to panels the person has arranged (units). The preferred size is tried first inside the
 * visible rows; when the free space left on the screen is smaller, the panel shrinks towards its minimum (never below
 * half the preferred area); when nothing fits on screen it takes its preferred size below the existing panels.
 * Never overlaps `nodes`.
 */
function placePanel(nodes, size, geo) {
  const cols = geo.ucols;
  const rows = geo.vrows;
  const cands = [];
  for (let w = size.w; w >= size.minW; w--) {
    for (let h = size.h; h >= size.minH; h--) cands.push({ w, h });
  }
  cands.sort((a, b) => b.w * b.h - a.w * a.h || b.w - a.w);
  for (const c of cands) {
    if (c.w * c.h * 2 < size.w * size.h) continue;
    const spot = findFreeSpot(nodes, cols, c.w, c.h, rows);
    if (spot) return { x: spot.x, y: spot.y, w: c.w, h: c.h };
  }
  const spot = findFreeSpot(nodes, cols, size.w, size.h, null) || { x: 0, y: 0 };
  return { x: spot.x, y: spot.y, w: size.w, h: size.h };
}

// ---- Who arranges: the system ('auto') or the person ('manual') ----

/**
 * The arrangement mode after an event.
 *   'user-moved', 'user-resized'  the person dragged or resized a panel
 *   'model-layout'                the model (set-layout) arranged panels explicitly
 *   'restored'                    a saved layout came back (restoredCount panels in it): somebody made it, so it is kept
 *   'choose-auto'                 the person chose 自動排列
 *   'all-closed'                  no panels are left, so there is nothing arranged any more
 * Opening and closing panels do not change the mode.
 */
function layoutModeAfter(mode, event, restoredCount) {
  switch (event) {
    case 'user-moved':
    case 'user-resized':
    case 'model-layout':
      return 'manual';
    case 'restored':
      return restoredCount > 0 ? 'manual' : mode;
    case 'choose-auto':
    case 'all-closed':
      return 'auto';
    default:
      return mode;
  }
}

/**
 * A panel opens. `current` are the boxes on the canvas now (units); `panels` the open panels in open order with the
 * new one last ({ id, grid, contentH? }). Automatic: the whole canvas is tiled again, `box` is the new panel's tile and
 * `others` where every panel goes. Manual: nothing that is there moves; the new panel takes the first free spot.
 */
function layoutForOpen(mode, current, panels, newId, geo) {
  if (mode === 'auto') {
    const plan = arrangePanels(panels, geo);
    return { box: plan.items.find((it) => it.id === newId), others: plan.items.filter((it) => it.id !== newId), scroll: plan.scroll };
  }
  const added = panels.find((p) => p.id === newId);
  const box = placePanel(current, panelGridSize(added && added.grid, geo), geo);
  return { box: { id: newId, ...box }, others: [], scroll: false };
}

/** A panel closed (`panels` are the ones left). Automatic: the others re-flow. Manual: nothing moves. */
function layoutForClose(mode, panels, geo) {
  return mode === 'auto' ? arrangePanels(panels, geo).items : [];
}

// ---- Layouts that cross the wire (cells) ----

const LAYOUT_LEGACY_IDS = ['mup-chat', '__manager__'];

function layoutQuarter(v, fallback) {
  const x = Number(v);
  return isFinite(x) ? Math.round(x * LAYOUT_SUB) / LAYOUT_SUB : fallback;
}

/**
 * Saved layouts written before the docked chat existed contain grid cells for the Chat and MUPs cards, and every
 * panel back then opened as 1x1 whatever its manifest said. For such a layout: drop the Chat and MUPs cells,
 * treat panels still at 1x1 as never sized (they keep the size and spot the new placement gave them), and shift the
 * rest left by the empty columns that remain. Every layout is clamped to the current column count.
 * Values are cells, to a quarter cell (earlier layouts hold whole cells). Returns { layout, legacy }.
 */
function normalizeSavedLayout(layout, cols) {
  const list = Array.isArray(layout) ? layout : [];
  const legacy = list.some((l) => l && LAYOUT_LEGACY_IDS.includes(l.id));
  const kept = list
    .filter((l) => l && typeof l.id === 'string' && !LAYOUT_LEGACY_IDS.includes(l.id))
    .map((l) => ({
      id: l.id,
      x: Math.max(0, layoutQuarter(l.x, 0)),
      y: Math.max(0, layoutQuarter(l.y, 0)),
      w: Math.max(1 / LAYOUT_SUB, layoutQuarter(l.w, 1) || 1),
      h: Math.max(1 / LAYOUT_SUB, layoutQuarter(l.h, 1) || 1),
    }))
    .filter((l) => !legacy || l.w > 1 || l.h > 1);
  if (legacy && kept.length > 0) {
    const shift = Math.min(...kept.map((l) => l.x));
    if (shift > 0) for (const l of kept) l.x -= shift;
  }
  for (const l of kept) {
    l.w = Math.min(l.w, cols);
    l.x = Math.min(l.x, cols - l.w);
  }
  return { layout: kept, legacy };
}

/** A saved layout counts as someone's arrangement only when it carries the `manual` mark this version writes; older ones fall back to automatic. */
function layoutSavedIsManual(layout) {
  return Array.isArray(layout) && layout.some((l) => l && l.manual === true);
}

function layoutCellsToUnits(box, ucols) {
  const w = Math.max(1, Math.min(ucols, Math.round(box.w * LAYOUT_SUB)));
  const x = Math.max(0, Math.min(ucols - w, Math.round(box.x * LAYOUT_SUB)));
  return { x, y: Math.max(0, Math.round(box.y * LAYOUT_SUB)), w, h: Math.max(1, Math.round(box.h * LAYOUT_SUB)) };
}

function layoutUnitsToCells(box) {
  return { x: box.x / LAYOUT_SUB, y: box.y / LAYOUT_SUB, w: box.w / LAYOUT_SUB, h: box.h / LAYOUT_SUB };
}

/** The person's arrangement when the column count changes (window or dock resized): x and width follow the columns. */
function layoutRescaleColumns(box, fromCols, toCols) {
  if (!fromCols || fromCols === toCols) return box;
  const k = toCols / fromCols;
  const w = Math.max(1, Math.min(toCols, Math.round(box.w * k)));
  return { x: Math.max(0, Math.min(toCols - w, Math.round(box.x * k))), y: box.y, w, h: box.h };
}
