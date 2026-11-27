import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildSystemPrompt, formatWorkspaceChange, formatWorkspaceState, workspaceView } from "../agent/prompt.js";
import type { ProviderRequest } from "../agent/types.js";
import { call, chat, say, setup, toolMessages } from "./agent-kit.js";

const noteOf = (req: ProviderRequest): string => (req.messages.filter((m) => m.role === "tool").at(-1) as { note?: string } | undefined)?.note ?? "";
const lastUserText = (req: ProviderRequest): string => (req.messages.filter((m) => m.role === "user").at(-1) as { text: string }).text;
const toolNames = (req: ProviderRequest) => req.tools.map((t) => t.name);

describe("the agent knows which MUPs are open", () => {
  it("the system prompt carries a compact open/closed block, rebuilt at every request", () => {
    const { manager } = setup();
    const before = buildSystemPrompt(manager);
    assert.match(before, /## Which panels are open\nOpen now: \(none\)\nClosed: mup-star, mup-notes, mup-chess\n/);
    manager.activate("mup-notes");
    const after = buildSystemPrompt(manager);
    assert.match(after, /Open now: mup-notes\nClosed: mup-star, mup-chess\n/);
    assert.doesNotMatch(after, /\[open\]|\[closed\]/, "the catalog above it does not change with the state");
    // the list of MUPs itself is the same text whatever is open: only the small block differs
    const catalog = (s: string) => s.slice(s.indexOf("## Panels"), s.indexOf("## Which panels are open"));
    assert.equal(catalog(before), catalog(after));
  });

  it("an instance of a multi-instance MUP counts as open", () => {
    const { manager } = setup();
    manager.activate("mup-notes");
    const view = workspaceView(manager);
    assert.deepEqual(view.open.map((m) => m.id), ["mup-notes"]);
    assert.deepEqual(view.closed.map((m) => m.id), ["mup-star", "mup-chess"]);
    assert.equal(formatWorkspaceState(view), "Open now: mup-notes\nClosed: mup-star, mup-chess");
  });

  it("tells the model what the person opened by hand during a run, in a note that stays in the history", async () => {
    let n = 0;
    const { agent, manager, provider } = setup((req) => {
      n++;
      if (n === 1) return call("w1", "wait", { seconds: 1 });
      if (n === 2) return call("w2", "wait", { seconds: 1 });
      return say("done");
    });
    const hook = agent.hooks;
    hook.onToolActivity = (a) => { if (a.phase === "end" && a.callId === "w1") manager.activate("mup-notes"); };
    await agent.submit(chat("go"));
    assert.equal(noteOf(provider.requests[1]).includes("[MUPs changed by the person since your last step]"), true);
    assert.match(noteOf(provider.requests[1]), /Opened: mup-notes \(Notes\)/);
    assert.match(noteOf(provider.requests[1]), /Open now: mup-notes\. Closed: mup-star, mup-chess/);
    // the next step has the same note in its history, and no second note
    assert.equal(toolMessages(provider.requests[2].messages).filter((m) => m.note).length, 1);
    // the new MUP's tools are offered from that step on
    assert.ok(toolNames(provider.requests[1]).includes("mup-notes__add"));
  });

  it("tells the model that a MUP was closed, stops offering its functions, and answers a call to it with an error", async () => {
    let n = 0;
    const { agent, manager, provider } = setup((req) => {
      n++;
      if (n === 1) return call("o1", "open_panel", { panelId: "mup-star" });
      if (n === 2) return call("w1", "wait", { seconds: 1 });
      if (n === 3) return call("s1", "mup-star__show", { name: "Orion" }); // the model still thinks it is open
      return say(`result: ${JSON.stringify((req.messages.at(-1) as { results: unknown }).results)}`);
    });
    agent.hooks.onToolActivity = (a) => { if (a.phase === "end" && a.callId === "w1") manager.deactivate("mup-star"); };
    const outcome = await agent.submit(chat("tour"));
    // opening it itself needed no note
    assert.equal(noteOf(provider.requests[1]), "");
    // the person closing it did
    const note = noteOf(provider.requests[2]);
    assert.match(note, /Closed: mup-star \(Star map\)/);
    assert.match(note, /call open_panel to open it again/);
    assert.ok(toolNames(provider.requests[1]).includes("mup-star__show"));
    assert.ok(!toolNames(provider.requests[2]).includes("mup-star__show"));
    // a call made anyway is refused, not run
    assert.match(outcome.texts.at(-1)!, /Unknown tool.*open_panel/);
    assert.match(provider.requests[3].system, /Open now: \(none\)\nClosed: mup-star/);
  });

  it("lets the model open a closed MUP again", async () => {
    let n = 0;
    const { agent, manager, provider } = setup((req) => {
      n++;
      if (n === 1) return call("o1", "open_panel", { panelId: "mup-star" });
      if (n === 2) return call("w1", "wait", { seconds: 1 });
      if (n === 3) return call("o2", "open_panel", { panelId: "mup-star" });
      if (n === 4) return call("s1", "mup-star__show", { name: "Orion" });
      return say("shown");
    });
    agent.hooks.onToolActivity = (a) => { if (a.phase === "end" && a.callId === "w1") manager.deactivate("mup-star"); };
    await agent.submit(chat("tour"));
    assert.ok(toolNames(provider.requests[3]).includes("mup-star__show"));
    assert.equal(noteOf(provider.requests[3]), "", "the model's own reopening is not reported to it");
  });

  it("reports changes made between two messages with the next message, and says nothing when nothing changed", async () => {
    const { agent, manager, provider } = setup(() => say("ok"));
    await agent.submit(chat("first"));
    assert.doesNotMatch(lastUserText(provider.requests[0]), /MUPs changed/, "the first look only records the state");
    manager.activate("mup-chess");
    await agent.submit(chat("second"));
    assert.match(lastUserText(provider.requests[1]), /^second\n\n\[MUPs changed by the person since your last step\]\nOpened: mup-chess \(Chess\)/);
    await agent.submit(chat("third"));
    assert.equal(lastUserText(provider.requests[2]), "third");
  });

  it("keeps what each conversation was told: after switching back, the changes made meanwhile are reported there", async () => {
    const { agent, manager, provider } = setup(() => say("ok"));
    manager.activate("mup-star");
    agent.switchConversation("a");
    await agent.submit(chat("hello in a"));
    agent.switchConversation("b");
    await agent.submit(chat("hello in b"));
    assert.doesNotMatch(lastUserText(provider.requests[1]), /MUPs changed/);
    manager.deactivate("mup-star"); // while the person is in conversation b
    agent.switchConversation("a");
    await agent.submit(chat("back in a"));
    assert.match(lastUserText(provider.requests[2]), /Closed: mup-star \(Star map\)/);
  });

  it("describes a change in a handful of lines", () => {
    const text = formatWorkspaceChange([{ id: "mup-notes", name: "Notes" }], [{ id: "mup-star", name: "Star map" }], { open: [{ id: "mup-notes", name: "Notes" }], closed: [{ id: "mup-star", name: "Star map" }] });
    assert.equal(text.split("\n").length, 4);
    assert.equal(formatWorkspaceChange([], [], { open: [], closed: [] }), "");
  });
});
