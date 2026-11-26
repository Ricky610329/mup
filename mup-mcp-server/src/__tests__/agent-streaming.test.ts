import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MupManager } from "../manager.js";
import { Agent, TOOL_INPUT_THROTTLE_MS, type TurnInput } from "../agent/agent.js";
import { ToolHost } from "../agent/tools.js";
import { buildSystemPrompt } from "../agent/prompt.js";
import { FakeProvider, FAKE_MARKDOWN_REPLY, type FakeScript } from "../agent/providers/fake.js";
import { createStreamForwarder, type StreamEventLike } from "../agent/providers/anthropic.js";
import { isInsideDir } from "../agent/main.js";
import type { ProviderResponse } from "../agent/types.js";

function panelHtml(manifest: Record<string, unknown>): string {
  return `<html><script type="application/mup-manifest">${JSON.stringify(manifest)}</script></html>`;
}

function setup(script?: FakeScript) {
  const manager = new MupManager();
  manager.registerSystemMup({
    protocol: "mup/2026-03-17", id: "mup-chat", name: "Chat", version: "1.0.0", description: "chat",
    functions: [{ name: "sendMessage", description: "d", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } }],
    notifications: { level: "immediate", overridable: false },
  });
  manager.scanFromHtml(panelHtml({ id: "mup-board", name: "Board", description: "A board.", functions: [{ name: "show", description: "d", inputSchema: { type: "object", properties: {} } }] }), "board.html");
  const bridge = {
    sendRaw: () => {}, isConnected: () => true, getPort: () => 1, waitForMupLoaded: async () => {},
    callFunction: async () => ({ content: [{ type: "text" as const, text: "ok" }], isError: false }),
  };
  const tools = new ToolHost({ manager, bridge: bridge as never });
  const provider = new FakeProvider(script, { streamDelayMs: 0, composeMs: 0, chunkChars: 4 });
  const agent = new Agent({ provider, tools, manager, systemPrompt: () => buildSystemPrompt(manager) });
  const log: string[] = [];
  const deltas: string[] = [];
  agent.hooks = {
    onText: (text, { final }) => { log.push(`text:${final ? "final" : "mid"}:${text}`); },
    onTextDelta: (d) => { deltas.push(d); log.push("delta"); },
    onTextDiscard: () => { log.push("discard"); },
    onToolInput: (info) => { log.push(`input:${info.name}:${info.chars}`); },
  };
  return { agent, provider, log, deltas };
}

const chat = (text: string): TurnInput => ({ text, source: "chat" });
const reply = (text: string): ProviderResponse => ({ text, toolCalls: [], stopReason: "end" });

describe("streaming through the agent loop", () => {
  it("streams a plain reply in chunks, then delivers the same text once through onText", async () => {
    const { agent, log, deltas } = setup(() => reply("Hello streaming world"));
    const outcome = await agent.submit(chat("hi"));
    assert.ok(deltas.length > 1, "text arrives in several chunks");
    assert.equal(deltas.join(""), "Hello streaming world");
    assert.deepEqual(outcome.texts, ["Hello streaming world"]);
    assert.equal(log.filter((l) => l.startsWith("text:")).length, 1);
    assert.ok(log.lastIndexOf("delta") < log.findIndex((l) => l.startsWith("text:")), "all deltas precede the final delivery");
    assert.ok(!log.includes("discard"));
  });

  it("streams text that comes with tool calls and delivers it as a non-final message", async () => {
    const script: FakeScript = (req) => {
      const hasTool = req.messages.some((m) => m.role === "tool");
      if (!hasTool) return { text: "Let me open it.", toolCalls: [{ id: "c1", name: "open_panel", args: { panelId: "mup-board" } }], stopReason: "tool_use" };
      return reply("Done.");
    };
    const { agent, log } = setup(script);
    await agent.submit(chat("open"));
    const texts = log.filter((l) => l.startsWith("text:"));
    assert.deepEqual(texts, ["text:mid:Let me open it.", "text:final:Done."]);
  });

  it("discards streamed text that is never delivered (whitespace next to a tool call)", async () => {
    const script: FakeScript = (req) => {
      if (!req.messages.some((m) => m.role === "tool")) return { text: "", toolCalls: [{ id: "c1", name: "open_panel", args: { panelId: "mup-board" } }], stopReason: "tool_use" };
      return reply("ok");
    };
    // a provider that streams whitespace although the final text is empty
    const base = new FakeProvider(script, { chunkChars: 4 });
    const manager = new MupManager();
    manager.scanFromHtml(panelHtml({ id: "mup-board", name: "Board", description: "A board.", functions: [] }), "board.html");
    const bridge = { sendRaw: () => {}, isConnected: () => true, getPort: () => 1, waitForMupLoaded: async () => {}, callFunction: async () => ({ content: [], isError: false }) };
    const tools = new ToolHost({ manager, bridge: bridge as never });
    const provider = {
      name: "fake", model: "x",
      complete: async (req: Parameters<FakeProvider["complete"]>[0]) => {
        const r = await base.complete(req);
        if (!r.text) req.onTextDelta?.("\n\n");
        return r;
      },
    };
    const agent = new Agent({ provider, tools, manager, systemPrompt: () => "" });
    const log: string[] = [];
    agent.hooks = { onTextDiscard: () => { log.push("discard"); }, onText: (t) => { log.push(`text:${t}`); } };
    await agent.submit(chat("x"));
    assert.deepEqual(log, ["discard", "text:ok"]);
  });

  it("discards the stream when the model request fails halfway, then reports the failure", async () => {
    const provider = {
      name: "x", model: "x",
      complete: async (req: { onTextDelta?: (d: string) => void }) => { req.onTextDelta?.("partial "); throw new Error("connection reset"); },
    };
    const manager = new MupManager();
    const bridge = { sendRaw: () => {}, isConnected: () => true, getPort: () => 1, waitForMupLoaded: async () => {}, callFunction: async () => ({ content: [], isError: false }) };
    const tools = new ToolHost({ manager, bridge: bridge as never });
    const agent = new Agent({ provider, tools, manager, systemPrompt: () => "" });
    const log: string[] = [];
    agent.hooks = { onTextDelta: () => { log.push("delta"); }, onTextDiscard: () => { log.push("discard"); }, onText: (t) => { log.push(`text:${t}`); } };
    await agent.submit(chat("x"));
    assert.deepEqual(log, ["delta", "discard", "text:The model request failed: connection reset"]);
  });

  it("a throwing streaming hook never breaks the turn", async () => {
    const { agent } = setup(() => reply("fine"));
    agent.hooks = { onTextDelta: () => { throw new Error("boom"); }, onToolInput: () => { throw new Error("boom"); } };
    const outcome = await agent.submit(chat("hi"));
    assert.deepEqual(outcome.texts, ["fine"]);
  });

  it("throttles tool-input progress but always reports the start", async () => {
    const calls: number[] = [];
    const provider = {
      name: "x", model: "x",
      complete: async (req: { onToolInput?: (i: { name: string; chars: number }) => void }) => {
        req.onToolInput?.({ name: "create_panel", chars: 0 });
        for (let i = 1; i <= 50; i++) req.onToolInput?.({ name: "create_panel", chars: i * 100 });
        return reply("done");
      },
    };
    const manager = new MupManager();
    const bridge = { sendRaw: () => {}, isConnected: () => true, getPort: () => 1, waitForMupLoaded: async () => {}, callFunction: async () => ({ content: [], isError: false }) };
    const tools = new ToolHost({ manager, bridge: bridge as never });
    const agent = new Agent({ provider, tools, manager, systemPrompt: () => "" });
    agent.hooks = { onToolInput: (i) => { calls.push(i.chars); } };
    await agent.submit(chat("x"));
    assert.equal(calls[0], 0);
    assert.ok(calls.length < 10, `throttled to ${TOOL_INPUT_THROTTLE_MS}ms, got ${calls.length} calls`);
  });
});

describe("fake provider streaming", () => {
  it("only simulates deltas when the caller asks for them", async () => {
    const provider = new FakeProvider(() => reply("abcdefghij"), { chunkChars: 3 });
    const plain = await provider.complete({ system: "", tools: [], messages: [] });
    assert.equal(plain.text, "abcdefghij");
    const got: string[] = [];
    await provider.complete({ system: "", tools: [], messages: [], onTextDelta: (d) => got.push(d) });
    assert.deepEqual(got, ["abc", "def", "ghi", "j"]);
  });

  it("the /md script answers with the mixed Chinese and English markdown sample", async () => {
    const provider = new FakeProvider();
    const r = await provider.complete({ system: "", tools: [], messages: [{ role: "user", text: "/md" }] });
    assert.equal(r.text, FAKE_MARKDOWN_REPLY);
    assert.match(r.text, /\*\*重要：\*\*/);
  });
});

describe("anthropic stream forwarding", () => {
  const feed = (events: StreamEventLike[], extra: { throwOnText?: boolean } = {}) => {
    const text: string[] = [];
    const input: Array<{ name: string; chars: number }> = [];
    const forward = createStreamForwarder({
      onTextDelta: (d) => { text.push(d); if (extra.throwOnText) throw new Error("callback failed"); },
      onToolInput: (i) => input.push(i),
    });
    for (const e of events) forward(e);
    return { text, input };
  };
  const start = (index: number, type: string, name?: string): StreamEventLike => ({ type: "content_block_start", index, content_block: { type, name } });
  const delta = (index: number, d: StreamEventLike["delta"]): StreamEventLike => ({ type: "content_block_delta", index, delta: d });

  it("forwards text deltas only; thinking and signature deltas are dropped", () => {
    const { text } = feed([
      start(0, "thinking"),
      delta(0, { type: "thinking_delta", text: "secret reasoning" }),
      delta(0, { type: "signature_delta" }),
      start(1, "text"),
      delta(1, { type: "text_delta", text: "Hel" }),
      delta(1, { type: "text_delta", text: "lo" }),
    ]);
    assert.deepEqual(text, ["Hel", "lo"]);
    assert.ok(!text.join("").includes("secret"));
  });

  it("separates two text blocks with a newline, like the final text join", () => {
    const { text } = feed([
      start(0, "text"), delta(0, { type: "text_delta", text: "One" }),
      start(1, "tool_use", "open_panel"), delta(1, { type: "input_json_delta", partial_json: "{}" }),
      start(2, "text"), delta(2, { type: "text_delta", text: "Two" }),
    ]);
    assert.equal(text.join(""), "One\nTwo");
  });

  it("reports the size of tool-call arguments as they stream in", () => {
    const { input } = feed([
      start(0, "tool_use", "create_panel"),
      delta(0, { type: "input_json_delta", partial_json: '{"id":"a"' }),
      delta(0, { type: "input_json_delta", partial_json: ',"html":"xx"}' }),
    ]);
    assert.deepEqual(input, [{ name: "create_panel", chars: 0 }, { name: "create_panel", chars: 9 }, { name: "create_panel", chars: 22 }]);
  });

  it("a callback that throws cannot break the stream", () => {
    const { text } = feed([start(0, "text"), delta(0, { type: "text_delta", text: "a" }), delta(0, { type: "text_delta", text: "b" })], { throwOnText: true });
    assert.deepEqual(text, ["a", "b"]);
  });
});

describe("generated-panel detection", () => {
  it("isInsideDir is true only for files below the folder", () => {
    assert.equal(isInsideDir("/a/gen", "/a/gen/x.html"), true);
    assert.equal(isInsideDir("/a/gen", "/a/gen/sub/x.html"), true);
    assert.equal(isInsideDir("/a/gen", "/a/other/x.html"), false);
    assert.equal(isInsideDir("/a/gen", "/a/gen"), false);
    assert.equal(isInsideDir("/a/gen", "/a/gen-two/x.html"), false);
  });
});
