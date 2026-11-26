// ---- Grid geometry and panel placement (pure functions, no DOM access; unit-tested with node:vm) ----
//
// The canvas is a grid of abstract cells. The host picks the column count from the canvas width so that a cell is
// about LAYOUT_TARGET_CELL px wide, and the row height so that a whole number of rows fills the visible height.
// A panel's manifest.grid is a hint (spec section 4): preferred size when given, else the minimum, else a default.

const LAYOUT_TARGET_CELL = 220;
const LAYOUT_MIN_COLS = 2;
const LAYOUT_MAX_COLS = 12;
const LAYOUT_DEFAULT_W = 2;
const LAYOUT_DEFAULT_H = 2;
const LAYOUT_MIN_CELL_H = 120;

function layoutGeometry(width, height) {
  const w = Math.max(1, Number(width) || 0);
  const h = Math.max(1, Number(height) || 0);
  const cols = Math.min(LAYOUT_MAX_COLS, Math.max(LAYOUT_MIN_COLS, Math.round(w / LAYOUT_TARGET_CELL)));
  const cellW = w / cols;
  const rows = Math.max(2, Math.round(h / cellW));
  const cellH = Math.max(LAYOUT_MIN_CELL_H, Math.floor(h / rows));
  return { cols, rows, cellW, cellH };
}

function layoutPositiveInt(v) {
  return Number.isInteger(v) && v >= 1 ? v : null;
}

/**
 * Starting size of a panel in cells.
 * preferred size (or the minimum, or a 2x2 default when the manifest says only "1x1 at least"), kept within the canvas:
 * at most half the columns wide (so two panels fit side by side) and at most the visible rows tall.
 * An explicit preferred size of 1x1 is respected. Returns { w, h, minW, minH }.
 */
function panelGridSize(grid, geo) {
  const g = grid && typeof grid === 'object' ? grid : {};
  const minW = Math.min(geo.cols, layoutPositiveInt(g.minWidth) || 1);
  const minH = layoutPositiveInt(g.minHeight) || 1;
  let w = layoutPositiveInt(g.preferredWidth) || Math.max(minW, LAYOUT_DEFAULT_W);
  let h = layoutPositiveInt(g.preferredHeight) || Math.max(minH, LAYOUT_DEFAULT_H);
  w = Math.max(minW, Math.min(w, Math.ceil(geo.cols / 2), geo.cols));
  h = Math.max(minH, Math.min(h, geo.rows));
  return { w, h, minW, minH };
}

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
 * Where a new panel goes. The preferred size is tried first inside the visible rows; when the free space left on the
 * screen is smaller, the panel shrinks towards its minimum (never below half the preferred area); when nothing fits
 * on screen it takes its preferred size below the existing panels. Never overlaps `nodes`.
 */
function placePanel(nodes, size, geo) {
  const cands = [];
  for (let w = size.w; w >= size.minW; w--) {
    for (let h = size.h; h >= size.minH; h--) cands.push({ w, h });
  }
  cands.sort((a, b) => b.w * b.h - a.w * a.h || b.w - a.w);
  for (const c of cands) {
    if (c.w * c.h * 2 < size.w * size.h) continue;
    const spot = findFreeSpot(nodes, geo.cols, c.w, c.h, geo.rows);
    if (spot) return { x: spot.x, y: spot.y, w: c.w, h: c.h };
  }
  const spot = findFreeSpot(nodes, geo.cols, size.w, size.h, null) || { x: 0, y: 0 };
  return { x: spot.x, y: spot.y, w: size.w, h: size.h };
}

const LAYOUT_LEGACY_IDS = ['mup-chat', '__manager__'];

/**
 * Saved layouts written before the docked chat existed contain grid cells for the Chat and MUPs cards, and every
 * panel back then opened as 1x1 whatever its manifest said. For such a layout: drop the Chat and MUPs cells,
 * treat panels still at 1x1 as never sized (they keep the size and spot the new placement gave them), and shift the
 * rest left by the empty columns that remain. Every layout is clamped to the current column count.
 * Returns { layout, legacy }.
 */
function normalizeSavedLayout(layout, cols) {
  const list = Array.isArray(layout) ? layout : [];
  const legacy = list.some((l) => l && LAYOUT_LEGACY_IDS.includes(l.id));
  const kept = list
    .filter((l) => l && typeof l.id === 'string' && !LAYOUT_LEGACY_IDS.includes(l.id))
    .map((l) => ({ id: l.id, x: Math.max(0, l.x | 0), y: Math.max(0, l.y | 0), w: Math.max(1, l.w | 0 || 1), h: Math.max(1, l.h | 0 || 1) }))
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
