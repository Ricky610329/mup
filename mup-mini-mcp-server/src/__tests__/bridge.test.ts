import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as net from "node:net";
import { WebSocket } from "ws";
import { UiBridge } from "../bridge.js";
import type { LoadedMup } from "../types.js";

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, () => {
      const addr = srv.address();
      if (typeof addr === "object" && addr) {
        const port = addr.port;
        srv.close(() => resolve(port));
      } else {
        reject(new Error("Could not allocate port"));
      }
    });
  });
}

function fakeMup(): LoadedMup {
  return {
    manifest: {
      protocol: "mup/2026-03-17",
      id: "mup-test",
      name: "Test",
      version: "1.0.0",
      description: "Test",
      functions: [
        { name: "ping", description: "ping", inputSchema: { type: "object", properties: {} } },
      ],
    },
    html: "<html><body>hi</body></html>",
    filePath: "/tmp/test.html",
  };
}

let bridge: UiBridge;
let port: number;

describe("UiBridge", () => {
  beforeEach(async () => {
    port = await findFreePort();
    bridge = new UiBridge(port);
    await bridge.start();
  });

  afterEach(async () => {
    await bridge.stop();
  });

  it("sends load-mup to client after client sends ready", async () => {
    bridge.setMup(fakeMup());
    const ws = new WebSocket(`ws://localhost:${port}`);
    const messages: unknown[] = [];

    await new Promise<void>((resolve) => ws.once("open", () => resolve()));
    ws.on("message", (data) => messages.push(JSON.parse(data.toString())));

    ws.send(JSON.stringify({ type: "ready" }));
    await wait(100);

    const loadMsg = messages.find(
      (m): m is { type: string; mupId: string } =>
        typeof m === "object" && m !== null && (m as { type: string }).type === "load-mup",
    );
    assert.ok(loadMsg, "Expected load-mup message");
    assert.equal(loadMsg.mupId, "mup-test");

    ws.close();
  });

  it("emits interaction event when client sends interaction", async () => {
    const ws = new WebSocket(`ws://localhost:${port}`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    const events: Array<{ mupId: string; action: string; summary: string }> = [];
    bridge.onInteraction((mupId, action, summary) => {
      events.push({ mupId, action, summary });
    });

    ws.send(
      JSON.stringify({
        type: "interaction",
        mupId: "mup-test",
        action: "click",
        summary: "clicked the thing",
      }),
    );
    await wait(80);

    assert.equal(events.length, 1);
    assert.equal(events[0].mupId, "mup-test");
    assert.equal(events[0].action, "click");
    assert.equal(events[0].summary, "clicked the thing");

    ws.close();
  });

  it("callFunction resolves when client sends matching result", async () => {
    const ws = new WebSocket(`ws://localhost:${port}`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    ws.on("message", (data) => {
      const msg = JSON.parse(data.toString()) as { type: string; callId?: string };
      if (msg.type === "call" && msg.callId) {
        ws.send(
          JSON.stringify({
            type: "result",
            callId: msg.callId,
            result: { content: [{ type: "text", text: "pong" }], isError: false },
          }),
        );
      }
    });

    await wait(50);
    const result = await bridge.callFunction("mup-test", "ping", {});
    assert.equal(result.isError, false);
    assert.deepEqual(result.content, [{ type: "text", text: "pong" }]);

    ws.close();
  });

  it("callFunction returns error when not connected", async () => {
    const result = await bridge.callFunction("mup-test", "ping", {});
    assert.equal(result.isError, true);
  });

  it("emits state event when client sends state message", async () => {
    const ws = new WebSocket(`ws://localhost:${port}`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    const events: Array<{ mupId: string; summary: string; data: unknown }> = [];
    bridge.onState((mupId, summary, data) => {
      events.push({ mupId, summary, data });
    });

    ws.send(
      JSON.stringify({
        type: "state",
        mupId: "mup-test",
        summary: "3 notes total",
        data: { count: 3 },
      }),
    );
    await wait(80);

    assert.equal(events.length, 1);
    assert.equal(events[0].mupId, "mup-test");
    assert.equal(events[0].summary, "3 notes total");
    assert.deepEqual(events[0].data, { count: 3 });

    ws.close();
  });

  it("emits event when client sends event message", async () => {
    const ws = new WebSocket(`ws://localhost:${port}`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    const events: Array<{ mupId: string; event: string; data: unknown }> = [];
    bridge.onEvent((mupId, event, data) => {
      events.push({ mupId, event, data });
    });

    ws.send(
      JSON.stringify({
        type: "event",
        mupId: "mup-test",
        event: "timer-complete",
        data: { elapsed: 60 },
      }),
    );
    await wait(80);

    assert.equal(events.length, 1);
    assert.equal(events[0].mupId, "mup-test");
    assert.equal(events[0].event, "timer-complete");
    assert.deepEqual(events[0].data, { elapsed: 60 });

    ws.close();
  });

  it("stays connected to the replacement when a second client connects", async () => {
    // Regression: the OLD ws's close handler used to unconditionally null
    // this.ws after it had already been reassigned to the new ws. Browser→
    // server messages kept working (handler bound to local ws), but server→
    // browser sends silently failed because this.ws was null.
    bridge.setMup(fakeMup());

    const wsA = new WebSocket(`ws://localhost:${port}`);
    await new Promise<void>((resolve) => wsA.once("open", () => resolve()));
    assert.ok(bridge.isConnected(), "A should be connected initially");

    const wsB = new WebSocket(`ws://localhost:${port}`);
    await new Promise<void>((resolve) => wsB.once("open", () => resolve()));

    // Let A's close event drain — the race window we're guarding against.
    await wait(200);

    assert.ok(
      bridge.isConnected(),
      "Bridge should still consider B alive after A's close fires",
    );

    // And a server→browser call routed to B should round-trip cleanly.
    wsB.on("message", (data) => {
      const msg = JSON.parse(data.toString()) as { type: string; callId?: string };
      if (msg.type === "call" && msg.callId) {
        wsB.send(
          JSON.stringify({
            type: "result",
            callId: msg.callId,
            result: { content: [{ type: "text", text: "pong" }], isError: false },
          }),
        );
      }
    });
    const result = await bridge.callFunction("mup-test", "ping", {});
    assert.equal(result.isError, false);
    assert.deepEqual(result.content, [{ type: "text", text: "pong" }]);

    wsB.close();
  });
});

it('cancels in-flight calls when the focused MUP reloads', { timeout: 3000 }, async () => {
  const bridge = new UiBridge(0);
  await bridge.start();
  const client = new WebSocket(`ws://127.0.0.1:${bridge.getPort()}`);
  try {
    await new Promise<void>(resolve => client.once('open', () => resolve()));
    bridge.setMup(fakeMup());
    const pending = bridge.callFunction('mup-test', 'ping', {});
    bridge.setMup(fakeMup());
    assert.equal((await pending).isError, true);
  } finally { client.terminate(); await bridge.stop(); }
});
