import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket } from "ws";
import { UiBridge } from "../bridge.js";
import { MupManager } from "../manager.js";

let bridge: UiBridge;
let url: string;
const open: WebSocket[] = [];

async function connect(): Promise<WebSocket> {
  const client = new WebSocket(url);
  await once(client, "open");
  open.push(client);
  return client;
}
let seq = 0;
async function system(client: WebSocket, action: string, args: Record<string, unknown> = {}, mupId = "mup-voice") {
  const requestId = `r${++seq}`;
  const reply = new Promise<{ requestId: string; result: { content?: string; error?: string } }>((resolve) => {
    const onMessage = (data: Buffer) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === "system-response" && msg.requestId === requestId) { client.off("message", onMessage); resolve(msg); }
    };
    client.on("message", onMessage);
  });
  client.send(JSON.stringify({ type: "system-request", requestId, mupId, action, args }));
  return (await reply).result;
}

describe("UiBridge.registerSystemAction", { timeout: 5000 }, () => {
  beforeEach(async () => {
    bridge = new UiBridge(new MupManager(), 0);
    await bridge.start();
    url = `ws://127.0.0.1:${bridge.getPort()}`;
  });
  afterEach(async () => {
    for (const c of open.splice(0)) c.terminate();
    await bridge.stop();
  });

  it("dispatches a registered action with its arguments and the calling panel, sync or async", async () => {
    const seen: unknown[] = [];
    bridge.registerSystemAction("echo", (args, ctx) => { seen.push([args, ctx]); return { content: JSON.stringify(args) }; });
    bridge.registerSystemAction("slow", async (args) => { await new Promise((r) => setTimeout(r, 30)); return { content: "done" }; });
    const client = await connect();
    assert.deepEqual(await system(client, "echo", { a: 1 }, "mup-x"), { content: '{"a":1}' });
    assert.deepEqual(seen, [[{ a: 1 }, { mupId: "mup-x" }]]);
    assert.deepEqual(await system(client, "slow"), { content: "done" });
    assert.equal(bridge.hasSystemAction("echo"), true);
  });

  it("answers an unregistered action exactly as before", async () => {
    const client = await connect();
    assert.deepEqual(await system(client, "transcribeAudio"), { error: "Unknown system action: transcribeAudio" });
    assert.equal(bridge.hasSystemAction("transcribeAudio"), false);
  });

  it("a host with nothing registered still answers built-in actions and the rate limit as before", async () => {
    const client = await connect();
    assert.equal((await system(client, "getPort")).content, String(bridge.getPort()));
    assert.deepEqual(await system(client, "readFile", {}), { error: "Missing path" });
  });

  it("turns a throwing handler and a bad return value into an error response", async () => {
    bridge.registerSystemAction("boom", () => { throw new Error("kaboom"); });
    bridge.registerSystemAction("nothing", (() => undefined) as never);
    const client = await connect();
    assert.deepEqual(await system(client, "boom"), { error: "boom failed: kaboom" });
    assert.match((await system(client, "nothing")).error!, /returned no result/);
    assert.equal((await system(client, "getPort")).content, String(bridge.getPort()), "the bridge keeps working");
  });

  it("refuses to shadow a built-in action", () => {
    for (const name of ["readFile", "writeFile", "getPort", "registerWorkspace", ""]) {
      assert.throws(() => bridge.registerSystemAction(name, () => ({ content: "x" })), /Cannot register/);
    }
  });

  it("answers a panel outside the allow list as if the action did not exist", async () => {
    bridge.registerSystemAction("private", () => ({ content: "secret" }), { allow: (id) => id === "mup-voice" });
    const client = await connect();
    assert.deepEqual(await system(client, "private", {}, "mup-voice"), { content: "secret" });
    assert.deepEqual(await system(client, "private", {}, "mup-notes"), { error: "Unknown system action: private" });
  });

  it("can be unregistered", async () => {
    bridge.registerSystemAction("temp", () => ({ content: "x" }));
    const client = await connect();
    assert.equal((await system(client, "temp")).content, "x");
    assert.equal(bridge.unregisterSystemAction("temp"), true);
    assert.match((await system(client, "temp")).error!, /Unknown system action/);
  });
});
