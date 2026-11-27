// Shared fixtures for the agent tests that are about runs, conversations and open MUPs (not a test file itself).
import { MupManager } from "../manager.js";
import type { FunctionResult } from "../types.js";
import { Agent, type AgentDeps, type TurnInput, type TurnOutcome } from "../agent/agent.js";
import { ToolHost } from "../agent/tools.js";
import { buildSystemPrompt, workspaceView } from "../agent/prompt.js";
import { FakeProvider, type FakeScript } from "../agent/providers/fake.js";
import type { Message, ProviderResponse } from "../agent/types.js";

const panelHtml = (manifest: Record<string, unknown>) => `<html><script type="application/mup-manifest">${JSON.stringify(manifest)}</script></html>`;
const fn = (name: string, properties: Record<string, unknown> = {}, required: string[] = []) =>
  ({ name, description: `${name} desc`, inputSchema: { type: "object", properties, required } });

export function makeManager(): MupManager {
  const manager = new MupManager();
  manager.registerSystemMup({
    protocol: "mup/2026-03-17", id: "mup-chat", name: "Chat", version: "1.0.0", description: "chat",
    functions: [fn("sendMessage", { text: { type: "string" } }, ["text"])],
    notifications: { level: "immediate", overridable: false },
  });
  manager.scanFromHtml(panelHtml({ id: "mup-star", name: "Star map", description: "Sky. More text.", notifications: { level: "notify", overridable: true, immediate: ["star-tap"] }, functions: [fn("show", { name: { type: "string" } }, ["name"])] }), "star.html");
  manager.scanFromHtml(panelHtml({ id: "mup-notes", name: "Notes", description: "Sticky notes.", notifications: { level: "notify", overridable: true }, functions: [fn("add", { text: { type: "string" } }, ["text"])] }), "notes.html");
  manager.scanFromHtml(panelHtml({ id: "mup-chess", name: "Chess", description: "A board.", notifications: { level: "notify", overridable: true }, functions: [fn("move")] }), "chess.html");
  return manager;
}

export function makeBridge() {
  const calls: Array<{ mupId: string; fn: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    sendRaw: () => {},
    isConnected: () => true,
    getPort: () => 3333,
    waitForMupLoaded: async () => {},
    callFunction: async (mupId: string, fnName: string, args: Record<string, unknown>): Promise<FunctionResult> => {
      calls.push({ mupId, fn: fnName, args });
      return { content: [{ type: "text", text: `ok:${fnName}` }], isError: false };
    },
  };
}

export const call = (id: string, name: string, args: Record<string, unknown> = {}, text = ""): ProviderResponse => ({ text, stopReason: "tool_use", toolCalls: [{ id, name, args }] });
export const say = (text: string): ProviderResponse => ({ text, stopReason: "end", toolCalls: [] });
export const chat = (text: string): TurnInput => ({ text, source: "chat" });
export const panelInput = (text = "[Real-time panel interaction] star-tap"): TurnInput => ({ text, source: "panel", trigger: { mupId: "mup-star", mupName: "Star map", events: [{ action: "star-tap", summary: "Sirius" }] } });
export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

export function toolMessages(history: Message[]): Array<Extract<Message, { role: "tool" }>> {
  return history.filter((m): m is Extract<Message, { role: "tool" }> => m.role === "tool");
}
export const userTexts = (history: Message[]): string[] => history.filter((m) => m.role === "user").map((m) => (m as { text: string }).text);

/** Every assistant tool call must be answered by the very next tool message (both vendor APIs 400 otherwise). */
export function pairingProblems(history: Message[]): string[] {
  const problems: string[] = [];
  history.forEach((m, i) => {
    if (m.role === "assistant" && m.toolCalls.length > 0) {
      const next = history[i + 1];
      if (!next || next.role !== "tool") problems.push(`tool call at ${i} has no result message`);
      else if (next.results.map((r) => r.callId).join() !== m.toolCalls.map((c) => c.id).join()) problems.push(`results at ${i + 1} do not match the calls`);
    }
    if (m.role === "tool") {
      const prev = history[i - 1];
      if (!prev || prev.role !== "assistant" || prev.toolCalls.length === 0) problems.push(`orphan tool result at ${i}`);
    }
  });
  return problems;
}

export function setup(script?: FakeScript, agentOpts: Partial<AgentDeps> = {}) {
  const manager = makeManager();
  const bridge = makeBridge();
  const tools = new ToolHost({ manager, bridge: bridge as never });
  const provider = new FakeProvider(script);
  const agent = new Agent({
    provider, tools, manager, waitMsPerSecond: 5,
    workspace: () => workspaceView(manager),
    systemPrompt: () => buildSystemPrompt(manager),
    ...agentOpts,
  });
  const texts: Array<{ text: string; final: boolean }> = [];
  const notices: string[] = [];
  const injected: TurnInput[] = [];
  const outcomes: TurnOutcome[] = [];
  agent.hooks = {
    onText: (text, { final }) => { texts.push({ text, final }); },
    onNotice: (text) => { notices.push(text); },
    onInjected: (input) => { injected.push(input); },
    onTurnEnd: (_input, outcome) => { outcomes.push(outcome); },
  };
  return { manager, bridge, tools, provider, agent, texts, notices, injected, outcomes };
}
