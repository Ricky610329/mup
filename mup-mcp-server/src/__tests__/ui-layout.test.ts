import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vm from 'node:vm';

// ui/layout.js is plain pure functions; load it the way the browser does (a classic script) and read them back.
const source = fs.readFileSync(new URL('../../ui/layout.js', import.meta.url), 'utf8');
const context = vm.createContext({});
vm.runInContext(source + '\nthis.api = { layoutGeometry, panelGridSize, findFreeSpot, placePanel, normalizeSavedLayout };', context);
const raw = (context as unknown as { api: Record<string, (...args: any[]) => any> }).api;
// results are cloned into this realm: objects made inside a vm context are not deep-equal to ours
const api = Object.fromEntries(Object.entries(raw).map(([k, f]) => [k, (...args: any[]) => { const r = f(...args); return r === undefined ? r : JSON.parse(JSON.stringify(r)); }])) as typeof raw;

type Box = { x: number; y: number; w: number; h: number };
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

describe('grid geometry', () => {
  it('derives columns from the canvas width and a whole number of rows from its height', () => {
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
});

describe('panel size from manifest.grid', () => {
  const geo = { cols: 5, rows: 4, cellW: 234, cellH: 234 };

  it('uses the preferred size, capped at half the columns wide and the visible rows tall', () => {
    assert.deepEqual(api.panelGridSize({ minWidth: 1, minHeight: 1, preferredWidth: 3, preferredHeight: 3 }, geo), { w: 3, h: 3, minW: 1, minH: 1 });
    assert.equal(api.panelGridSize({ minWidth: 1, minHeight: 1, preferredWidth: 4, preferredHeight: 9 }, geo).w, 3);
    assert.equal(api.panelGridSize({ minWidth: 1, minHeight: 1, preferredWidth: 4, preferredHeight: 9 }, geo).h, 4);
    assert.equal(api.panelGridSize({ minWidth: 1, minHeight: 1, preferredWidth: 3, preferredHeight: 3 }, { ...geo, cols: 4 }).w, 2);
  });

  it('respects an explicit preferred 1x1, but gives "min 1x1" without a preference a 2x2 default', () => {
    assert.deepEqual(api.panelGridSize({ minWidth: 1, minHeight: 1, preferredWidth: 1, preferredHeight: 1 }, geo), { w: 1, h: 1, minW: 1, minH: 1 });
    assert.deepEqual(api.panelGridSize({ minWidth: 1, minHeight: 1 }, geo), { w: 2, h: 2, minW: 1, minH: 1 });
    assert.deepEqual(api.panelGridSize(undefined, geo), { w: 2, h: 2, minW: 1, minH: 1 });
  });

  it('never goes below the minimum, and treats a minimum of 0 (headless) as 1', () => {
    assert.deepEqual(api.panelGridSize({ minWidth: 2, minHeight: 2 }, geo), { w: 2, h: 2, minW: 2, minH: 2 });
    const tall = api.panelGridSize({ minWidth: 1, minHeight: 6 }, geo);
    assert.equal(tall.h, 6);
    assert.equal(api.panelGridSize({ minWidth: 0, minHeight: 0 }, geo).minW, 1);
  });
});

describe('placement', () => {
  const geo = { cols: 5, rows: 4, cellW: 234, cellH: 234 };
  const size = (w: number, h: number, minW = 1, minH = 1) => ({ w, h, minW, minH });

  it('puts the first panel top-left and fills the canvas row by row without overlap', () => {
    const nodes: Box[] = [];
    for (const s of [size(3, 3), size(2, 3), size(2, 2), size(2, 2)]) {
      const box = api.placePanel(nodes, s, geo);
      for (const n of nodes) assert.equal(overlap(box, n), false, `${JSON.stringify(box)} overlaps ${JSON.stringify(n)}`);
      assert.ok(box.x >= 0 && box.x + box.w <= geo.cols);
      nodes.push(box);
    }
    assert.deepEqual(nodes[0], { x: 0, y: 0, w: 3, h: 3 });
    assert.deepEqual(nodes[1], { x: 3, y: 0, w: 2, h: 3 });
  });

  it('shrinks towards the minimum to stay on screen, but not below half the preferred area', () => {
    const nodes: Box[] = [{ x: 0, y: 0, w: 3, h: 4 }];
    // 2 columns remain: a 3x3 panel with min width 1 becomes 2x3 on screen (area 6 >= 4.5)
    assert.deepEqual(api.placePanel(nodes, size(3, 3), geo), { x: 3, y: 0, w: 2, h: 3 });
    // a panel that cannot get half of its area on screen goes below at its preferred size
    const crowded: Box[] = [{ x: 0, y: 0, w: 4, h: 4 }];
    const below = api.placePanel(crowded, size(3, 3, 3, 3), geo);
    assert.deepEqual(below, { x: 0, y: 4, w: 3, h: 3 });
  });

  it('never returns a spot outside the columns, even when the preferred width equals the column count', () => {
    const box = api.placePanel([], size(5, 2), geo);
    assert.deepEqual(box, { x: 0, y: 0, w: 5, h: 2 });
    assert.equal(api.findFreeSpot([], 3, 4, 1, null), null);
  });
});

describe('saved layouts', () => {
  it('keeps a current layout as it is (clamped to the columns)', () => {
    const { layout, legacy } = api.normalizeSavedLayout([{ id: 'a', x: 1, y: 2, w: 2, h: 2 }, { id: 'b', x: 4, y: 0, w: 3, h: 1 }], 5);
    assert.equal(legacy, false);
    assert.deepEqual(layout, [{ id: 'a', x: 1, y: 2, w: 2, h: 2 }, { id: 'b', x: 2, y: 0, w: 3, h: 1 }]);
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
});
