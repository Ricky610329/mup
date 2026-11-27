import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MupManager } from "../manager.js";
import type { FunctionResult } from "../types.js";
import { Agent, pruneHistory, formatPanelNote, estimateTokens, type TurnInput, type TurnOutcome } from "../agent/agent.js";
import { ToolHost } from "../agent/tools.js";
import { buildSystemPrompt } from "../agent/prompt.js";
import { routeInteraction, userActionsEnabled } from "../agent/routing.js";
import { FakeProvider, type FakeScript } from "../agent/providers/fake.js";
import type { Message, ProviderRequest, ProviderResponse } from "../agent/types.js";

// ---- Fixtures ----

function panelHtml(manifest: Record<string, unknown>): string {
  return `<html><script type="application/mup-manifest">${JSON.stringify(manifest)}</script></html>`;
}
const fn = (name: string, properties: Record<string, unknown> = {}, required: string[] = []) =>
  ({ name, description: `${name} desc`, inputSchema: { type: "object", properties, required } });

function makeManager(): MupManager {
  const manager = new MupManager();
  manager.registerSystemMup({
    protocol: "mup/2026-03-17", id: "mup-chat", name: "Chat", version: "1.0.0", description: "chat",
    functions: [fn("sendMessage", { text: { type: "string" } }, ["text"])],
    notifications: { level: "immediate", overridable: false },
  });
  manager.scanFromHtml(panelHtml({ id: "mup-progress", name: "Progress", description: "Task progress. More text.", notifications: { level: "notify", overridable: true }, functions: [
    fn("addTask", { taskId: { type: "string" }, name: { type: "string" } }, ["taskId", "name"]),
  ] }), "progress.html");
  manager.scanFromHtml(panelHtml({ id: "mup-board", name: "Board", description: "A board.", functions: [fn("show")] }), "board.html");
  manager.scanFromHtml(panelHtml({ id: "mup-quiet", name: "Quiet", description: "Silent panel.", notifications: { level: "silent", overridable: true }, functions: [fn("ping")] }), "quiet.html");
  return manager;
}

interface BridgeOptions { onCall?: (mupId: string, fnName: string, args: Record<string, unknown>) => void; result?: FunctionResult }
function makeBridge(opts: BridgeOptions = {}) {
  const calls: Array<{ mupId: string; fn: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    sendRaw: () => {},
    isConnected: () => true,
    getPort: () => 3333,
    waitForMupLoaded: async () => {},
    callFunction: async (mupId: string, fnName: string, args: Record<string, unknown>): Promise<FunctionResult> => {
      calls.push({ mupId, fn: fnName, args });
      opts.onCall?.(mupId, fnName, args);
      return opts.result ?? { content: [{ type: "text", text: `ok:${fnName}` }], isError: false };
    },
  };
}

function setup(script?: FakeScript, bridgeOpts: BridgeOptions = {}, agentOpts: { maxIterations?: number; maxContextTokens?: number } = {}) {
  const manager = makeManager();
  const bridge = makeBridge(bridgeOpts);
  const tools = new ToolHost({ manager, bridge: bridge as never });
  const provider = new FakeProvider(script);
  const agent = new Agent({ provider, tools, manager, systemPrompt: () => buildSystemPrompt(manager), ...agentOpts });
  const texts: Array<{ text: string; final: boolean; source: string }> = [];
  const events: string[] = [];
  agent.hooks = {
    onTurnStart: (input) => { events.push(`start:${input.text}`); },
    onText: (text, { input, final }) => { texts.push({ text, final, source: input.source }); },
    onTurnEnd: (input) => { events.push(`end:${input.text}`); },
  };
  return { manager, bridge, tools, provider, agent, texts, events };
}

const chat = (text: string): TurnInput => ({ text, source: "chat" });

/** Every assistant tool call must be answered by the very next tool message (both vendor APIs 400 otherwise). */
function assertToolPairing(history: Message[]): void {
  history.forEach((m, i) => {
    if (m.role === "assistant" && m.toolCalls.length > 0) {
      const next = history[i + 1];
      assert.ok(next && next.role === "tool", `tool call at ${i} has no result message`);
      assert.deepEqual(next.results.map((r) => r.callId), m.toolCalls.map((c) => c.id));
    }
    if (m.role === "tool") {
      const prev = history[i - 1];
      assert.ok(prev && prev.role === "assistant" && prev.toolCalls.length > 0, `orphan tool result at ${i}`);
    }
  });
}

const call = (id: string, name: string, args: Record<string, unknown> = {}): ProviderResponse => ({ text: "", stopReason: "tool_use", toolCalls: [{ id, name, args }] });
const say = (text: string): ProviderResponse => ({ text, stopReason: "end", toolCalls: [] });
const lastToolText = (req: ProviderRequest): string => {
  const last = [...req.messages].reverse().find((m) => m.role === "tool");
  return last && last.role === "tool" ? last.results.map((r) => r.content.map((p) => (p.type === "text" ? p.text : "")).join(" ")).join(" ") : "";
};

// ---- Tests ----

describe("agent loop with the fake provider", () => {
  it("runs a real round trip: open_panel, addTask, then text containing the tool result", async () => {
    const { agent, manager, bridge, texts, provider } = setup();
    const outcome = await agent.submit(chat("hello there"));

    assert.equal(manager.isActive("mup-progress"), true);
    assert.deepEqual(bridge.calls.map((c) => [c.mupId, c.fn]), [["mup-progress", "addTask"]]);
    assert.equal((bridge.calls[0].args as { name: string }).name, "Fake: hello there");
    assert.equal(outcome.iterations, 3);
    assert.equal(outcome.hitCap, false);
    assert.equal(texts.length, 1);
    assert.equal(texts[0].final, true);
    assert.match(texts[0].text, /ok:addTask/);
    assert.deepEqual(agent.history.map((m) => m.role), ["user", "assistant", "tool", "assistant", "tool", "assistant"]);
    assertToolPairing(agent.history);

    // the tool list is rebuilt before each model call: addTask only exists from the second call on
    const names = provider.requests.map((r) => r.tools.map((t) => t.name));
    assert.deepEqual(names[0], ["open_panel", "wait"]);
    assert.ok(names[1].includes("mup-progress__addTask"));
    assert.ok(!names[1].some((n) => n.startsWith("mup-chat")));
    // the system prompt lists the catalog, and then which MUPs are open (refreshed at every request)
    assert.match(provider.requests[0].system, /mup-progress \(Progress\): Task progress\./);
    assert.match(provider.requests[0].system, /Open now: \(none\)\nClosed: .*mup-progress/);
    assert.match(provider.requests[1].system, /Open now: mup-progress\nClosed: /);
    assert.doesNotMatch(provider.requests[0].system, /mup-chat/);
  });

  it("feeds a tool error back to the model and lets it recover", async () => {
    const script: FakeScript = (req) => {
      const results = req.messages.filter((m) => m.role === "tool").length;
      if (results === 0) return call("c1", "mup-ghost__nothing");
      if (results === 1) return call("c2", "open_panel", {}); // missing panelId -> another tool error
      return say(`I saw: ${lastToolText(req)}`);
    };
    const { agent, texts } = setup(script);
    const outcome = await agent.submit(chat("go"));
    assert.equal(outcome.error, undefined);
    assert.match(texts[0].text, /requires "panelId"/);
    const toolMsgs = agent.history.filter((m) => m.role === "tool") as Array<Extract<Message, { role: "tool" }>>;
    assert.equal(toolMsgs.length, 2);
    assert.equal(toolMsgs[0].results[0].isError, true);
    assert.match((toolMsgs[0].results[0].content[0] as { text: string }).text, /Unknown tool/);
    assert.equal(toolMsgs[1].results[0].isError, true);
    assertToolPairing(agent.history);
  });

  it("stops at the iteration cap, says so, and leaves a valid history", async () => {
    const { agent, texts, bridge } = setup(() => call(`c${Math.random()}`, "open_panel", { panelId: "mup-board" }), {}, { maxIterations: 4 });
    const outcome = await agent.submit(chat("loop forever"));
    assert.equal(outcome.hitCap, true);
    assert.equal(outcome.iterations, 4);
    assert.equal(outcome.limit, "steps");
    assert.equal(texts.length, 0, "the limit is a notice, not something the model said");
    assert.equal(outcome.notices?.length, 1);
    assert.match(outcome.notices![0], /步數上限（4 步）/);
    assert.equal(bridge.calls.length, 0);
    assertToolPairing(agent.history);
    assert.equal(agent.history.at(-1)?.role, "tool");
    // the next turn still works
    await agent.submit(chat("again"));
    assertToolPairing(agent.history);
  });

  it("defaults the cap to 100 steps", async () => {
    const { agent } = setup(() => call(`c${Math.random()}`, "open_panel", { panelId: "mup-board" }));
    const outcome = await agent.submit(chat("x"));
    assert.equal(outcome.iterations, 100);
    assert.equal(outcome.hitCap, true);
  });

  it("a message that arrives mid-run stops that run and is answered next; later ones queue behind it, in order", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let first = true;
    const { agent, events, provider } = setup(async (req) => {
      if (first) { first = false; await gate; }
      const last = req.messages.filter((m) => m.role === "user").at(-1) as { text: string };
      return say(`reply to ${last.text.split("\n").at(-1)}`);
    });
    const a = agent.submit(chat("A"));
    await new Promise((r) => setImmediate(r));
    assert.equal(agent.busy, true);
    const b = agent.submit(chat("B"));
    const c = agent.submit({ text: "C", source: "voice" });
    assert.equal(agent.queued, 2);
    release();
    const outcomes = await Promise.all([a, b, c]);
    assert.deepEqual(events, ["start:A", "end:A", "start:B", "end:B", "start:C", "end:C"]);
    assert.equal(outcomes[0].stopped, true);
    assert.deepEqual(outcomes.map((o) => o.texts[0]), [undefined, "reply to B", "reply to C"]);
    // A's message stays in the history, B says that the previous run was stopped
    const users = agent.history.filter((m) => m.role === "user").map((m) => (m as { text: string }).text);
    assert.equal(users.length, 3);
    assert.equal(users[0], "A");
    assert.match(users[1], /stopped your previous run[\s\S]*B$/);
    assert.equal(users[2], "C");
    assert.equal(provider.requests.length, 3);
    assert.equal(agent.busy, false);
  });

  it("turns a provider exception into a message, with the history still valid", async () => {
    let n = 0;
    const { agent, texts } = setup(() => {
      if (n++ === 0) return call("c1", "open_panel", { panelId: "mup-board" });
      throw new Error("503 overloaded");
    });
    const outcome = await agent.submit(chat("x"));
    assert.match(outcome.error!, /503 overloaded/);
    assert.match(texts[0].text, /模型請求失敗.*503/);
    assertToolPairing(agent.history);
  });

  it("does not run tool calls from a refused response and does not store it", async () => {
    const { agent, bridge, texts } = setup(() => ({ text: "", stopReason: "refusal", toolCalls: [{ id: "c1", name: "open_panel", args: { panelId: "mup-board" } }] }));
    await agent.submit(chat("x"));
    assert.equal(bridge.calls.length, 0);
    assert.deepEqual(agent.history.map((m) => m.role), ["user"]);
    assert.match(texts[0].text, /模型拒絕/);
  });

  it("answers tool calls cut off by max_tokens with errors instead of running them", async () => {
    let n = 0;
    const { agent, bridge } = setup(() => (n++ === 0
      ? { text: "", stopReason: "max_tokens", toolCalls: [{ id: "c1", name: "open_panel", args: { panelId: "mup-board" } }] }
      : say("ok")));
    await agent.submit(chat("x"));
    assert.equal(bridge.calls.length, 0);
    const tool = agent.history.find((m) => m.role === "tool") as Extract<Message, { role: "tool" }>;
    assert.equal(tool.results[0].isError, true);
    assert.match((tool.results[0].content[0] as { text: string }).text, /cut off/);
    assertToolPairing(agent.history);
  });

  it("stays silent for a voice utterance the model chose not to answer", async () => {
    const { agent, texts } = setup(() => say(""));
    await agent.submit({ text: "[Voice] hmm", source: "voice" });
    assert.equal(texts.length, 0);
    await agent.submit(chat("typed"));
    assert.match(texts[0].text, /模型沒有回覆內容/);
  });
});

describe("panel activity notes", () => {
  it("reports notify-level interactions, drops silent/chat/self-caused ones, and delivers the note after the tool results, not inside one", async () => {
    let seenByModel = "";
    let lastResultText = "";
    const script: FakeScript = (req) => {
      const results = req.messages.filter((m) => m.role === "tool").length;
      if (results === 0) return call("c1", "open_panel", { panelId: "mup-progress" });
      if (results === 1) return call("c2", "mup-progress__addTask", { taskId: "t", name: "n" });
      lastResultText = lastToolText(req);
      const lastTool = req.messages.filter((m) => m.role === "tool").pop();
      seenByModel = lastTool && lastTool.role === "tool" ? lastTool.note ?? "" : "";
      return say("done");
    };
    let manager!: MupManager;
    const ctx = setup(script, {
      onCall: (mupId) => {
        // while the model's own call runs: the called panel echoes it, and the user also touches another panel
        manager.addEvent(mupId, "state", "self echo");
        manager.addEvent("mup-board", "click", "user clicked cell B2");
        manager.addEvent("mup-quiet", "click", "quiet click");
        manager.addEvent("mup-chat", "message", "typed text");
      },
    });
    manager = ctx.manager;
    // before the turn: an older interaction is part of the user message
    manager.activate("mup-board");
    manager.activate("mup-quiet");
    manager.addEvent("mup-board", "move", "user moved piece");
    await ctx.agent.submit(chat("hi"));

    const firstUser = ctx.agent.history[0] as { text: string };
    assert.match(firstUser.text, /^hi\n\n\[Panel activity since your last step\]\n\[Board\] move: user moved piece$/);
    assert.match(seenByModel, /\[Board\] click: user clicked cell B2/);
    assert.doesNotMatch(lastResultText, /user clicked cell B2/);
    for (const m of ctx.agent.history) {
      const blob = JSON.stringify(m);
      assert.doesNotMatch(blob, /self echo|quiet click|typed text/);
    }
  });

  it("MUP_AGENT_USER_ACTIONS=off: the person's panel actions are neither noted for the model nor routed to a turn, chat still works", async () => {
    assert.equal(userActionsEnabled({}), true);
    assert.equal(userActionsEnabled({ MUP_AGENT_USER_ACTIONS: "" }), true);
    assert.equal(userActionsEnabled({ MUP_AGENT_USER_ACTIONS: "on" }), true);
    for (const v of ["off", "OFF", " false ", "0", "no"]) assert.equal(userActionsEnabled({ MUP_AGENT_USER_ACTIONS: v }), false, v);

    const ev = (mupId: string, action: string) => ({ mupId, action, summary: "s" });
    const ctx = (level: "notify" | "immediate", userActions?: boolean) => ({ activeCallMupId: null, level, userActions });
    assert.equal(routeInteraction(ev("mup-live", "go"), ctx("immediate")).type, "panel");
    assert.equal(routeInteraction(ev("mup-live", "go"), ctx("immediate", true)).type, "panel");
    assert.equal(routeInteraction(ev("mup-live", "go"), ctx("immediate", false)).type, "ignore");
    assert.equal(routeInteraction(ev("mup-chat", "message"), ctx("immediate", false)).type, "turn");

    // a notify panel's action reaches the model as a note with the switch on, and not at all with it off
    const notes: Record<string, string> = {};
    for (const userActions of [true, false]) {
      const manager = makeManager();
      manager.activate("mup-board");
      manager.addEvent("mup-board", "move", "user moved piece");
      const agent = new Agent({ provider: new FakeProvider(), tools: new ToolHost({ manager, bridge: makeBridge() as never }), manager, systemPrompt: () => buildSystemPrompt(manager), userActions });
      await agent.submit(chat("hi"));
      notes[String(userActions)] = (agent.history[0] as { text: string }).text;
    }
    assert.match(notes.true, /\[Panel activity since your last step\]\n\[Board\] move: user moved piece/);
    assert.equal(notes.false, "hi");
  });

  it("formats grouped notes compactly", () => {
    const note = formatPanelNote([
      { mupName: "Board", action: "click", summary: "a" },
      { mupName: "Board", action: "click", summary: "b" },
      { mupName: "Notes", action: "edit", summary: "x".repeat(300) },
    ]);
    assert.match(note, /\[Board\] click \(2x, latest: b\)/);
    assert.match(note, /\[Notes\] edit: x+\.\.\.$/);
    assert.equal(formatPanelNote([]), "");
  });
});

describe("history pruning", () => {
  const turn = (text: string, withTool: boolean): Message[] => {
    const msgs: Message[] = [{ role: "user", text }];
    if (withTool) {
      msgs.push({ role: "assistant", text: "", toolCalls: [{ id: `id-${text}`, name: "t", args: {} }] });
      msgs.push({ role: "tool", results: [{ callId: `id-${text}`, name: "t", isError: false, content: [{ type: "text", text: "r".repeat(400) }] }] });
    }
    msgs.push({ role: "assistant", text: "answer " + text, toolCalls: [] });
    return msgs;
  };

  it("drops whole old turns from the front and never splits a call from its result", () => {
    const history = [...turn("one", true), ...turn("two", true), ...turn("three", true)];
    const budget = estimateTokens(turn("three", true)) + 10;
    const kept = pruneHistory(history, budget);
    assert.ok(kept.length < history.length);
    assert.equal(kept[0].role, "user");
    assertToolPairing(kept);
    assert.deepEqual(kept.filter((m) => m.role === "user").map((m) => (m as { text: string }).text), ["three"]);
  });

  it("always keeps the newest turn, and leaves a small history alone", () => {
    const history = turn("only", true);
    assert.equal(pruneHistory(history, 1), history);
    assert.equal(pruneHistory([...turn("a", false), ...turn("b", false)], 1_000_000).length, 4);
  });

  it("is applied by the agent at the start of a turn", async () => {
    const { agent } = setup(() => say("ok"), {}, { maxContextTokens: 30 });
    for (const t of ["first question " + "x".repeat(200), "second question " + "y".repeat(200), "third"]) await agent.submit(chat(t));
    const users = agent.history.filter((m) => m.role === "user") as Array<{ text: string }>;
    assert.ok(users.length < 3);
    assert.equal(users.at(-1)!.text, "third");
    assert.equal(agent.history[0].role, "user");
  });
});

describe("outcome shape", () => {
  it("returns the delivered texts", async () => {
    const { agent } = setup(() => say("hello"));
    const outcome: TurnOutcome = await agent.submit(chat("x"));
    assert.deepEqual(outcome.texts, ["hello"]);
  });
});

describe("interaction routing", () => {
  const ctx = (level: "immediate" | "notify" | "silent" = "notify", activeCallMupId: string | null = null) => ({ level, activeCallMupId });

  it("starts turns from chat messages and voice transcripts", () => {
    assert.deepEqual(routeInteraction({ mupId: "mup-chat", action: "message", summary: "s", data: { text: "hello" } }, ctx("immediate")),
      { type: "turn", input: { text: "hello", source: "chat" }, thinking: true });
    assert.deepEqual(routeInteraction({ mupId: "mup-voice", action: "speech", summary: "User said", data: { transcript: "add task" } }, ctx("immediate")),
      { type: "turn", input: { text: "[Voice] add task", source: "voice" }, thinking: false });
    assert.equal(routeInteraction({ mupId: "mup-voice", action: "speech", summary: "x", data: {} }, ctx("silent")).type, "ignore");
    assert.equal(routeInteraction({ mupId: "mup-chat", action: "image", summary: "x" }, ctx("immediate")).type, "notice");
  });

  it("only immediate-level panels start turns; notify and silent do not", () => {
    assert.deepEqual(routeInteraction({ mupId: "mup-board", action: "click", summary: "B2" }, ctx("immediate")), { type: "panel", action: "click", summary: "B2" });
    assert.equal(routeInteraction({ mupId: "mup-board", action: "click", summary: "B2" }, ctx("notify")).type, "ignore");
    assert.equal(routeInteraction({ mupId: "mup-board", action: "click", summary: "B2" }, ctx("silent")).type, "ignore");
  });

  it("ignores interactions from the panel that is being called (no self-triggered loops)", () => {
    assert.equal(routeInteraction({ mupId: "mup-voice", action: "speech", summary: "x", data: { transcript: "own TTS" } }, ctx("immediate", "mup-voice")).type, "ignore");
    assert.equal(routeInteraction({ mupId: "mup-board", action: "click", summary: "echo" }, ctx("immediate", "mup-board")).type, "ignore");
    // a different panel is unaffected
    assert.equal(routeInteraction({ mupId: "mup-board", action: "click", summary: "x" }, ctx("immediate", "mup-voice")).type, "panel");
  });

  it("ToolHost exposes the panel being called while the call runs and clears it afterwards", async () => {
    const seen: Array<string | null> = [];
    let host!: ToolHost;
    const manager = makeManager();
    manager.activate("mup-progress");
    const bridge = makeBridge({ onCall: () => { seen.push(host.activeCallMupId); } });
    host = new ToolHost({ manager, bridge: bridge as never });
    host.buildTools();
    await host.execute({ id: "1", name: "mup-progress__addTask", args: { taskId: "a", name: "n" } });
    await host.execute({ id: "2", name: "open_panel", args: { panelId: "mup-board" } });
    assert.deepEqual(seen, ["mup-progress"]);
    assert.equal(host.activeCallMupId, null);
    // cleared even when the call fails
    await host.execute({ id: "3", name: "mup-progress__addTask", args: {} });
    assert.equal(host.activeCallMupId, null);
  });
});
