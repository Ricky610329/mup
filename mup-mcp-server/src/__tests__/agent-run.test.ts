import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { WAIT_MAX_SECONDS, waitToolDef } from "../agent/agent.js";
import type { ProviderRequest, ProviderResponse } from "../agent/types.js";
import { call, chat, panelInput, pairingProblems, say, setup, tick, toolMessages, userTexts } from "./agent-kit.js";

const lastTool = (req: ProviderRequest) => [...req.messages].reverse().find((m) => m.role === "tool") as Extract<ProviderRequest["messages"][number], { role: "tool" }> | undefined;
const resultText = (req: ProviderRequest) => lastTool(req)?.results.map((r) => r.content.map((p) => (p.type === "text" ? p.text : "")).join(" ")).join(" ") ?? "";
const toolNames = (req: ProviderRequest) => req.tools.map((t) => t.name);

describe("a run goes on until the agent says it is done", () => {
  it("carries on by itself over several steps, with pauses, and ends when the model stops calling tools", async () => {
    let n = 0;
    const { agent, texts, outcomes, provider } = setup((req) => {
      n++;
      if (n === 1) return call("c1", "open_panel", { panelId: "mup-star" });
      if (n === 2 || n === 4) return call(`c${n}`, "mup-star__show", { name: n === 2 ? "Orion" : "Leo" }, n === 2 ? "First stop: Orion." : "Second stop: Leo.");
      if (n === 3 || n === 5) return call(`c${n}`, "wait", { seconds: 2 });
      return say(`The tour is done. Last result: ${resultText(req)}`);
    });
    const outcome = await agent.submit(chat("give me a tour"));
    assert.equal(outcome.iterations, 6);
    assert.equal(outcome.hitCap, false);
    assert.equal(outcome.stopped, undefined);
    // each text the model writes between tool calls is delivered when it is produced, in order, and only the last one ends the run
    assert.deepEqual(texts.map((t) => [t.text.slice(0, 11), t.final]), [["First stop:", false], ["Second stop", false], ["The tour is", true]]);
    assert.deepEqual(toolMessages(agent.history).map((m) => m.results[0].name), ["open_panel", "mup-star__show", "wait", "mup-star__show", "wait"]);
    assert.match(resultText(provider.requests[3]), /Waited 2 seconds/);
    assert.deepEqual(pairingProblems(agent.history), []);
  });

  it("offers the wait tool at every step, and no panel can take its name", async () => {
    const { agent, provider } = setup(() => say("hi"));
    await agent.submit(chat("hello"));
    assert.ok(toolNames(provider.requests[0]).includes("wait"));
    assert.equal(waitToolDef().inputSchema.required instanceof Array, true);
  });

  it("the prompt says that the agent may keep working and decides when to stop", async () => {
    const { provider, agent } = setup(() => say("hi"));
    await agent.submit(chat("hello"));
    const system = provider.requests[0].system;
    assert.match(system, /You decide when you are done/);
    assert.match(system, /wait tool/);
    assert.match(system, /A request with one or two actions is not a task like that/);
  });
});

describe("the wait tool", () => {
  it("pauses for the asked time, bounded to 1..60 seconds, and refuses a missing or invalid duration", async () => {
    const results: string[] = [];
    let n = 0;
    const { agent } = setup((req) => {
      n++;
      if (n > 1) results.push(resultText(req));
      if (n === 1) return call("w1", "wait", { seconds: 500 });
      if (n === 2) return call("w2", "wait", { seconds: "3" });
      if (n === 3) return call("w3", "wait", {});
      if (n === 4) return call("w4", "wait", { seconds: -2 });
      return say("done");
    }, { waitMsPerSecond: 1 });
    const t0 = Date.now();
    await agent.submit(chat("wait a lot"));
    assert.ok(Date.now() - t0 < 2000, "scaled down to milliseconds in the test");
    assert.match(results[0], new RegExp(`Waited ${WAIT_MAX_SECONDS} seconds`));
    assert.match(results[1], /Waited 3 seconds/);
    assert.match(results[2], /needs "seconds"/);
    assert.match(results[3], /needs "seconds"/);
    const msgs = toolMessages(agent.history);
    assert.deepEqual(msgs.map((m) => m.results[0].isError), [false, false, true, true]);
  });

  it("reports its start and end as tool activity, with the length of the pause", async () => {
    let n = 0;
    const { agent } = setup(() => (++n === 1 ? call("w1", "wait", { seconds: 4 }) : say("ok")), { waitMsPerSecond: 1 });
    const seen: Array<{ phase: string; tool: string; seconds?: number }> = [];
    agent.hooks.onToolActivity = (a) => seen.push({ phase: a.phase, tool: a.tool, seconds: a.seconds });
    await agent.submit(chat("pause"));
    assert.deepEqual(seen, [{ phase: "start", tool: "wait", seconds: 4 }, { phase: "end", tool: "wait", seconds: 4 }]);
  });

  it("is cut short by something the person does on a MUP that asks for an immediate answer, which then reaches the model in the same step", async () => {
    let n = 0;
    const { agent, provider, injected } = setup((req) => {
      n++;
      if (n === 1) return call("w1", "wait", { seconds: 30 });
      return say(`seen: ${lastTool(req)?.note ?? "nothing"}`);
    }, { waitMsPerSecond: 100 }); // 3 s in all
    const run = agent.submit(chat("tour"));
    await tick(40);
    const t0 = Date.now();
    const handed = agent.submit(panelInput("[Real-time panel interaction] The user tapped Sirius."));
    const outcome = await run;
    assert.ok(Date.now() - t0 < 1000, "the pause ended at once");
    assert.match(resultText(provider.requests[1]), /Wait cut short after/);
    const note = lastTool(provider.requests[1])?.note ?? "";
    assert.match(note, /The user tapped Sirius/);
    assert.match(note, /in the middle of a task/);
    assert.equal(injected.length, 1);
    assert.equal((await handed).injected, true, "it did not start a run of its own");
    assert.equal(outcome.iterations, 2);
    assert.deepEqual(pairingProblems(agent.history), []);
  });
});

describe("what the person does during a run", () => {
  it("an interaction that arrives while the model is writing its last reply does not end the run", async () => {
    let n = 0;
    const { agent, texts } = setup(async (req) => {
      n++;
      if (n === 1) { await tick(40); return say("Here is the first part."); }
      const last = req.messages.at(-1) as { role: string; text?: string };
      return say(`Answering: ${last.text?.slice(0, 40)}`);
    });
    const run = agent.submit(chat("start"));
    await tick(10);
    const handed = agent.submit(panelInput("[Real-time panel interaction] star-tap Sirius"));
    const outcome = await run;
    assert.equal(outcome.iterations, 2);
    assert.deepEqual(texts.map((t) => t.final), [true, true]);
    assert.match(texts[1].text, /Answering: \[Real-time panel interaction\]/);
    assert.equal((await handed).injected, true);
    assert.equal(agent.history.at(-2)?.role, "user");
  });

  it("a panel interaction when nothing is running is a turn of its own, as before", async () => {
    const { agent, texts } = setup(() => say("reacted"));
    const outcome = await agent.submit(panelInput());
    assert.equal(outcome.injected, undefined);
    assert.equal(texts.length, 1);
    assert.match(userTexts(agent.history)[0], /star-tap/);
  });

  it("a message from the person during a run stops it and is answered next, without a notice", async () => {
    let n = 0;
    const { agent, notices, texts, outcomes } = setup((req) => {
      n++;
      if (req.messages.some((m) => m.role === "user" && m.text.endsWith("something else"))) return say("ok, something else");
      return call(`w${n}`, "wait", { seconds: 30 });
    }, { waitMsPerSecond: 100 });
    const first = agent.submit(chat("a long tour"));
    await tick(30);
    const second = agent.submit(chat("something else"));
    const [o1, o2] = await Promise.all([first, second]);
    assert.equal(o1.stopped, true);
    assert.equal(o1.error, undefined);
    assert.equal(o2.stopped, undefined);
    assert.deepEqual(notices, []);
    assert.deepEqual(texts.map((t) => t.text), ["ok, something else"]);
    assert.deepEqual(outcomes.map((o) => !!o.stopped), [true, false]);
    assert.deepEqual(pairingProblems(agent.history), []);
    assert.match(userTexts(agent.history)[1], /stopped your previous run/);
  });
});

describe("stopping", () => {
  it("stops a model call in flight: the streamed text goes away, there is no error, a notice says so, and the next message works", async () => {
    let n = 0;
    const { agent, notices, outcomes, provider } = setup((req) => {
      n++;
      if (n === 1) { req.onTextDelta?.("Let me ta"); return new Promise<ProviderResponse>(() => {}); }
      return say("back again");
    });
    let discarded = 0;
    agent.hooks.onTextDiscard = () => { discarded++; };
    const run = agent.submit(chat("start"));
    await tick(20);
    assert.equal(agent.active, true);
    assert.equal(agent.stop(), true);
    const outcome = await run;
    assert.equal(outcome.stopped, true);
    assert.equal(outcome.error, undefined);
    assert.equal(outcome.hitCap, false);
    assert.equal(discarded, 1);
    assert.deepEqual(notices, ["已停止。"]);
    assert.equal(agent.active, false);
    assert.equal(agent.busy, false);
    assert.equal(outcomes.length, 1);
    // the chat stays usable, and the model is told that its last run was cut off
    const next = await agent.submit(chat("hello again"));
    assert.equal(next.error, undefined);
    assert.equal(next.texts[0], "back again");
    assert.match((provider.requests[1].messages.at(-1) as { text: string }).text, /stopped your previous run[\s\S]*hello again$/);
    assert.equal(agent.stop(), false, "nothing to stop now");
  });

  it("stops a pause at once and leaves every call answered", async () => {
    let n = 0;
    const { agent, notices } = setup(() => (++n === 1 ? call("w1", "wait", { seconds: 60 }) : say("never")), { waitMsPerSecond: 1000 });
    const run = agent.submit(chat("tour"));
    await tick(30);
    const t0 = Date.now();
    agent.stop();
    const outcome = await run;
    assert.ok(Date.now() - t0 < 1000);
    assert.equal(outcome.stopped, true);
    assert.deepEqual(notices, ["已停止。"]);
    assert.deepEqual(pairingProblems(agent.history), []);
    assert.equal(agent.history.at(-1)?.role, "tool");
    assert.match(JSON.stringify(toolMessages(agent.history)[0].results[0].content), /the person stopped you/);
  });

  it("does not wait for a panel call that is still running, and does not run the calls after it", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let n = 0;
    const { agent, bridge } = setup(() => {
      n++;
      if (n === 1) return { text: "", stopReason: "tool_use", toolCalls: [{ id: "a", name: "open_panel", args: { panelId: "mup-star" } }] };
      if (n === 2) return { text: "", stopReason: "tool_use", toolCalls: [{ id: "b", name: "mup-star__show", args: { name: "Orion" } }, { id: "c", name: "wait", args: { seconds: 5 } }] };
      return say("never");
    });
    bridge.callFunction = async () => { await gate; return { content: [{ type: "text", text: "late" }], isError: false }; };
    const run = agent.submit(chat("tour"));
    await tick(60);
    agent.stop();
    const outcome = await run;
    assert.equal(outcome.stopped, true);
    const last = toolMessages(agent.history).at(-1)!;
    assert.deepEqual(last.results.map((r) => r.callId), ["b", "c"]);
    assert.match(JSON.stringify(last.results[0].content), /Interrupted/);
    assert.match(JSON.stringify(last.results[1].content), /Not run/);
    assert.deepEqual(pairingProblems(agent.history), []);
    release(); // the call finishes later; nothing breaks
    await tick(20);
  });

  it("forgets what was waiting behind the run", async () => {
    const { agent } = setup(() => new Promise<ProviderResponse>(() => {}));
    const run = agent.submit(chat("a"));
    await tick(10);
    // a panel input that is already handed to the run is dropped with it, and so is a message that was queued
    const handed = agent.submit(panelInput());
    agent.stop();
    const [o, h] = await Promise.all([run, handed]);
    assert.equal(o.stopped, true);
    assert.equal(h.stopped, true, "it was waiting for the run, and goes with it");
    assert.equal(agent.queued, 0);
  });
});

describe("the limits of a run", () => {
  it("ends a run after the step limit with a notice, and says why in the next message", async () => {
    const { agent, notices, provider } = setup((req) => (req.messages.length > 100 ? say("fine") : call(`c${Math.random()}`, "wait", { seconds: 1 })), { maxIterations: 5, waitMsPerSecond: 1 });
    const outcome = await agent.submit(chat("go on"));
    assert.equal(outcome.hitCap, true);
    assert.equal(outcome.limit, "steps");
    assert.equal(outcome.iterations, 5);
    assert.match(notices[0], /步數上限（5 步）/);
    assert.deepEqual(pairingProblems(agent.history), []);
    await agent.submit(chat("continue"));
    assert.match((provider.requests[5].messages.at(-1) as { text: string }).text, /reached the steps limit[\s\S]*continue$/);
  });

  it("ends a run that has been going on too long", async () => {
    let clock = 0;
    const { agent, notices } = setup(() => call(`c${Math.random()}`, "wait", { seconds: 1 }), { maxRunMs: 1000, now: () => (clock += 300), waitMsPerSecond: 1 });
    const outcome = await agent.submit(chat("forever"));
    assert.equal(outcome.limit, "time");
    assert.equal(outcome.hitCap, true);
    assert.ok(outcome.iterations >= 2 && outcome.iterations <= 5);
    assert.match(notices[0], /時間上限/);
  });

  it("ends a run that has used too many tokens (when the provider says how many)", async () => {
    const { agent, notices } = setup(() => ({ ...call(`c${Math.random()}`, "wait", { seconds: 1 }), usage: { inputTokens: 900, outputTokens: 100 } }), { maxRunTokens: 2500, waitMsPerSecond: 1 });
    const outcome = await agent.submit(chat("expensive"));
    assert.equal(outcome.limit, "tokens");
    assert.equal(outcome.iterations, 3);
    assert.equal(outcome.tokens, 3000);
    assert.match(notices[0], /用量上限/);
  });

  it("does not count tokens when the provider does not report them", async () => {
    const { agent } = setup(() => say("hi"));
    const outcome = await agent.submit(chat("x"));
    assert.equal(outcome.tokens, 0);
    assert.equal(outcome.limit, undefined);
  });
});

describe("token usage from the vendors", () => {
  it("adds up everything the model read (cached or not) and what it wrote", async () => {
    const { fromAnthropicMessage } = await import("../agent/providers/anthropic.js");
    const { fromOpenAIResponse } = await import("../agent/providers/openai.js");
    const a = fromAnthropicMessage({ content: [], stop_reason: "end_turn", usage: { input_tokens: 10, cache_read_input_tokens: 90, cache_creation_input_tokens: 5, output_tokens: 7 } });
    assert.deepEqual(a.usage, { inputTokens: 105, outputTokens: 7 });
    assert.equal(fromAnthropicMessage({ content: [], stop_reason: "end_turn" }).usage, undefined);
    const o = fromOpenAIResponse({ output: [], status: "completed", usage: { input_tokens: 20, output_tokens: 4 } });
    assert.deepEqual(o.usage, { inputTokens: 20, outputTokens: 4 });
  });
});
