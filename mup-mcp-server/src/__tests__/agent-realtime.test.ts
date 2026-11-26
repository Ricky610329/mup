import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MupManager } from "../manager.js";
import type { FunctionResult } from "../types.js";
import { Agent, type TurnInput } from "../agent/agent.js";
import { ToolHost } from "../agent/tools.js";
import { buildSystemPrompt } from "../agent/prompt.js";
import { routeInteraction, EchoGuard, InteractionBatcher, formatPanelTurn, ECHO_GRACE_MS, type RouteContext } from "../agent/routing.js";
import { ImmediateActions, immediateActionsFromHtml, cleanImmediateList } from "../agent/immediate.js";
import { FakeProvider, type FakeScript } from "../agent/providers/fake.js";
import { validatePanelHtml } from "../agent/panel-html.js";
import { minimalExample } from "../agent/guide.js";
import type { ProviderResponse } from "../agent/types.js";

// ---- Fixtures ----

function panelHtml(manifest: Record<string, unknown>): string {
  return `<html><script type="application/mup-manifest">${JSON.stringify(manifest)}</script></html>`;
}
const fn = (name: string) => ({ name, description: `${name} desc`, inputSchema: { type: "object", properties: {} } });

/** A notify panel that lists "user-move" as immediate, a silent one that lists it too, and a plain notify panel. */
function makeManager(): MupManager {
  const manager = new MupManager();
  manager.registerSystemMup({
    protocol: "mup/2026-03-17", id: "mup-chat", name: "對話", version: "1.0.0", description: "chat",
    functions: [fn("sendMessage")], notifications: { level: "immediate", overridable: false },
  });
  manager.scanFromHtml(panelHtml({ id: "mup-chess", name: "西洋棋", description: "Chess.", notifications: { level: "notify", overridable: true, immediate: ["user-move"] }, functions: [fn("move")] }), "chess.html");
  manager.scanFromHtml(panelHtml({ id: "mup-hush", name: "靜音", description: "Silent.", notifications: { level: "silent", overridable: true, immediate: ["user-move"] }, functions: [fn("move")] }), "hush.html");
  manager.scanFromHtml(panelHtml({ id: "mup-notes", name: "筆記", description: "Notes.", notifications: { level: "notify", overridable: true }, functions: [fn("add")] }), "notes.html");
  manager.scanFromHtml(panelHtml({ id: "mup-live", name: "即時", description: "Immediate level.", notifications: { level: "immediate", overridable: true }, functions: [fn("go")] }), "live.html");
  for (const id of ["mup-chess", "mup-hush", "mup-notes", "mup-live"]) manager.activate(id);
  return manager;
}

/** What main.ts passes to routeInteraction for an interaction of panel `id`. */
function ctxFor(manager: MupManager, id: string, extra: Partial<RouteContext> = {}): RouteContext {
  return { activeCallMupId: null, level: manager.getNotificationLevel(id), immediateActions: new ImmediateActions(manager).of(id), ...extra };
}
const ev = (mupId: string, action: string, summary = "s") => ({ mupId, action, summary });

// ---- Routing ----

describe("notifications.immediate: routing", () => {
  it("a listed action on a notify panel starts a turn; an unlisted one does not", () => {
    const m = makeManager();
    assert.deepEqual(routeInteraction(ev("mup-chess", "user-move", "User moved e2 to e4"), ctxFor(m, "mup-chess")), { type: "panel", action: "user-move", summary: "User moved e2 to e4" });
    assert.equal(routeInteraction(ev("mup-chess", "select-square", "x"), ctxFor(m, "mup-chess")).type, "ignore");
    // a notify panel without a list is unchanged
    assert.equal(routeInteraction(ev("mup-notes", "add", "x"), ctxFor(m, "mup-notes")).type, "ignore");
  });

  it("a silent panel stays silent, even for a listed action (also when the model silenced it at run time)", () => {
    const m = makeManager();
    assert.equal(routeInteraction(ev("mup-hush", "user-move"), ctxFor(m, "mup-hush")).type, "ignore");
    assert.equal(m.setNotificationLevel("mup-chess", "silent"), null);
    assert.equal(routeInteraction(ev("mup-chess", "user-move"), ctxFor(m, "mup-chess")).type, "ignore");
  });

  it("an immediate-level panel still reports every action", () => {
    const m = makeManager();
    assert.equal(routeInteraction(ev("mup-live", "anything"), ctxFor(m, "mup-live")).type, "panel");
  });

  it("ignores an interaction from the panel being called, and one that arrives just after such a call", () => {
    const m = makeManager();
    assert.equal(routeInteraction(ev("mup-chess", "user-move"), ctxFor(m, "mup-chess", { activeCallMupId: "mup-chess" })).type, "ignore");
    assert.equal(routeInteraction(ev("mup-chess", "user-move"), ctxFor(m, "mup-chess", { recentCall: true })).type, "ignore");
    // another panel being called does not matter
    assert.equal(routeInteraction(ev("mup-chess", "user-move"), ctxFor(m, "mup-chess", { activeCallMupId: "mup-notes" })).type, "panel");
  });

  it("works from the panel's own HTML, through manager, lookup and routing", () => {
    const m = makeManager();
    const lookup = new ImmediateActions(m);
    assert.deepEqual(lookup.of("mup-chess"), ["user-move"]);
    assert.deepEqual(lookup.of("mup-notes"), []);
    assert.deepEqual(lookup.of("nope"), []);
    assert.equal(lookup.has("mup-chess", "user-move"), true);
    assert.equal(lookup.has("mup-chess", "other"), false);
  });
});

describe("notifications.immediate: reading the list", () => {
  it("reads strings only, trimmed and without duplicates, and survives bad input", () => {
    assert.deepEqual(cleanImmediateList([" a ", "b", "a", "", 3, null]), ["a", "b"]);
    assert.deepEqual(cleanImmediateList("a"), []);
    assert.deepEqual(cleanImmediateList(undefined), []);
    assert.deepEqual(immediateActionsFromHtml(panelHtml({ name: "x", notifications: { immediate: ["timer-complete"] } })), ["timer-complete"]);
    assert.deepEqual(immediateActionsFromHtml("<html>no manifest</html>"), []);
    assert.deepEqual(immediateActionsFromHtml('<script type="application/mup-manifest">{ not json</script>'), []);
  });

  it("prefers the parsed manifest field when the manager provides it, and follows a panel that is replaced", () => {
    const withField = { get: () => ({ html: panelHtml({ name: "x" }), manifest: { notifications: { level: "notify", overridable: true, immediate: ["a"] } } }) };
    assert.deepEqual(new ImmediateActions(withField as never).of("p"), ["a"]);
    let html = panelHtml({ name: "x", notifications: { immediate: ["one"] } });
    const lookup = new ImmediateActions({ get: () => ({ html, manifest: {} }) } as never);
    assert.deepEqual(lookup.of("p"), ["one"]);
    html = panelHtml({ name: "x", notifications: { immediate: ["two"] } });
    assert.deepEqual(lookup.of("p"), ["two"]);
  });
});

// ---- Batching ----

/** A manual scheduler: timers fire only when the test advances the clock. */
function fakeClock() {
  let now = 1_000;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => now,
    setTimer: (f: () => void, ms: number) => { const id = ++seq; timers.set(id, { at: now + ms, fn: f }); return id; },
    clearTimer: (h: unknown) => { timers.delete(h as number); },
    advance(ms: number) {
      const target = now + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at; timers.delete(next[0]); next[1].fn();
      }
      now = target;
    },
  };
}

describe("notifications.immediate: batching", () => {
  const names: Record<string, string> = { "mup-chess": "西洋棋", "mup-timer": "計時器" };
  const make = (opts: { maxWaitMs?: number } = {}) => {
    const clock = fakeClock();
    const turns: TurnInput[] = [];
    const batcher = new InteractionBatcher({ debounceMs: 500, submit: (t) => turns.push(t), nameOf: (id) => names[id] ?? id, setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now, ...opts });
    return { clock, turns, batcher };
  };

  it("rapid interactions of one panel become a single turn after the quiet time", () => {
    const { clock, turns, batcher } = make();
    batcher.add("mup-chess", { action: "user-move", summary: "User moved e2 to e4" });
    clock.advance(200);
    batcher.add("mup-chess", { action: "user-move", summary: "User moved d2 to d4" });
    clock.advance(499);
    assert.equal(turns.length, 0);
    clock.advance(2);
    assert.equal(turns.length, 1);
    assert.equal(turns[0].source, "panel");
    assert.match(turns[0].text, /西洋棋/);
    assert.match(turns[0].text, /e2 to e4/);
    assert.match(turns[0].text, /d2 to d4/);
    assert.deepEqual(turns[0].trigger?.events.map((e) => e.summary), ["User moved e2 to e4", "User moved d2 to d4"]);
    assert.equal(batcher.size, 0);
  });

  it("keeps panels apart, and a steady stream cannot delay the turn for ever", () => {
    const { clock, turns, batcher } = make({ maxWaitMs: 1200 });
    batcher.add("mup-chess", { action: "user-move", summary: "m1" });
    batcher.add("mup-timer", { action: "timer-complete", summary: "Timer finished" });
    clock.advance(500);
    assert.deepEqual(turns.map((t) => t.trigger?.mupId).sort(), ["mup-chess", "mup-timer"]);
    turns.length = 0;
    for (let i = 0; i < 10; i++) { batcher.add("mup-chess", { action: "user-move", summary: `m${i}` }); clock.advance(400); }
    assert.equal(turns.length >= 1, true, "the turn started although interactions kept arriving");
  });

  it("tells the model that the user just acted and that a response is expected now", () => {
    const text = formatPanelTurn("mup-chess", "西洋棋", [{ action: "user-move", summary: "User moved e2 to e4" }]);
    assert.match(text, /^\[Real-time panel interaction\]/);
    assert.match(text, /"西洋棋" panel \(id mup-chess\)/);
    assert.match(text, /- user-move: User moved e2 to e4/);
    assert.match(text, /Respond now, in that panel where it makes sense/);
    assert.match(text, /do not repeat or undo it/);
    const many = formatPanelTurn("p", "P", Array.from({ length: 8 }, (_, i) => ({ action: "a", summary: `s${i}` })));
    assert.match(many, /3 earlier actions omitted/);
    assert.ok(!many.includes("s2") && many.includes("s7"));
  });

  it("the system prompt explains such turns", () => {
    assert.match(buildSystemPrompt(makeManager()), /\[Real-time panel interaction\]/);
  });
});

// ---- Echoes of the model's own calls ----

describe("notifications.immediate: loops", () => {
  it("EchoGuard covers the call and a grace period after it, per panel", () => {
    let now = 10_000;
    const g = new EchoGuard(ECHO_GRACE_MS, () => now);
    g.record("mup-chess", 9_000, 9_500);
    assert.equal(g.isEcho("mup-chess", 9_200), true, "during the call");
    assert.equal(g.isEcho("mup-chess", 9_500 + ECHO_GRACE_MS), true, "just after the call returned");
    assert.equal(g.isEcho("mup-chess", 9_500 + ECHO_GRACE_MS + 1), false, "later: a real user action");
    assert.equal(g.isEcho("mup-chess", 8_999), false, "before the call");
    assert.equal(g.isEcho("mup-notes", 9_200), false, "another panel");
    now = 9_300;
    assert.equal(g.isEcho("mup-chess"), true);
  });

  function agentWith(script: FakeScript) {
    const manager = makeManager();
    const bridge = {
      sendRaw: () => {}, isConnected: () => true, getPort: () => 1, waitForMupLoaded: async () => {},
      callFunction: async (): Promise<FunctionResult> => ({ content: [{ type: "text", text: "ok" }], isError: false }),
    };
    const tools = new ToolHost({ manager, bridge: bridge as never });
    const agent = new Agent({ provider: new FakeProvider(script), tools, manager, immediate: new ImmediateActions(manager), systemPrompt: () => "sys" });
    return { manager, agent };
  }
  const say = (text: string): ProviderResponse => ({ text, stopReason: "end", toolCalls: [] });
  const userTexts = (agent: Agent) => agent.history.filter((m) => m.role === "user").map((m) => (m as { text: string }).text);

  it("a listed action is not repeated as panel activity (it has its own turn); the others still are", async () => {
    const { manager, agent } = agentWith(() => say("ok"));
    manager.addEvent("mup-chess", "user-move", "User moved e2 to e4");
    manager.addEvent("mup-chess", "select-square", "User selected e4");
    await agent.submit({ text: "hello", source: "chat" });
    const text = userTexts(agent)[0];
    assert.match(text, /select-square: User selected e4/);
    assert.doesNotMatch(text, /user-move/);
  });

  it("an interaction that arrives just after a model call on that panel is not reported; a later one is", async () => {
    const { manager, agent } = agentWith(() => say("ok"));
    const now = Date.now();
    agent.echo.record("mup-notes", now - 1_000, now - 100); // the call returned 100 ms ago
    manager.addEvent("mup-notes", "add", "late echo of the call");
    agent.echo.record("mup-chess", now - 10_000, now - 9_000); // long ago
    manager.addEvent("mup-chess", "select-square", "a real user action");
    await agent.submit({ text: "hello", source: "chat" });
    const text = userTexts(agent)[0];
    assert.doesNotMatch(text, /late echo/);
    assert.match(text, /a real user action/);
  });

  it("a panel call made by the model opens a window for that panel", async () => {
    let n = 0;
    const { agent } = agentWith(() => (n++ === 0
      ? { text: "", stopReason: "tool_use", toolCalls: [{ id: "c1", name: "mup-notes__add", args: {} }] }
      : say("done")));
    await agent.submit({ text: "add a note", source: "chat" });
    assert.equal(agent.echo.isEcho("mup-notes"), true);
    assert.equal(agent.echo.isEcho("mup-chess"), false);
  });

  it("the turn start hook receives what triggered a panel turn", async () => {
    const { agent } = agentWith(() => say("ok"));
    const seen: Array<TurnInput["trigger"]> = [];
    agent.hooks = { onTurnStart: (input) => { seen.push(input.trigger); } };
    await agent.submit({ text: "x", source: "panel", trigger: { mupId: "mup-chess", mupName: "西洋棋", events: [{ action: "user-move", summary: "m" }] } });
    await agent.submit({ text: "y", source: "chat" });
    assert.equal(seen[0]?.mupName, "西洋棋");
    assert.equal(seen[1], undefined);
  });
});

// ---- Authoring ----

describe("notifications.immediate: panels written by the model", () => {
  const withList = (list: string) => minimalExample("counter").replace('  "darkMode": true,\n', `  "darkMode": true,\n  "notifications": { "immediate": ${list} },\n`);

  it("accepts a list of actions the code reports", () => {
    const v = validatePanelHtml(withList('["increment", "decrement"]'), "counter");
    assert.deepEqual(v.errors, []);
    assert.deepEqual(v.warnings, []);
  });

  it("rejects a list that is not an array of names, and warns about an action the code never reports", () => {
    assert.ok(validatePanelHtml(withList('"increment"'), "counter").errors.some((e) => /notifications\.immediate must be a non-empty array/.test(e)));
    assert.ok(validatePanelHtml(withList("[]"), "counter").errors.some((e) => /notifications\.immediate/.test(e)));
    assert.ok(validatePanelHtml(withList("[1]"), "counter").errors.some((e) => /notifications\.immediate/.test(e)));
    const w = validatePanelHtml(withList('["increment", "answer-submitted"]'), "counter").warnings.join("\n");
    assert.match(w, /never uses: answer-submitted/);
    assert.doesNotMatch(w, /never uses: increment/);
  });

  it("the example in the guide still validates", () => {
    assert.deepEqual(validatePanelHtml(minimalExample("counter"), "counter").errors, []);
  });
});
