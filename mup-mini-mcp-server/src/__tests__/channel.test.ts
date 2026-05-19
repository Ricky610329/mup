import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ChannelNotifier } from "../channel.js";
import type { MupManifest } from "../types.js";

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeManifest(fnNames: string[]): MupManifest {
  return {
    protocol: "mup/2026-03-17",
    id: "mup-test",
    name: "Test MUP",
    version: "1.0.0",
    description: "Test",
    functions: fnNames.map((n) => ({
      name: n,
      description: n,
      inputSchema: { type: "object", properties: {} },
    })),
  };
}

describe("ChannelNotifier", () => {
  it("debounces rapid interactions within 500ms into a single notification", async () => {
    const sent: Array<{ content: string; meta: Record<string, string> }> = [];
    const notifier = new ChannelNotifier(async (n) => {
      sent.push(n);
    });

    const manifest = makeManifest([]);
    notifier.notifyInteraction(manifest, "click", "clicked once");
    notifier.notifyInteraction(manifest, "click", "clicked twice");
    notifier.notifyInteraction(manifest, "click", "clicked thrice");

    await wait(700);

    assert.equal(sent.length, 1);
    assert.equal(sent[0].content, "clicked thrice");
    assert.equal(sent[0].meta.mup_id, "mup-test");
    assert.equal(sent[0].meta.mup_name, "Test MUP");
    assert.equal(sent[0].meta.action, "click");
  });

  it("sets reply_function=sendMessage when manifest declares sendMessage", async () => {
    const sent: Array<{ meta: Record<string, string> }> = [];
    const notifier = new ChannelNotifier(async (n) => {
      sent.push(n);
    });

    const manifest = makeManifest(["sendMessage", "other"]);
    notifier.notifyInteraction(manifest, "msg", "hi");

    await wait(700);
    assert.equal(sent[0].meta.reply_mup_id, "mup-test");
    assert.equal(sent[0].meta.reply_function, "sendMessage");
  });

  it("sets reply_function=speak when manifest declares speak (no sendMessage)", async () => {
    const sent: Array<{ meta: Record<string, string> }> = [];
    const notifier = new ChannelNotifier(async (n) => {
      sent.push(n);
    });

    const manifest = makeManifest(["speak"]);
    notifier.notifyInteraction(manifest, "talk", "yo");

    await wait(700);
    assert.equal(sent[0].meta.reply_function, "speak");
  });

  it("prefers sendMessage over speak when both exist", async () => {
    const sent: Array<{ meta: Record<string, string> }> = [];
    const notifier = new ChannelNotifier(async (n) => {
      sent.push(n);
    });

    const manifest = makeManifest(["speak", "sendMessage"]);
    notifier.notifyInteraction(manifest, "a", "b");

    await wait(700);
    assert.equal(sent[0].meta.reply_function, "sendMessage");
  });

  it("omits reply hints when neither sendMessage nor speak is declared", async () => {
    const sent: Array<{ meta: Record<string, string> }> = [];
    const notifier = new ChannelNotifier(async (n) => {
      sent.push(n);
    });

    const manifest = makeManifest(["doThing"]);
    notifier.notifyInteraction(manifest, "click", "summary");

    await wait(700);
    assert.equal(sent[0].meta.reply_mup_id, undefined);
    assert.equal(sent[0].meta.reply_function, undefined);
    assert.equal(sent[0].meta.mup_id, "mup-test");
  });

  it("forwards updateState with action=\"state\" and summary as content", async () => {
    const sent: Array<{ content: string; meta: Record<string, string> }> = [];
    const notifier = new ChannelNotifier(async (n) => {
      sent.push(n);
    });

    const manifest = makeManifest(["addNote"]);
    // mimics what index.ts does for bridge.onState
    notifier.notifyInteraction(manifest, "state", "3 notes total");

    await wait(700);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].content, "3 notes total");
    assert.equal(sent[0].meta.action, "state");
    assert.equal(sent[0].meta.mup_id, "mup-test");
  });

  it("forwards emitEvent with action=\"event:<name>\"", async () => {
    const sent: Array<{ content: string; meta: Record<string, string> }> = [];
    const notifier = new ChannelNotifier(async (n) => {
      sent.push(n);
    });

    const manifest = makeManifest(["start", "stop"]);
    // mimics what index.ts does for bridge.onEvent: action="event:<name>", content=event name
    notifier.notifyInteraction(manifest, "event:timer-complete", "timer-complete");

    await wait(700);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].content, "timer-complete");
    assert.equal(sent[0].meta.action, "event:timer-complete");
    assert.equal(sent[0].meta.mup_id, "mup-test");
  });
});
