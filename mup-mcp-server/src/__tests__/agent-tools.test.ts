import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MupManager } from "../manager.js";
import type { FunctionResult } from "../types.js";
import {
  encodeToolName, buildToolRegistry, convertFunctionResult, validateArgs, truncateWithMarker,
  ToolHost, OPEN_PANEL_TOOL, DEFAULT_MAX_RESULT_CHARS,
} from "../agent/tools.js";

const NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function panelHtml(manifest: Record<string, unknown>): string {
  return `<html><script type="application/mup-manifest">${JSON.stringify(manifest)}</script></html>`;
}
const fn = (name: string, properties: Record<string, unknown> = {}, required: string[] = []) =>
  ({ name, description: `${name} desc`, inputSchema: { type: "object", properties, required } });

function makeManager(): MupManager {
  const manager = new MupManager();
  manager.registerSystemMup({
    protocol: "mup/2026-03-17", id: "mup-chat", name: "Chat", version: "1.0.0", description: "chat",
    functions: [{ name: "sendMessage", description: "send", inputSchema: { type: "object", properties: {} } }],
    notifications: { level: "immediate", overridable: false },
  });
  manager.scanFromHtml(panelHtml({ id: "mup-progress", name: "Progress", description: "Task progress.", functions: [
    fn("addTask", { taskId: { type: "string" }, progress: { type: "number" } }, ["taskId"]),
    fn("count", { n: { type: "integer" } }),
  ] }), "progress.html");
  manager.scanFromHtml(panelHtml({ id: "mup-board", name: "Board", description: "A board.", functions: [fn("show")] }), "board.html");
  return manager;
}

interface Sent { type: string; mupId?: string }
function makeBridge(opts: { connected?: boolean; result?: FunctionResult | (() => Promise<FunctionResult>); manager?: MupManager } = {}) {
  const sent: Sent[] = [];
  const calls: Array<{ mupId: string; fn: string; args: Record<string, unknown> }> = [];
  const bridge = {
    sent, calls,
    sendRaw: (m: Sent) => { sent.push(m); },
    isConnected: () => opts.connected ?? true,
    getPort: () => 3333,
    waitForMupLoaded: async () => {},
    callFunction: async (mupId: string, fnName: string, args: Record<string, unknown>) => {
      calls.push({ mupId, fn: fnName, args });
      const r = opts.result;
      if (typeof r === "function") return r();
      return r ?? { content: [{ type: "text" as const, text: "ok" }], isError: false };
    },
  };
  return bridge;
}

describe("tool name encoding", () => {
  it("uses <mupId>__<fn> when valid and always satisfies the name pattern", () => {
    assert.equal(encodeToolName("mup-progress", "addTask"), "mup-progress__addTask");
    assert.equal(encodeToolName("mup-chess_2", "makeMove"), "mup-chess_2__makeMove");
    for (const [id, f] of [["mup.dotted", "go"], ["weird id!", "x"], ["m".repeat(80), "fn"], ["a", "f".repeat(70)]]) {
      const name = encodeToolName(id, f);
      assert.match(name, NAME_RE, name);
    }
  });

  it("is deterministic, hashes sanitised or over-long names, and keeps distinct inputs distinct", () => {
    assert.equal(encodeToolName("m".repeat(80), "fn"), encodeToolName("m".repeat(80), "fn"));
    assert.equal(encodeToolName("m".repeat(80), "fn").length, 64);
    assert.notEqual(encodeToolName("a.b", "f"), encodeToolName("a_b", "f"));
    assert.notEqual(encodeToolName("m".repeat(80), "one"), encodeToolName("m".repeat(80), "two"));
  });

  it("decodes through the registry back to (mupId, functionName), including hashed and colliding names", () => {
    const longId = "mup-" + "x".repeat(70);
    const { tools, registry } = buildToolRegistry([
      { mupId: "mup-progress", panelName: "Progress", functions: [fn("addTask")] },
      { mupId: "a.b", panelName: "Dotted", functions: [fn("f")] },
      { mupId: "a_b", panelName: "Underscore", functions: [fn("f")] },
      { mupId: longId, panelName: "Long", functions: [fn("run")] },
      // "a__b" + "c" and "a" + "b__c" both want "a__b__c"
      { mupId: "a__b", panelName: "P1", functions: [fn("c")] },
      { mupId: "a", panelName: "P2", functions: [{ ...fn("b__c") }] },
    ]);
    const names = tools.map((t) => t.name);
    assert.equal(new Set(names).size, names.length);
    for (const n of names) assert.match(n, NAME_RE);
    assert.equal(tools[0].name, OPEN_PANEL_TOOL);
    for (const [id, f] of [["mup-progress", "addTask"], ["a.b", "f"], ["a_b", "f"], [longId, "run"], ["a__b", "c"], ["a", "b__c"]]) {
      const name = tools.find((t) => t.description.startsWith(`[`) && registry.resolve(t.name)?.mupId === id && registry.resolve(t.name)?.functionName === f)?.name;
      assert.ok(name, `${id}.${f} missing`);
      assert.deepEqual(registry.resolve(name!), { mupId: id, functionName: f });
    }
    assert.equal(registry.resolve("nope"), undefined);
    assert.equal(registry.resolve(OPEN_PANEL_TOOL), undefined);
  });

  it("always offers object schemas", () => {
    const { tools } = buildToolRegistry([{ mupId: "m", panelName: "M", functions: [{ name: "f", description: "d", inputSchema: {} }] }]);
    assert.equal(tools[1].inputSchema.type, "object");
  });
});

describe("convertFunctionResult", () => {
  it("joins text parts and JSON-stringifies data parts", () => {
    const parts = convertFunctionResult({ isError: false, content: [
      { type: "text", text: "hello" }, { type: "data", data: { a: 1 } }, { type: "text", text: "bye" },
    ] });
    assert.deepEqual(parts, [{ type: "text", text: 'hello\n{"a":1}\nbye' }]);
  });

  it("truncates with a visible marker instead of dropping the payload", () => {
    const big = { pages: ["x".repeat(20000), "y".repeat(20000)] };
    const [part] = convertFunctionResult({ isError: false, content: [{ type: "data", data: big }] });
    assert.equal(part.type, "text");
    const text = (part as { text: string }).text;
    assert.ok(text.startsWith('{"pages":["xxxx'));
    assert.match(text, /\[truncated: showing the first 30000 of \d+ characters\]$/);
    assert.ok(text.length < DEFAULT_MAX_RESULT_CHARS + 100);
    // the cap is configurable
    const [small] = convertFunctionResult({ isError: false, content: [{ type: "text", text: "abcdefghij" }] }, { maxChars: 4 });
    assert.equal((small as { text: string }).text, truncateWithMarker("abcdefghij", 4));
    assert.match((small as { text: string }).text, /^abcd\n\.\.\.\[truncated: showing the first 4 of 10/);
  });

  it("keeps images, and replaces oversized images with a note", () => {
    const parts = convertFunctionResult({ isError: false, content: [
      { type: "text", text: "chart" }, { type: "image", data: "AAAA", mimeType: "image/png" },
    ] });
    assert.deepEqual(parts, [{ type: "text", text: "chart" }, { type: "image", mimeType: "image/png", data: "AAAA" }]);
    const huge = convertFunctionResult({ isError: false, content: [{ type: "image", data: "A".repeat(100), mimeType: "image/png" }] }, { maxImageBytes: 10 });
    assert.equal(huge.length, 1);
    assert.match((huge[0] as { text: string }).text, /image omitted/);
  });

  it("never returns an empty result", () => {
    assert.deepEqual(convertFunctionResult({ isError: false, content: [] }), [{ type: "text", text: "(no output)" }]);
  });
});

describe("validateArgs", () => {
  const schema = { type: "object", properties: { id: { type: "string" }, n: { type: "integer" }, list: { type: "array" } }, required: ["id"] };
  it("checks required fields and basic types", () => {
    assert.equal(validateArgs(schema, { id: "a", n: 2, list: [] }), null);
    assert.match(validateArgs(schema, {})!, /Missing required field\(s\): id/);
    assert.match(validateArgs(schema, { id: 5 })!, /"id" must be string/);
    assert.match(validateArgs(schema, { id: "a", n: 1.5 })!, /"n" must be an integer/);
    assert.match(validateArgs(schema, { id: "a", list: {} })!, /"list" must be array/);
    assert.equal(validateArgs(undefined, {}), null);
  });
});

describe("ToolHost", () => {
  it("exposes open_panel plus the functions of open panels only, never the chat panel", () => {
    const manager = makeManager();
    const host = new ToolHost({ manager, bridge: makeBridge() as never });
    assert.deepEqual(host.buildTools().map((t) => t.name), [OPEN_PANEL_TOOL]);
    manager.activate("mup-progress");
    assert.deepEqual(host.buildTools().map((t) => t.name), [OPEN_PANEL_TOOL, "mup-progress__addTask", "mup-progress__count"]);
  });

  it("open_panel activates, sends load-mup, returns the function list, and makes the tools appear", async () => {
    const manager = makeManager();
    const bridge = makeBridge();
    const activated: string[] = [];
    const host = new ToolHost({ manager, bridge: bridge as never, onActivated: (id) => activated.push(id) });
    const r = await host.execute({ id: "1", name: OPEN_PANEL_TOOL, args: { panelId: "mup-progress" } });
    assert.equal(r.isError, false);
    assert.equal(r.mupId, "mup-progress");
    assert.equal(manager.isActive("mup-progress"), true);
    assert.deepEqual(bridge.sent.map((m) => [m.type, m.mupId]), [["load-mup", "mup-progress"]]);
    assert.deepEqual(activated, ["mup-progress"]);
    const text = (r.content[0] as { text: string }).text;
    assert.match(text, /Panel opened/);
    assert.match(text, /addTask\(taskId: string, progress\?: number\)/);
    assert.ok(host.buildTools().some((t) => t.name === "mup-progress__addTask"));

    // already open: no second load-mup
    const again = await host.execute({ id: "2", name: OPEN_PANEL_TOOL, args: { panelId: "mup-progress" } });
    assert.match((again.content[0] as { text: string }).text, /already open/);
    assert.equal(bridge.sent.length, 1);
  });

  it("open_panel rejects unknown panels, the chat panel and bad arguments as tool errors", async () => {
    const host = new ToolHost({ manager: makeManager(), bridge: makeBridge() as never });
    const unknown = await host.execute({ id: "1", name: OPEN_PANEL_TOOL, args: { panelId: "mup-nope" } });
    assert.equal(unknown.isError, true);
    assert.match((unknown.content[0] as { text: string }).text, /not found.*mup-progress/);
    assert.equal((await host.execute({ id: "2", name: OPEN_PANEL_TOOL, args: { panelId: "mup-chat" } })).isError, true);
    assert.equal((await host.execute({ id: "3", name: OPEN_PANEL_TOOL, args: {} })).isError, true);
  });

  it("calls a panel function through the bridge and converts the result", async () => {
    const manager = makeManager();
    manager.activate("mup-progress");
    const bridge = makeBridge({ result: { isError: false, content: [{ type: "text", text: "added" }, { type: "data", data: { id: 7 } }] } });
    const history: string[] = [];
    const host = new ToolHost({ manager, bridge: bridge as never, onCall: (id, f, _a, text) => history.push(`${id}.${f}:${text}`) });
    host.buildTools();
    const r = await host.execute({ id: "1", name: "mup-progress__addTask", args: { taskId: "t1" } });
    assert.equal(r.isError, false);
    assert.deepEqual(bridge.calls, [{ mupId: "mup-progress", fn: "addTask", args: { taskId: "t1" } }]);
    assert.deepEqual(r.content, [{ type: "text", text: 'added\n{"id":7}' }]);
    assert.deepEqual(history, ['mup-progress.addTask:added\n{"id":7}']);
  });

  it("returns tool errors instead of throwing: unknown tool, missing args, panel-reported error, thrown error, timeout, closed panel", async () => {
    const manager = makeManager();
    manager.activate("mup-progress");
    const bridge = makeBridge();
    const host = new ToolHost({ manager, bridge: bridge as never, toolTimeoutMs: 30 });
    host.buildTools();

    const unknown = await host.execute({ id: "1", name: "mup-nothing__x", args: {} });
    assert.equal(unknown.isError, true);
    assert.match((unknown.content[0] as { text: string }).text, /Unknown tool/);

    const missing = await host.execute({ id: "2", name: "mup-progress__addTask", args: {} });
    assert.equal(missing.isError, true);
    assert.match((missing.content[0] as { text: string }).text, /Missing required/);
    assert.equal(bridge.calls.length, 0);

    const bad = await host.execute({ id: "2b", name: "mup-progress__addTask", args: { taskId: "a" }, argsError: "invalid JSON" });
    assert.equal(bad.isError, true);

    const failing = new ToolHost({ manager, bridge: makeBridge({ result: { isError: true, content: [{ type: "text", text: "boom" }] } }) as never });
    failing.buildTools();
    const r = await failing.execute({ id: "3", name: "mup-progress__addTask", args: { taskId: "a" } });
    assert.equal(r.isError, true);
    assert.equal((r.content[0] as { text: string }).text, "boom");

    const throwing = new ToolHost({ manager, bridge: makeBridge({ result: async () => { throw new Error("socket gone"); } }) as never });
    throwing.buildTools();
    const t = await throwing.execute({ id: "4", name: "mup-progress__addTask", args: { taskId: "a" } });
    assert.equal(t.isError, true);
    assert.match((t.content[0] as { text: string }).text, /socket gone/);

    const slow = new ToolHost({ manager, bridge: makeBridge({ result: () => new Promise(() => {}) }) as never, toolTimeoutMs: 20 });
    slow.buildTools();
    const s = await slow.execute({ id: "5", name: "mup-progress__addTask", args: { taskId: "a" } });
    assert.equal(s.isError, true);
    assert.match((s.content[0] as { text: string }).text, /timed out/);

    manager.deactivate("mup-progress");
    const closed = await host.execute({ id: "6", name: "mup-progress__addTask", args: { taskId: "a" } });
    assert.equal(closed.isError, true);
    assert.match((closed.content[0] as { text: string }).text, /not open any more/);
  });
});
