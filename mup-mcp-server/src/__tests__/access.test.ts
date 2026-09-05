import { it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { isWithinPath } from '../access.js';
import { bundleHtml } from '../bundler.js';

it('bundling blocks symlink escapes and accepts relative entry paths', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mup-bundle-'));
  try {
    const panel = path.join(dir, 'panel'); fs.mkdirSync(panel);
    fs.writeFileSync(path.join(dir, 'secret.js'), 'SECRET');
    fs.symlinkSync(path.join(dir, 'secret.js'), path.join(panel, 'escape.js'));
    fs.writeFileSync(path.join(panel, 'app.js'), 'console.log("ok")');
    const entry = path.join(panel, 'index.html');
    fs.writeFileSync(entry, '<script src="./escape.js"></script><script src="./app.js"></script>');
    const bundled = bundleHtml(path.relative(process.cwd(), entry));
    assert(!bundled.includes('SECRET'));
    assert(bundled.includes('console.log("ok")'));
    assert.equal(isWithinPath(panel, path.join(panel, 'new', 'file.txt')), true);
    assert.equal(isWithinPath(panel, path.join(dir, 'panel-sibling', 'file.txt')), false);
    fs.symlinkSync(path.join(dir, 'missing'), path.join(panel, 'dangling'));
    assert.equal(isWithinPath(panel, path.join(panel, 'dangling')), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
