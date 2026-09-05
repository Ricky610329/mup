import { it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { WebSocket } from 'ws';

it('round-trips data results through MCP and rejects invalid tool requests', { timeout: 10000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mup-mcp-test-'));
  const entry = path.join(dir, 'panel.html');
  fs.writeFileSync(entry, '<script type="application/mup-manifest">{"name":"Data","functions":[{"name":"getData"}]}</script>');
  const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../index.js', import.meta.url)), '--no-open', '--port', '33210', entry], stderr: 'pipe' });
  const client = new Client({ name: 'mup-review-test', version: '1.0.0' });
  let browser: WebSocket | undefined;
  t.after(async () => { browser?.terminate(); await client.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const started = new Promise<number>(resolve => {
    let output = '';
    transport.stderr?.on('data', chunk => {
      output += chunk.toString();
      const match = output.match(/UI: http:\/\/localhost:(\d+)/);
      if (match) resolve(Number(match[1]));
    });
  });
  await client.connect(transport);
  const port = await started;
  browser = new WebSocket(`ws://127.0.0.1:${port}`);
  await once(browser, 'open');
  browser.on('message', data => {
    const msg = JSON.parse(data.toString());
    if (msg.type === 'call') browser!.send(JSON.stringify({ type: 'result', callId: msg.callId, result: { content: [{ type: 'data', data: { answer: 42 } }], isError: false } }));
  });
  const result = await client.callTool({ name: 'mup', arguments: { functionName: 'getData' } });
  assert.deepEqual(result.content, [{ type: 'text', text: '{"answer":42}' }]);
  assert.equal(result.isError, false);
  for (const args of [{ functionName: 'getData', functionArgs: '{bad' }, { functionName: 'getData', functionArgs: [] }, { functionName: 'missing' }]) {
    assert.equal((await client.callTool({ name: 'mup', arguments: args })).isError, true);
  }
  assert.equal((await client.callTool({ name: 'unknown', arguments: { functionName: 'getData' } })).isError, true);
  const bad = path.join(dir, 'bad.html');
  fs.writeFileSync(bad, '<script type="application/mup-manifest">{"functions":[]}</script>');
  assert.equal((await client.callTool({ name: 'load', arguments: { path: bad } })).isError, true);
  const tools = await client.listTools();
  assert.match(tools.tools[0].description!, /Data/);
});
