import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vm from 'node:vm';

// ui/layout.js is plain pure functions; load it the way the browser does (a classic script) and read them back.
const source = fs.readFileSync(new URL('../../ui/layout.js', import.meta.url), 'utf8');
const context = vm.createContext({});
vm.runInContext(source + `
this.api = { layoutGeometry, panelHints, panelGridSize, arrangePanels, layoutDistribute, layoutIntegerize, layoutModeAfter,
  layoutForOpen, layoutForClose, layoutSavedIsManual, findFreeSpot, placePanel, normalizeSavedLayout, layoutCellsToUnits, layoutUnitsToCells, layoutRescaleColumns };`, context);
const raw = (context as unknown as { api: Record<string, (...args: any[]) => any> }).api;
// results are cloned into this realm: objects made inside a vm context are not deep-equal to ours (JSON turns Infinity into null, so hints are read through `hints`)
const api = Object.fromEntries(Object.entries(raw).map(([k, f]) => [k, (...args: any[]) => { const r = f(...args); return r === undefined ? r : JSON.parse(JSON.stringify(r)); }])) as typeof raw;
const hints = (grid: unknown, geo: unknown, contentH = 0) => raw.panelHints(grid, geo, contentH) as { minW: number; minH: number; maxW: number; maxH: number; prefW: number; prefH: number; aspect: number | null; rho: number };

type Box = { x: number; y: number; w: number; h: number };
type Item = Box & { id: string };
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

// The hints the manifests in mups/ carry (grid objects), so the arrangements below are the ones people get.
const G: Record<string, Record<string, number>> = {
  slides: { minWidth: 3, minHeight: 2, preferredWidth: 4, preferredHeight: 3, aspectRatio: 1.78 },
  pdf: { minWidth: 3, minHeight: 2, preferredWidth: 3, preferredHeight: 4 },
  notes: { minWidth: 2, minHeight: 2, preferredWidth: 3, preferredHeight: 3, maxWidth: 6, maxHeight: 5 },
  progress: { minWidth: 2, minHeight: 2, preferredWidth: 3, preferredHeight: 3, maxWidth: 4, maxHeight: 3 },
  timer: { minWidth: 2, minHeight: 2, preferredWidth: 2, preferredHeight: 3, maxWidth: 3, maxHeight: 4, aspectRatio: 0.8 },
  diagram: { minWidth: 2, minHeight: 2, preferredWidth: 3, preferredHeight: 3 },
  chess: { minWidth: 2, minHeight: 2, preferredWidth: 3, preferredHeight: 3, aspectRatio: 1 },
  voice: { minWidth: 1, minHeight: 1, preferredWidth: 2, preferredHeight: 2, maxWidth: 3, maxHeight: 2 },
  plain: { minWidth: 1, minHeight: 1, preferredWidth: 2, preferredHeight: 2 },
};
const panels = (...names: string[]) => names.map((n) => ({ id: n, grid: G[n] }));

// Canvas sizes (px, inside the dashboard's padding): the smallest supported window with the chat docked, a laptop, a full HD
// window with the chat docked, a 1440p window with the chat hidden, and a tall narrow one (the chat overlay mode on a phone-like window).
const CANVAS = { small: [860, 656], laptop: [950, 696], standard: [1489, 1020], wide: [2544, 1380], tall: [760, 1100] };
const geoOf = (name: keyof typeof CANVAS) => api.layoutGeometry(CANVAS[name][0], CANVAS[name][1]);

/** The invariants every arrangement must keep: inside the columns, no overlap, minimum sizes, and (unless it scrolls) inside the visible rows. */
function assertSound(res: { items: Item[]; scroll: boolean }, ps: { id: string; grid: any }[], geo: any) {
  assert.equal(res.items.length, ps.length);
  for (const it of res.items) {
    assert.ok(it.x >= 0 && it.y >= 0 && it.w >= 1 && it.h >= 1, `positive box ${JSON.stringify(it)}`);
    assert.ok(it.x + it.w <= geo.ucols, `${it.id} inside the columns: ${JSON.stringify(it)}`);
    if (!res.scroll) assert.ok(it.y + it.h <= geo.vrows, `${it.id} inside the visible rows: ${JSON.stringify(it)}`);
    const min = api.panelGridSize(ps.find((p) => p.id === it.id)!.grid, geo);
    assert.ok(it.w >= min.minW && it.h >= min.minH, `${it.id} keeps its minimum ${min.minW}x${min.minH}: ${JSON.stringify(it)}`);
  }
  for (let i = 0; i < res.items.length; i++) for (let j = i + 1; j < res.items.length; j++) assert.equal(overlap(res.items[i], res.items[j]), false, `${res.items[i].id} overlaps ${res.items[j].id}`);
}
const area = (items: Box[]) => items.reduce((a, b) => a + b.w * b.h, 0);
const px = (it: Box, geo: any) => ({ w: it.w * geo.unitW, h: it.h * geo.unitH });

describe('grid geometry', () => {
  it('derives cells from the canvas width and a whole number of rows from its height', () => {
    const wide = api.layoutGeometry(1169, 936);
    assert.equal(wide.cols, 5);
    assert.equal(wide.rows, 4);
    assert.ok(Math.abs(wide.cellH * wide.rows - 936) < wide.rows, 'rows fill the visible height');
    const small = api.layoutGeometry(849, 656);
    assert.equal(small.cols, 4);
    assert.equal(small.rows, 3);
  });

  it('keeps sane limits for tiny and huge canvases', () => {
    assert.equal(api.layoutGeometry(100, 100).cols, 2);
    assert.equal(api.layoutGeometry(100000, 800).cols, 12);
    assert.ok(api.layoutGeometry(300, 150).cellH >= 120);
  });

  it('splits every cell into four units, so a tile edge can sit on a quarter cell', () => {
    const g = api.layoutGeometry(1489, 1020);
    assert.equal(g.cols, 7);
    assert.equal(g.ucols, 28);
    assert.ok(Math.abs(g.unitW * g.ucols - 1489) < 1e-6, 'the units fill the width exactly');
    assert.ok(g.unitH * g.vrows <= 1020 && g.unitH * (g.vrows + 1) > 1020, 'vrows is what fits the visible height');
  });

  it('maps panel-shot --grid at its 1600x1000 window exactly as before (the viewport there is 1572x843: canvas 1141x783)', () => {
    const g = api.layoutGeometry(1141, 783);
    assert.deepEqual([g.cols, g.rows, Math.round(g.cellW * 10) / 10, g.cellH], [5, 3, 228.2, 261]);
    const box = api.layoutCellsToUnits({ x: 0, y: 0, w: 3, h: 3 }, g.ucols);
    assert.deepEqual(box, { x: 0, y: 0, w: 12, h: 12 });
    assert.equal(Math.round(box.w * g.unitW), 685);
    assert.equal(Math.round(box.h * g.unitH), 783);
  });
});

describe('what grid hints mean', () => {
  const geo = geoOf('standard');

  it('no maximum means no limit; a maximum is a size in cells', () => {
    const h = hints(G.plain, geo);
    assert.equal(h.maxW, Infinity);
    assert.equal(h.maxH, Infinity);
    const t = hints(G.timer, geo);
    assert.ok(Math.abs(t.maxW - (3 * geo.cellW - 12)) < 1e-6);
    assert.ok(Math.abs(t.maxH - (4 * geo.cellH - 12)) < 1e-6);
  });

  it('counts a hinted minimum at 160 x 150 px per cell, and never below the manifest minimum', () => {
    const h = hints({ minWidth: 2, minHeight: 2 }, geo);
    assert.deepEqual([h.minW, h.minH], [320, 300]);
    assert.equal(hints({ minWidth: 0, minHeight: 0 }, geo).minW, 160, 'a minimum of 0 (headless) is treated as 1');
    assert.equal(hints(undefined, geo).minW, 160);
  });

  it('takes the shape from aspectRatio, else from the preferred size', () => {
    assert.equal(hints(G.chess, geo).aspect, 1);
    assert.equal(hints(G.slides, geo).rho, 1.78);
    assert.equal(hints(G.plain, geo).aspect, null);
    assert.ok(hints(G.pdf, geo).rho < 1, 'a 3x4 preferred size is a tall panel');
    assert.equal(hints({ minWidth: 1, minHeight: 1, aspectRatio: -3 }, geo).aspect, null, 'nonsense is ignored');
  });

  it('a panel that measured its content asks for that much height, up to 65% of the canvas', () => {
    assert.equal(hints(G.plain, geo, 400).minH, 439);
    assert.equal(hints(G.plain, geo, 5000).minH, 0.65 * geo.H);
  });

  it('panelGridSize is the preferred size in units: at most half the columns wide, never below the minimum, never taller than the screen', () => {
    const s = api.panelGridSize({ minWidth: 1, minHeight: 1, preferredWidth: 4, preferredHeight: 9 }, geo);
    assert.equal(s.w, geo.ucols / 2);
    assert.equal(s.h, geo.vrows);
    const m = api.panelGridSize({ minWidth: 3, minHeight: 2 }, geo);
    assert.ok(m.minW >= 9 && m.minH >= 6);
    assert.ok(m.w >= m.minW && m.h >= m.minH);
  });
});

describe('automatic arrangement', () => {
  it('one panel without a maximum takes the whole canvas', () => {
    for (const name of ['standard', 'wide', 'small', 'tall'] as const) {
      const geo = geoOf(name);
      const res = api.arrangePanels(panels('diagram'), geo);
      assertSound(res, panels('diagram'), geo);
      assert.deepEqual(res.items[0], { id: 'diagram', x: 0, y: 0, w: geo.ucols, h: geo.vrows }, name);
    }
  });

  it('one compact panel keeps its size and sits in the middle', () => {
    const geo = geoOf('wide');
    const [it] = api.arrangePanels(panels('timer'), geo).items;
    const size = px(it, geo);
    assert.ok(size.w <= 3 * geo.cellW + geo.unitW, `timer is at most 3 cells wide: ${size.w}`);
    assert.ok(size.h <= 4 * geo.cellH + geo.unitH, `timer is at most 4 cells tall: ${size.h}`);
    assert.ok(Math.abs(it.x - (geo.ucols - it.w - it.x)) <= 1, 'centred across');
    assert.ok(Math.abs(it.y - (geo.vrows - it.h - it.y)) <= 1, 'centred down');
    const voice = api.arrangePanels(panels('voice'), geo).items[0];
    assert.ok(px(voice, geo).h <= 2 * geo.cellH + geo.unitH, 'a voice control stays two cells tall');
  });

  it('a square panel keeps close to its shape even on a wide canvas', () => {
    const geo = geoOf('wide');
    const [it] = api.arrangePanels(panels('chess'), geo).items;
    const s = px(it, geo);
    const bodyRatio = (s.w - 12) / (s.h - 12 - 39);
    assert.ok(bodyRatio <= 1.5 + 0.05 && bodyRatio >= 1 / 1.5 - 0.05, `chess body ${bodyRatio.toFixed(2)}`);
    assert.ok(s.w < geo.W, 'it does not take the full width');
  });

  it('two panels share the canvas side by side, or stacked when the canvas is taller than wide', () => {
    for (const name of ['standard', 'wide', 'laptop'] as const) {
      const geo = geoOf(name);
      const ps = panels('pdf', 'diagram');
      const res = api.arrangePanels(ps, geo);
      assertSound(res, ps, geo);
      assert.equal(res.items[0].y, res.items[1].y, `${name}: same top`);
      assert.ok(res.items[0].x < res.items[1].x, `${name}: first panel on the left`);
      assert.equal(area(res.items), geo.ucols * geo.vrows, `${name}: fills the canvas`);
    }
    const tall = geoOf('tall');
    const ps = panels('pdf', 'diagram');
    const res = api.arrangePanels(ps, tall);
    assertSound(res, ps, tall);
    assert.equal(res.items[0].x, res.items[1].x, 'tall: same left edge');
    assert.ok(res.items[0].y < res.items[1].y, 'tall: first panel on top');
    assert.equal(area(res.items), tall.ucols * tall.vrows, 'tall: fills the canvas');
  });

  it('three panels fill the canvas in a tidy cut (no gaps, aligned edges)', () => {
    for (const name of ['standard', 'wide', 'laptop', 'tall'] as const) {
      const geo = geoOf(name);
      const ps = panels('progress', 'notes', 'diagram');
      const res = api.arrangePanels(ps, geo);
      assertSound(res, ps, geo);
      // progress and notes are capped (4x4 and 6x5 cells), so the canvas is full only where the cap allows
      const canvas = geo.ucols * geo.vrows;
      assert.ok(area(res.items) >= 0.8 * canvas, `${name}: ${(100 * area(res.items) / canvas).toFixed(0)}% used`);
    }
    const geo = geoOf('standard');
    const ps = panels('diagram', 'chess', 'pdf');
    const res = api.arrangePanels(ps, geo);
    assertSound(res, ps, geo);
    assert.equal(area(res.items), geo.ucols * geo.vrows, 'uncapped panels cover the canvas exactly');
  });

  it('four panels make two rows of two on a standard canvas', () => {
    const geo = geoOf('standard');
    const ps = panels('diagram', 'pdf', 'plain', 'notes');
    const res = api.arrangePanels(ps, geo);
    assertSound(res, ps, geo);
    const rows = new Map<number, number>();
    for (const it of res.items as Item[]) rows.set(it.y, (rows.get(it.y) || 0) + 1);
    assert.deepEqual([...rows.values()], [2, 2]);
  });

  it('seven panels fit a large canvas without scrolling, and scroll a small one without going below any minimum', () => {
    const seven = panels('slides', 'pdf', 'notes', 'progress', 'timer', 'diagram', 'chess');
    for (const name of ['standard', 'wide'] as const) {
      const geo = geoOf(name);
      const res = api.arrangePanels(seven, geo);
      assertSound(res, seven, geo);
      assert.equal(res.scroll, false, `${name} does not scroll`);
    }
    const geo = geoOf('small');
    const res = api.arrangePanels(seven, geo);
    assertSound(res, seven, geo);
    assert.equal(res.scroll, true, 'small scrolls');
    assert.ok(Math.max(...res.items.map((i: Item) => i.y + i.h)) > geo.vrows);
    for (const it of res.items) assert.ok(px(it, geo).w >= 320, `${it.id} is not narrower than a usable panel: ${px(it, geo).w}`);
  });

  it('a compact panel next to a large one stays compact while the large one takes the rest', () => {
    const geo = geoOf('wide');
    const ps = panels('chess', 'timer');
    const res = api.arrangePanels(ps, geo);
    assertSound(res, ps, geo);
    const chess = res.items.find((i: Item) => i.id === 'chess')!;
    const timer = res.items.find((i: Item) => i.id === 'timer')!;
    assert.ok(px(timer, geo).w <= 3 * geo.cellW + geo.unitW);
    assert.ok(px(timer, geo).h <= 4 * geo.cellH + geo.unitH);
    assert.ok(chess.w * chess.h > 2 * timer.w * timer.h, 'the chessboard gets the space');
    // short progress list + voice control + a big diagram
    const mixed = panels('progress', 'voice', 'diagram');
    const m = api.arrangePanels(mixed, geo);
    assertSound(m, mixed, geo);
    const voice = m.items.find((i: Item) => i.id === 'voice')!;
    const diagram = m.items.find((i: Item) => i.id === 'diagram')!;
    assert.ok(px(voice, geo).h <= 2 * geo.cellH + geo.unitH);
    assert.ok(diagram.w * diagram.h > voice.w * voice.h * 3);
  });

  it('never makes a tile smaller than the panel asked, from the smallest window to the largest', () => {
    for (const name of Object.keys(CANVAS) as (keyof typeof CANVAS)[]) {
      const geo = geoOf(name);
      for (let n = 1; n <= 9; n++) {
        const names = ['slides', 'pdf', 'notes', 'progress', 'timer', 'diagram', 'chess', 'voice', 'plain'].slice(0, n);
        const ps = panels(...names);
        assertSound(api.arrangePanels(ps, geo), ps, geo);
      }
    }
  });

  it('keeps the order the panels were opened in and gives the same answer for the same input', () => {
    const geo = geoOf('standard');
    const ps = panels('diagram', 'pdf', 'plain');
    const a = api.arrangePanels(ps, geo);
    assert.deepEqual(a, api.arrangePanels(ps, geo));
    assert.equal(a.items[0].x, 0);
    assert.equal(a.items[0].y, 0);
  });

  it('survives a canvas smaller than a single minimum and many panels', () => {
    const geo = api.layoutGeometry(300, 200);
    const res = api.arrangePanels(panels('slides', 'pdf'), geo);
    assert.equal(res.items.length, 2);
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, grid: G.plain }));
    const big = api.arrangePanels(many, geoOf('standard'));
    assert.equal(big.items.length, 30);
    for (let i = 0; i < 30; i++) for (let j = i + 1; j < 30; j++) assert.equal(overlap(big.items[i], big.items[j]), false);
  });

  it('a panel that asks for more height (its content) is given it', () => {
    const geo = geoOf('standard');
    const base = api.arrangePanels([{ id: 'a', grid: G.plain }, { id: 'b', grid: G.plain }], geo);
    const tall = api.arrangePanels([{ id: 'a', grid: G.plain, contentH: 900 }, { id: 'b', grid: G.plain }], geo);
    assert.ok(tall.items[0].h * geo.unitH >= 0.6 * geo.H, 'a gets at least what it asked, within the 65% cap');
    assert.ok(base.items[0].h <= tall.items[0].h);
  });
});

describe('who arranges', () => {
  const geo = geoOf('standard');

  it('only the person or the model moving panels, or a saved layout coming back, make it manual', () => {
    for (const e of ['user-moved', 'user-resized', 'model-layout']) assert.equal(api.layoutModeAfter('auto', e), 'manual', e);
    assert.equal(api.layoutModeAfter('auto', 'restored', 2), 'manual');
    assert.equal(api.layoutModeAfter('auto', 'restored', 0), 'auto');
    assert.equal(api.layoutModeAfter('manual', 'restored', 0), 'manual');
    assert.equal(api.layoutModeAfter('auto', 'panel-opened'), 'auto');
    assert.equal(api.layoutModeAfter('manual', 'panel-opened'), 'manual');
    assert.equal(api.layoutModeAfter('manual', 'panel-closed'), 'manual');
  });

  it('the person chooses 自動排列, or closes the last panel: automatic again', () => {
    assert.equal(api.layoutModeAfter('manual', 'choose-auto'), 'auto');
    assert.equal(api.layoutModeAfter('manual', 'all-closed'), 'auto');
  });

  it('opening a panel in an automatic arrangement tiles everything again', () => {
    const open = panels('diagram', 'notes');
    const current = api.arrangePanels(open.slice(0, 1), geo).items;
    const placed = api.layoutForOpen('auto', current, open, 'notes', geo);
    const all = [placed.box, ...placed.others];
    assertSound({ items: all, scroll: placed.scroll }, open, geo);
    assert.deepEqual(all.sort((a: Item, b: Item) => a.id.localeCompare(b.id)), api.arrangePanels(open, geo).items.sort((a: Item, b: Item) => a.id.localeCompare(b.id)));
    assert.notDeepEqual(placed.others[0], current[0], 'the panel that was there moved over');
  });

  it('opening a panel next to the person\'s arrangement leaves every panel where it is', () => {
    const mine: Item[] = [{ id: 'a', x: 2, y: 3, w: 9, h: 7 }, { id: 'b', x: 14, y: 0, w: 8, h: 12 }];
    const open = [{ id: 'a', grid: G.plain }, { id: 'b', grid: G.plain }, { id: 'c', grid: G.notes }];
    const placed = api.layoutForOpen('manual', mine, open, 'c', geo);
    assert.deepEqual(placed.others, [], 'nothing else moves');
    for (const m of mine) assert.equal(overlap(placed.box, m), false, `new panel overlaps ${m.id}`);
    assert.ok(placed.box.x >= 0 && placed.box.x + placed.box.w <= geo.ucols);
  });

  it('closing a panel re-flows the others only in an automatic arrangement', () => {
    const left = panels('diagram', 'notes');
    assert.deepEqual(api.layoutForClose('auto', left, geo), api.arrangePanels(left, geo).items);
    assert.deepEqual(api.layoutForClose('manual', left, geo), []);
    assert.deepEqual(api.layoutForClose('auto', [], geo), []);
  });

  it('returning to automatic gives the arrangement a fresh start would give', () => {
    const open = panels('diagram', 'notes', 'chess');
    assert.equal(api.layoutModeAfter('manual', 'choose-auto'), 'auto');
    const first = api.arrangePanels(open, geo);
    const again = api.arrangePanels(open, geo);
    assert.deepEqual(first, again);
  });
});

describe('column and row distribution', () => {
  it('splits by weight within the limits and leaves the rest empty when everything is capped', () => {
    assert.deepEqual(api.layoutDistribute(100, [1, 1], [0, 0], [null, null].map(() => Infinity)).sizes, [50, 50]);
    const capped = api.layoutDistribute(100, [1, 1], [10, 10], [20, 30]);
    assert.deepEqual(capped.sizes, [20, 30]);
    const lowered = api.layoutDistribute(100, [1, 9], [40, 0], [Infinity, Infinity]);
    assert.deepEqual(lowered.sizes, [40, 60]);
    const squeezed = api.layoutDistribute(50, [1, 1], [40, 40], [Infinity, Infinity]);
    assert.equal(squeezed.ok, false);
  });

  it('turns sizes into whole units that add up, without passing a cap', () => {
    const u = api.layoutIntegerize([10.4, 10.4, 10.4], 1, [Infinity, Infinity, Infinity]);
    assert.equal(u.reduce((a: number, b: number) => a + b, 0), 31);
    const capped = api.layoutIntegerize([10.5, 10.5], 1, [10, Infinity]);
    assert.ok(capped[0] <= 10);
    const lifted = api.layoutIntegerize([3.2, 8.8], 1, null, [4, 1]);
    assert.ok(lifted[0] >= 4 && lifted[0] + lifted[1] === 12);
  });
});

describe('placement next to a hand-made arrangement', () => {
  const geo = { ucols: 20, vrows: 16, unitW: 58, unitH: 58 };
  const size = (w: number, h: number, minW = 1, minH = 1) => ({ w, h, minW, minH });

  it('puts the first panel top-left and fills the canvas row by row without overlap', () => {
    const nodes: Box[] = [];
    for (const s of [size(12, 12), size(8, 12), size(8, 8), size(8, 8)]) {
      const box = api.placePanel(nodes, s, geo);
      for (const n of nodes) assert.equal(overlap(box, n), false, `${JSON.stringify(box)} overlaps ${JSON.stringify(n)}`);
      assert.ok(box.x >= 0 && box.x + box.w <= geo.ucols);
      nodes.push(box);
    }
    assert.deepEqual(nodes[0], { x: 0, y: 0, w: 12, h: 12 });
    assert.deepEqual(nodes[1], { x: 12, y: 0, w: 8, h: 12 });
  });

  it('shrinks towards the minimum to stay on screen, but not below half the preferred area', () => {
    const nodes: Box[] = [{ x: 0, y: 0, w: 12, h: 16 }];
    assert.deepEqual(api.placePanel(nodes, size(12, 12), geo), { x: 12, y: 0, w: 8, h: 12 });
    const crowded: Box[] = [{ x: 0, y: 0, w: 16, h: 16 }];
    const below = api.placePanel(crowded, size(12, 12, 12, 12), geo);
    assert.deepEqual(below, { x: 0, y: 16, w: 12, h: 12 });
  });

  it('never returns a spot outside the columns, even when the preferred width equals the column count', () => {
    const box = api.placePanel([], size(20, 8), geo);
    assert.deepEqual(box, { x: 0, y: 0, w: 20, h: 8 });
    assert.equal(api.findFreeSpot([], 3, 4, 1, null), null);
  });
});

describe('saved layouts', () => {
  it('keeps a current layout as it is (clamped to the columns)', () => {
    const { layout, legacy } = api.normalizeSavedLayout([{ id: 'a', x: 1, y: 2, w: 2, h: 2 }, { id: 'b', x: 4, y: 0, w: 3, h: 1 }], 5);
    assert.equal(legacy, false);
    assert.deepEqual(layout, [{ id: 'a', x: 1, y: 2, w: 2, h: 2 }, { id: 'b', x: 2, y: 0, w: 3, h: 1 }]);
  });

  it('keeps quarter cells (what a hand-made arrangement is saved in) and rounds anything finer', () => {
    const { layout } = api.normalizeSavedLayout([{ id: 'a', x: 1.25, y: 0.5, w: 2.75, h: 3.1 }], 7);
    assert.deepEqual(layout, [{ id: 'a', x: 1.25, y: 0.5, w: 2.75, h: 3 }]);
  });

  it('drops the old Chat and MUPs cells, forgets default 1x1 sizes and shifts the rest left', () => {
    const old = [
      { id: '__manager__', x: 0, y: 0, w: 1, h: 1 },
      { id: 'mup-chat', x: 1, y: 0, w: 1, h: 1 },
      { id: 'mup-progress', x: 2, y: 0, w: 1, h: 1 },
      { id: 'mup-slides', x: 3, y: 0, w: 2, h: 2 },
    ];
    const { layout, legacy } = api.normalizeSavedLayout(old, 5);
    assert.equal(legacy, true);
    assert.deepEqual(layout, [{ id: 'mup-slides', x: 0, y: 0, w: 2, h: 2 }]);
  });

  it('survives garbage input', () => {
    assert.deepEqual(api.normalizeSavedLayout(undefined, 4), { layout: [], legacy: false });
    assert.deepEqual(api.normalizeSavedLayout([null, { x: 1 }], 4).layout, []);
  });

  it('an earlier session\'s layout (whole cells) is read as the person\'s arrangement, in units, and goes back out as cells', () => {
    const saved = [{ id: 'mup-slides', x: 0, y: 0, w: 3, h: 2 }, { id: 'mup-notes', x: 3, y: 0, w: 2, h: 3 }];
    const { layout } = api.normalizeSavedLayout(saved, 5);
    const units = layout.map((l: Item) => ({ id: l.id, ...api.layoutCellsToUnits(l, 20) }));
    assert.deepEqual(units, [{ id: 'mup-slides', x: 0, y: 0, w: 12, h: 8 }, { id: 'mup-notes', x: 12, y: 0, w: 8, h: 12 }]);
    assert.deepEqual(units.map((u: Item) => api.layoutUnitsToCells(u)), saved.map(({ id, ...b }) => b));
    assert.equal(api.layoutModeAfter('auto', 'restored', layout.length), 'manual');
  });

  it('only a layout this version marked as manual is kept; an older saved layout falls back to automatic', () => {
    assert.equal(api.layoutSavedIsManual([{ id: 'a', x: 0, y: 0, w: 3, h: 3 }]), false);
    assert.equal(api.layoutSavedIsManual([{ id: 'a', x: 0, y: 0, w: 3, h: 3, manual: true }]), true);
    assert.equal(api.layoutSavedIsManual([]), false);
    assert.equal(api.layoutSavedIsManual(undefined), false);
  });

  it('follows the column count when the window changes, keeping panels inside', () => {
    assert.deepEqual(api.layoutRescaleColumns({ x: 12, y: 2, w: 8, h: 6 }, 20, 28), { x: 17, y: 2, w: 11, h: 6 });
    assert.deepEqual(api.layoutRescaleColumns({ x: 12, y: 2, w: 8, h: 6 }, 28, 16), { x: 7, y: 2, w: 5, h: 6 });
    assert.deepEqual(api.layoutRescaleColumns({ x: 0, y: 0, w: 2, h: 2 }, 20, 20), { x: 0, y: 0, w: 2, h: 2 });
  });
});
