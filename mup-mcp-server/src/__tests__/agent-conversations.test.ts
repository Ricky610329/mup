import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { historyFromChatLog, MAX_CONVERSATIONS } from "../agent/agent.js";
import { PanelAuthoring } from "../agent/authoring.js";
import { GUIDE_TOOL } from "../agent/names.js";
import { InteractionBatcher, chatLogOf, routeInteraction } from "../agent/routing.js";
import type { ProviderResponse } from "../agent/types.js";
import { call, chat, pairingProblems, say, setup, tick, userTexts } from "./agent-kit.js";

describe("a new conversation is a clean start for the agent", () => {
  it("does not carry the message history over, and gets it back when the earlier conversation is opened again", async () => {
    const { agent, provider } = setup((req) => say(`seen ${req.messages.length} message(s)`));
    agent.switchConversation("chess");
    await agent.submit(chat("let us play chess"));
    await agent.submit(chat("e4"));
    assert.equal(agent.history.length, 4);

    assert.equal(agent.switchConversation("fresh"), true);
    assert.deepEqual(agent.history, []);
    const o = await agent.submit(chat("what were we doing?"));
    assert.equal(o.texts[0], "seen 1 message(s)");
    assert.equal(provider.requests.at(-1)!.messages.length, 1);
    assert.ok(!JSON.stringify(provider.requests.at(-1)!.messages).includes("chess"));

    agent.switchConversation("chess");
    assert.equal(agent.history.length, 4);
    assert.deepEqual(userTexts(agent.history), ["let us play chess", "e4"]);
    await agent.submit(chat("your move"));
    assert.equal(provider.requests.at(-1)!.messages.length, 5);
    assert.equal(agent.conversationId, "chess");
  });

  it("is a no-op for the conversation that is already current", () => {
    const { agent } = setup();
    agent.switchConversation("a");
    assert.equal(agent.switchConversation("a"), false);
  });

  it("drops what the person did on MUPs before the switch, so it is not reported in the new conversation", async () => {
    const { agent, manager, provider } = setup(() => say("ok"));
    manager.activate("mup-notes");
    agent.switchConversation("one");
    manager.addEvent("mup-notes", "edit", "typed a note about chess", {});
    agent.switchConversation("two");
    assert.equal(manager.drainEvents().length, 0);
    manager.addEvent("mup-notes", "edit", "typed a note in the new chat", {});
    await agent.submit(chat("hi"));
    const sent = (provider.requests[0].messages[0] as { text: string }).text;
    assert.doesNotMatch(sent, /about chess/);
    assert.match(sent, /typed a note in the new chat/, "what happens after the switch still counts");
  });

  it("swaps the state that lives outside the agent (call history, what authoring showed), and restores it for the conversation it belongs to", () => {
    const log: string[] = [];
    let state = "x";
    const { agent } = setup(undefined, {
      session: { save: () => { log.push(`save:${state}`); return state; }, restore: (s) => { log.push(`restore:${String(s)}`); state = s === undefined ? "fresh" : String(s); } },
    });
    state = "first-state";
    agent.switchConversation("a");
    state = "a-state";
    agent.switchConversation("b");
    state = "b-state";
    agent.switchConversation("a");
    assert.equal(state, "a-state");
    assert.deepEqual(log, ["save:first-state", "restore:undefined", "save:a-state", "restore:undefined", "save:b-state", "restore:a-state"]);
  });

  it("ends the run of the conversation that is left, and its late output never reaches the new one", async () => {
    const { agent, texts, outcomes } = setup(async () => { await tick(60); return say("late reply of the old conversation"); });
    agent.switchConversation("old");
    const run = agent.submit(chat("start"));
    await tick(10);
    agent.switchConversation("new");
    const o = await run;
    assert.equal(o.stopped, true);
    assert.deepEqual(texts, []);
    assert.deepEqual(agent.history, []);
    assert.equal(outcomes.length, 1);
    await tick(80);
    assert.deepEqual(agent.history, [], "nothing arrived later either");
    agent.switchConversation("old");
    assert.deepEqual(pairingProblems(agent.history), []);
  });

  it("drops messages that were queued for the conversation that is left", async () => {
    const { agent, provider } = setup(() => new Promise<ProviderResponse>(() => {}));
    agent.switchConversation("old");
    const first = agent.submit(chat("a"));
    await tick(10);
    const queuedBehind = agent.submit({ text: "b", source: "voice" });
    agent.switchConversation("new");
    const [o1, o2] = await Promise.all([first, queuedBehind]);
    assert.equal(o1.stopped, true);
    assert.equal(o2.stopped, true);
    assert.equal(agent.queued, 0);
    assert.equal(provider.requests.length, 1, "the queued message never ran");
  });

  it("rebuilds a conversation the host has no context for from the chat log, once", async () => {
    const { agent, provider } = setup(() => say("ok"));
    agent.switchConversation("old", [
      { role: "assistant", text: "stray" }, { role: "user", text: "hi" }, { role: "assistant", text: "hello" }, { role: "assistant", text: "anything else?" }, { role: "user", text: "play chess" },
    ]);
    assert.deepEqual(agent.history.map((m) => m.role), ["user", "assistant", "user"]);
    assert.match((agent.history[0] as { text: string }).text, /restored from the chat log/);
    await agent.submit(chat("e4"));
    agent.switchConversation("other");
    agent.switchConversation("old", [{ role: "user", text: "different log" }]); // a context that exists wins over a log
    assert.ok(userTexts(agent.history).some((t) => t.endsWith("play chess")));
    assert.ok(provider.requests.length === 1);
    assert.deepEqual(historyFromChatLog([{ role: "assistant", text: "only me" }]), []);
  });

  it("keeps the contexts of a bounded number of conversations", () => {
    const { agent } = setup();
    for (let i = 0; i < MAX_CONVERSATIONS + 5; i++) agent.switchConversation(`c${i}`, [{ role: "user", text: `m${i}` }]);
    agent.switchConversation("c0", []); // forgotten: starts empty
    assert.deepEqual(agent.history, []);
    agent.switchConversation(`c${MAX_CONVERSATIONS + 4}`);
    assert.equal(agent.history.length, 1);
  });

  it("keeps the echo windows: a MUP that the old run called a moment ago may still report that call, and that is not the person", () => {
    const { agent } = setup();
    agent.echo.record("mup-notes", Date.now() - 10, Date.now());
    agent.switchConversation("x");
    assert.equal(agent.echo.isEcho("mup-notes"), true);
  });

  it("records the echo of a call that was abandoned by a stop when that call ends", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let n = 0;
    const { agent, bridge } = setup(() => (++n === 1 ? call("o", "open_panel", { panelId: "mup-notes" }) : n === 2 ? call("a", "mup-notes__add", { text: "x" }) : say("never")));
    bridge.callFunction = async () => { await gate; return { content: [{ type: "text", text: "late" }], isError: false }; };
    const run = agent.submit(chat("go"));
    await tick(60);
    agent.stop();
    await run;
    const before = Date.now();
    release();
    await tick(20);
    assert.equal(agent.echo.isEcho("mup-notes", before + 10), true, "the window opened when the abandoned call ended");
  });
});

describe("what the chat tells the host about conversations", () => {
  const ctx = { activeCallMupId: null, level: "immediate" as const };
  it("stop and session are actions of the chat", () => {
    assert.deepEqual(routeInteraction({ mupId: "mup-chat", action: "stop", summary: "stop" }, ctx), { type: "stop" });
    const route = routeInteraction({ mupId: "mup-chat", action: "session", summary: "c", data: { id: "c1", messages: [{ role: "user", text: "hi" }, { role: "notice", text: "x" }, { role: "assistant", text: "" }] } }, ctx);
    assert.deepEqual(route, { type: "session", id: "c1", messages: [{ role: "user", text: "hi" }] });
    assert.deepEqual(routeInteraction({ mupId: "mup-chat", action: "session", summary: "c", data: {} }, ctx), { type: "ignore" });
  });

  it("keeps the newest messages of a long log and cuts long texts", () => {
    const log = Array.from({ length: 100 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `${i}` }));
    assert.equal(chatLogOf(log).length, 40);
    assert.equal(chatLogOf(log).at(-1)!.text, "99");
    assert.equal(chatLogOf([{ role: "user", text: "x".repeat(5000) }])[0].text.length, 2000);
    assert.deepEqual(chatLogOf("nonsense"), []);
  });

  it("forgets batched interactions that had not become a turn yet", () => {
    const timers: Array<() => void> = [];
    const submitted: string[] = [];
    const b = new InteractionBatcher({ debounceMs: 100, submit: (i) => submitted.push(i.text), nameOf: (id) => id, setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {} });
    b.add("mup-star", { action: "star-tap", summary: "Sirius" });
    assert.equal(b.size, 1);
    b.clear();
    assert.equal(b.size, 0);
    timers.forEach((t) => t());
    assert.deepEqual(submitted, []);
  });

  it("the authoring guide has to be read again in a conversation that has not read it", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mup-conv-"));
    try {
      const { manager, bridge } = setup();
      const authoring = new PanelAuthoring({ manager, bridge: bridge as never, generatedDir: dir });
      assert.equal(authoring.guideWasRead, false);
      await authoring.execute({ id: "g", name: GUIDE_TOOL, args: {} });
      const saved = authoring.saveSession();
      assert.deepEqual(saved, { guideRead: true });
      authoring.restoreSession(undefined);
      assert.equal(authoring.guideWasRead, false);
      authoring.restoreSession(saved);
      assert.equal(authoring.guideWasRead, true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a run that is stopped by switching leaves a valid history for when the conversation is opened again", async () => {
    let n = 0;
    const { agent } = setup(() => (++n === 1 ? call("w1", "wait", { seconds: 60 }) : say("later")), { waitMsPerSecond: 1000 });
    agent.switchConversation("tour");
    const run = agent.submit(chat("tour"));
    await tick(20);
    agent.switchConversation("elsewhere");
    await run;
    agent.switchConversation("tour");
    assert.deepEqual(pairingProblems(agent.history), []);
    const o = await agent.submit(chat("continue"));
    assert.equal(o.texts[0], "later");
  });
});
