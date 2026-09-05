import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert/strict';


const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const validatorPath = ['mup-mini-mcp-server', 'mup-mcp-server'].map(pkg => path.join(root, pkg, 'dist/validation.js')).find(existsSync);
const { validateManifest } = await import(pathToFileURL(validatorPath));
function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(file);
    else yield file;
  }
}
let panels = 0, scripts = 0;
const ids = new Set();
for (const file of [...walk(path.join(root, 'mups')), ...walk(path.join(root, 'mup-mcp-server/ui')), ...walk(path.join(root, 'mup-mini-mcp-server/ui'))]) {
  const source = readFileSync(file, 'utf8');
  if (file.endsWith('.js')) { new vm.Script(source, { filename: file }); scripts++; }
  if (!file.endsWith('.html')) continue;
  if (source.includes('application/mup-manifest')) {
    const manifest = JSON.parse(source.match(/<script\b[^>]*type=["']application\/mup-manifest["'][^>]*>([\s\S]*?)<\/script>/i)[1]);
    validateManifest(manifest);
    manifest.id ??= 'mup-' + (path.basename(file) === 'index.html' ? path.basename(path.dirname(file)) : path.basename(file, '.html'));
    assert(!ids.has(manifest.id), `Duplicate MUP ID: ${manifest.id}`);
    ids.add(manifest.id); panels++;
  }
  for (const match of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=|application\//i.test(match[1]) || !match[2].trim()) continue;
    new vm.Script(match[2], { filename: file }); scripts++;
  }
}
for (const file of ['access.ts', 'validation.ts', 'bundler.ts']) {
  assert.equal(readFileSync(path.join(root, 'mup-mcp-server/src', file), 'utf8'), readFileSync(path.join(root, 'mup-mini-mcp-server/src', file), 'utf8'), `Shared source drift: ${file}`);
}
console.log(`Validated ${panels} active MUP manifests and ${scripts} browser scripts; shared helpers match.`);
