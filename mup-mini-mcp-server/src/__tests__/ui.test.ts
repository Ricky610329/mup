import { it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vm from 'node:vm';

it('reload closes the old message port and ignores late messages from the old MUP', () => {
  const html = fs.readFileSync(new URL('../../ui/index.html', import.meta.url), 'utf8');
  const source = html.match(/<script>([\s\S]*?)<\/script>/)![1];
  const ports: Array<{ onmessage: ((e: unknown) => void) | null; closed: boolean; close(): void; postMessage(data: unknown): void }> = [];
  const sent: string[] = [];
  const context = vm.createContext({
    document: { getElementById: () => ({}) }, location: { host: 'localhost:3210' },
    console, Blob, URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    WebSocket: class { static OPEN = 1; readyState = 1; send(data: string) { sent.push(data); } },
    MessageChannel: class {
      port2 = {};
      port1 = { onmessage: null, closed: false, close() { this.closed = true; }, postMessage() {} };
      constructor() { ports.push(this.port1); }
    },
  });
  vm.runInContext(source + '\nloadMup("old", "<html></html>");', context);
  const lateMessage = ports[0].onmessage!;
  vm.runInContext('loadMup("new", "<html></html>");', context);
  assert.equal(ports[0].closed, true);
  lateMessage({ data: { jsonrpc: '2.0', method: 'notifications/interaction', params: { action: 'old', summary: 'stale' } } });
  assert.equal(sent.length, 0);
  vm.runInContext('callMupFunction("call", "wrong-panel", "ping", {});', context);
  assert.equal(JSON.parse(sent[0]).result.isError, true);
});
