import { it } from 'node:test';
import assert from 'node:assert/strict';
import { validateManifest } from '../validation.js';

it('rejects malformed manifests before they reach tool descriptions or the UI', () => {
  for (const raw of [null, [], {}, { name: 1 }, { name: 'X', id: '../escape' }, { name: 'X', functions: {} }, { name: 'X', functions: [null] }, { name: 'X', functions: [{ name: 'x', inputSchema: { required: 'x' } }] }, { name: 'X', functions: [{ name: 'x' }, { name: 'x' }] }, { name: 'X', permissions: 'camera' }]) {
    assert.throws(() => validateManifest(raw), /Invalid MUP manifest/);
  }
});
