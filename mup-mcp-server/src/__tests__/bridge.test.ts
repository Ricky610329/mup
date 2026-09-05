import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as http from 'node:http';
import { WebSocket } from 'ws';
import { UiBridge } from '../bridge.js';
import { MupManager } from '../manager.js';

let bridge: UiBridge;
let url: string;
let temp: string;
async function connect() {
  const client = new WebSocket(url);
  await once(client, 'open');
  return client;
}
async function system(client: WebSocket, action: string, args: Record<string, unknown>) {
  const reply = once(client, 'message');
  client.send(JSON.stringify({ type: 'system-request', requestId: 'test', mupId: 'mup-test', action, args }));
  return JSON.parse((await reply)[0].toString()).result;
}
describe('UiBridge integration', { timeout: 5000 }, () => {
  beforeEach(async () => {
    bridge = new UiBridge(new MupManager(), 0);
    await bridge.start();
    url = `ws://127.0.0.1:${bridge.getPort()}`;
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mup-access-'));
  });
  afterEach(async () => { await bridge.stop(); fs.rmSync(temp, { recursive: true, force: true }); });

  it('keeps the replacement connected and cancels old pending calls', async () => {
    const first = await connect();
    const pending = bridge.callFunction('mup-test', 'ping', {});
    const closed = once(first, 'close');
    const second = await connect();
    await closed;
    assert.equal((await pending).isError, true);
    assert.equal(bridge.isConnected(), true);
    second.on('message', data => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'call') second.send(JSON.stringify({ type: 'result', callId: msg.callId, result: { content: [{ type: 'text', text: 'pong' }], isError: false } }));
    });
    assert.equal((await bridge.callFunction('mup-test', 'ping', {})).isError, false);
  });

  it('rejects a WebSocket from an unrelated website', async () => {
    const client = new WebSocket(url, { origin: 'https://example.com' });
    const [error] = await once(client, 'error');
    assert.match(error.message, /401/);
    assert.equal(bridge.isConnected(), false);
  });

  it('rejects a rebound Host and cross-origin workspace reads', async () => {
    const status = await new Promise<number | undefined>(resolve => {
      http.get(url.replace('ws:', 'http:'), { headers: { Host: `evil.example:${bridge.getPort()}` } }, res => { res.resume(); resolve(res.statusCode); });
    });
    assert.equal(status, 403);
    const response = await fetch(url.replace('ws:', 'http:') + '/ws-file?path=x', { headers: { Origin: 'https://example.com' } });
    assert.equal(response.status, 403);
  });

  it('rejects symlink reads and writes outside granted paths', async () => {
    const allowed = path.join(temp, 'allowed');
    const outside = path.join(temp, 'outside');
    fs.mkdirSync(allowed); fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'private');
    fs.symlinkSync(outside, path.join(allowed, 'escape'), 'dir');
    bridge.setFileAccess('mup-test', [allowed]);
    const client = await connect();
    for (const action of ['readFile', 'readFileBase64', 'scanDirectory', 'writeFile', 'writeFileBase64', 'deleteFile']) {
      const result = await system(client, action, { path: path.join(allowed, 'escape', action === 'scanDirectory' ? '' : 'secret.txt'), content: 'changed' });
      assert.match(result.error, /Access denied/, action);
    }
    assert.equal(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'), 'private');
    const result = await system(client, 'writeFile', { path: path.join(allowed, 'new.txt'), content: 'ok' });
    assert.equal(result.content, 'ok');
  });

  it('does not wait again after receiving a MUP loaded acknowledgement', async () => {
    const client = await connect();
    const loaded = once(bridge, 'mup-loaded');
    client.send(JSON.stringify({ type: 'mup-loaded', mupId: 'mup-test' }));
    await loaded;
    const result = await Promise.race([bridge.waitForMupLoaded('mup-test').then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 100))]);
    assert.equal(result, true);
  });

  it('rejects a port already in use instead of crashing or hanging', async () => {
    const other = new UiBridge(new MupManager(), bridge.getPort());
    await assert.rejects(other.start(), /EADDRINUSE/);
    await other.stop();
  });
});
