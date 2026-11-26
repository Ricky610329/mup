import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vm from 'node:vm';
import { JSDOM } from 'jsdom';

// ui/icons.js: the inline icons and the identity of each panel (docs/DESIGN.md "Panel identity"). A classic script
// that the dashboard loads before app.js; run here the way the browser does, with a document that has a header icon slot.
function load() {
  const dom = new JSDOM('<!doctype html><body><button id="b"><span data-icon="sun"></span></button></body>');
  const context = vm.createContext({ document: dom.window.document });
  const source = fs.readFileSync(new URL('../../ui/icons.js', import.meta.url), 'utf8');
  vm.runInContext(source + `
    this.api = { ICONS, PANEL_IDENTITY, PANEL_FAMILIES, uiIcon, panelBaseId, panelIdentity, panelTile };`, context);
  return { dom, api: (context as unknown as { api: Record<string, any> }).api };
}

// The table of the standard: id -> icon and family.
const TABLE: Record<string, [string, string]> = {
  'mup-slides': ['presentation', 'doc'],
  'mup-pdf-reader': ['book-open', 'doc'],
  'mup-markdown': ['notebook-pen', 'doc'],
  'mup-notes': ['sticky-note', 'plan'],
  'mup-progress': ['list-checks', 'plan'],
  'mup-timer': ['timer', 'plan'],
  'mup-diagram': ['workflow', 'plan'],
  'mup-voice': ['mic', 'sound'],
  'mup-sound-pad': ['drum', 'sound'],
  'mup-chord-pad': ['piano', 'sound'],
  'mup-chess': ['chess-knight', 'play'],
  'mup-pixel-art': ['grid-3x3', 'play'],
  'mup-star-map': ['telescope', 'play'],
};

describe('panel identity (ui/icons.js)', () => {
  it('maps every panel id of the standard to its icon and family, and nothing else', () => {
    const { api } = load();
    assert.deepEqual(Object.keys(api.PANEL_IDENTITY).sort(), Object.keys(TABLE).sort());
    for (const [id, [icon, family]] of Object.entries(TABLE)) {
      assert.equal(api.PANEL_IDENTITY[id].icon, icon, id);
      assert.equal(api.PANEL_IDENTITY[id].family, family, id);
    }
  });

  it('every icon it uses is inlined', () => {
    const { api } = load();
    for (const e of [...Object.values(api.PANEL_IDENTITY) as Array<{ icon: string }>, { icon: 'puzzle' }]) {
      assert.ok(api.ICONS[e.icon], `${e.icon} is inlined`);
    }
  });

  // docs/ is not part of the published package: the comparison runs where the repository's docs/ exists
  const lucideFile = new URL('../../../docs/icons/icons.json', import.meta.url);
  it('each inlined icon is the Lucide markup of docs/icons/icons.json, unchanged', { skip: !fs.existsSync(lucideFile) }, () => {
    const { api } = load();
    const lucide = JSON.parse(fs.readFileSync(lucideFile, 'utf8')) as Record<string, string>;
    for (const [name, markup] of Object.entries(api.ICONS) as Array<[string, string]>) assert.equal(markup, lucide[name], `${name} is the Lucide markup, unchanged`);
  });

  it('the short line of each panel is at most 14 characters; an unknown panel has none', () => {
    const { api } = load();
    for (const [id, e] of Object.entries(api.PANEL_IDENTITY) as Array<[string, { blurb: string }]>) {
      assert.ok(e.blurb.length > 0 && e.blurb.length <= 14, `${id}: ${e.blurb}`);
      assert.match(e.blurb, /[一-鿿]/, `${id} is in Chinese`);
    }
    assert.equal(api.panelIdentity('gen-quiz').blurb, '');
  });

  it('a panel made on the spot gets the neutral puzzle tile; a second instance looks like its panel', () => {
    const { api } = load();
    assert.equal(api.panelIdentity('gen-quiz').icon, 'puzzle');
    assert.equal(api.panelIdentity('gen-quiz').family, 'other');
    assert.equal(api.panelIdentity('mup-notes_2').icon, 'sticky-note');
    assert.equal(api.panelBaseId('mup-notes_12'), 'mup-notes');
    assert.equal(api.panelIdentity('').family, 'other');
    assert.match(api.panelTile('mup-timer', 24), /class="ptile ptile-24 fam-plan"/);
    assert.match(api.panelTile('gen-quiz', 18), /class="ptile ptile-18 fam-other"/);
  });

  it('the static icon slots of index.html are filled in with inline svg', () => {
    const { dom } = load();
    const button = dom.window.document.getElementById('b')!;
    assert.equal(button.querySelector('[data-icon]'), null);
    assert.equal(button.querySelector('svg.ic') !== null, true);
  });

  it('the families are the standard’s five, in order', () => {
    const { api } = load();
    assert.deepEqual(Array.from(api.PANEL_FAMILIES as Array<{ name: string }>, (f) => f.name), ['文件與知識', '整理與規劃', '聲音', '創作與遊戲', '其他']);
  });
});
