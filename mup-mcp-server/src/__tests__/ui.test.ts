import { it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vm from 'node:vm';

it('hot reload replaces an existing iframe without discarding its widget or custom name', () => {
  const source = fs.readFileSync(new URL('../../ui/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('function loadMup(');
  const end = source.indexOf('// Load iframe on-demand', start);
  let closed = 0;
  const current = { port: { close() { closed++; } }, html: 'old', manifest: { name: 'Old' }, customName: 'My panel', loaded: true, iframe: {} };
  const reloads: unknown[][] = [];
  const context = vm.createContext({
    mups: new Map([['mup-test', current]]),
    grid: { getGridItems: () => [{ getAttribute: () => 'mup-test' }] },
    setupMupIframe: (...args: unknown[]) => reloads.push(args),
  });
  vm.runInContext(source.slice(start, end) + '\nloadMup("mup-test", "new", { name: "New" });', context);
  assert.equal(closed, 1);
  assert.equal(current.html, 'new');
  assert.equal(current.manifest.name, 'New');
  assert.equal(current.customName, 'My panel');
  assert.equal(reloads.length, 1);
  assert.equal(reloads[0][2], current.iframe);
});
