import type { Message, Provider, ProviderRequest, ProviderResponse, ToolResult } from "../types.js";
import { CREATE_PANEL_TOOL, GUIDE_TOOL } from "../names.js";
import { minimalExample } from "../guide.js";

export const FAKE_PANEL_ID = "mup-progress";
export const FAKE_ADD_TASK_TOOL = `${FAKE_PANEL_ID}__addTask`;

export type FakeScript = (request: ProviderRequest) => ProviderResponse | Promise<ProviderResponse>;

function countToolCalls(messages: Message[]): number {
  return messages.reduce((n, m) => n + (m.role === "assistant" ? m.toolCalls.length : 0), 0);
}

function resultText(r: ToolResult): string {
  return r.content.map((p) => (p.type === "text" ? p.text : "[image]")).join(" ").trim();
}

export const FAKE_GEN_ID = "gen-counter";
export const FAKE_GEN_SET_TOOL = `${FAKE_GEN_ID}__setCount`;

type GenVariant = "good" | "bad" | "broken";

/** The first submission of each /gen variant; the corrected retry is always the plain example. */
export function fakeGenHtml(variant: GenVariant, attempt: number): string {
  const good = minimalExample(FAKE_GEN_ID);
  if (attempt > 1 || variant === "good") return good;
  // bad: declared getCount is never registered (and getCnt is registered but undeclared)
  if (variant === "bad") return good.replace("registerFunction('getCount'", "registerFunction('getCnt'");
  // broken: passes every static check, then throws when the page loads
  return good.replace("  mup.onReady(", "  initStorage();\n  mup.onReady(");
}

/**
 * Offline scripts for the panel-generation path, selected by the start of the user message:
 *   /gen        guide, create_panel (valid), call one of the new functions, reply
 *   /genbad     as /gen, but the first HTML has a manifest/registration mismatch; the error is fixed and resubmitted
 *   /genbroken  as /gen, but the first HTML throws at load; the runtime error is reported back, then fixed and resubmitted
 */
function genScript(variant: GenVariant, request: ProviderRequest, calls: Array<{ name: string }>, results: ToolResult[], id: string): ProviderResponse {
  const call = (name: string, args: Record<string, unknown>): ProviderResponse => ({ text: "", stopReason: "tool_use", toolCalls: [{ id, name, args }] });
  const reply = (text: string): ProviderResponse => ({ text, toolCalls: [], stopReason: "end" });
  const { tools } = request;
  if (!tools.some((t) => t.name === CREATE_PANEL_TOOL)) return reply("Fake provider: the panel authoring tools are not available.");

  if (!calls.some((c) => c.name === GUIDE_TOOL)) return call(GUIDE_TOOL, {});

  const creates = calls.filter((c) => c.name === CREATE_PANEL_TOOL).length;
  const created = results.filter((r) => r.name === CREATE_PANEL_TOOL);
  const lastCreate = created[created.length - 1];
  if (creates === 0) return call(CREATE_PANEL_TOOL, { id: FAKE_GEN_ID, html: fakeGenHtml(variant, 1) });
  if (lastCreate?.isError) {
    if (creates === 1 && variant !== "good") return call(CREATE_PANEL_TOOL, { id: FAKE_GEN_ID, html: fakeGenHtml(variant, 2) });
    return reply(`Fake provider: create_panel failed: ${resultText(lastCreate)}`);
  }

  const demos = calls.filter((c) => c.name === FAKE_GEN_SET_TOOL).length;
  if (demos === 0) {
    if (!tools.some((t) => t.name === FAKE_GEN_SET_TOOL)) return reply("Fake provider: the new panel's functions did not appear as tools.");
    return call(FAKE_GEN_SET_TOOL, { value: 7 });
  }
  const last = results[results.length - 1];
  const retried = creates > 1 ? ` after ${creates} attempts` : "";
  return reply(last?.isError
    ? `Fake provider: built ${FAKE_GEN_ID}${retried}, but calling it failed: ${resultText(last)}`
    : `Fake provider: built panel ${FAKE_GEN_ID}${retried} and called setCount. Result: ${resultText(last)}`);
}

/**
 * Deterministic round trip with no network: open the Progress panel, add a task to it,
 * then answer with text that includes the tool result. Messages starting with /gen, /genbad
 * or /genbroken take the panel-generation path instead.
 */
export const defaultFakeScript: FakeScript = (request) => {
  const { messages, tools } = request;
  let lastUser = -1;
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "user") { lastUser = i; break; }
  const turn = messages.slice(lastUser + 1);
  const userText = lastUser >= 0 ? (messages[lastUser] as { text: string }).text : "";
  const calls = turn.flatMap((m) => (m.role === "assistant" ? m.toolCalls : []));
  const results = turn.flatMap((m) => (m.role === "tool" ? m.results : []));
  const id = `fake_call_${countToolCalls(messages) + 1}`;

  const gen = /^\/(gen|genbad|genbroken)(?![A-Za-z])/.exec(userText);
  if (gen) return genScript(gen[1] === "gen" ? "good" : gen[1] === "genbad" ? "bad" : "broken", request, calls, results, id);

  const hasAdd = tools.some((t) => t.name === FAKE_ADD_TASK_TOOL);
  const openedAlready = calls.some((c) => c.name === "open_panel");
  const addedAlready = calls.some((c) => c.name === FAKE_ADD_TASK_TOOL);

  if (!hasAdd && !openedAlready && tools.some((t) => t.name === "open_panel")) {
    return { text: "", stopReason: "tool_use", toolCalls: [{ id, name: "open_panel", args: { panelId: FAKE_PANEL_ID } }] };
  }
  if (hasAdd && !addedAlready) {
    const label = userText.replace(/\s+/g, " ").slice(0, 40) || "demo";
    return {
      text: "",
      stopReason: "tool_use",
      toolCalls: [{ id, name: FAKE_ADD_TASK_TOOL, args: { taskId: `fake-${countToolCalls(messages) + 1}`, name: `Fake: ${label}`, progress: 25, status: "running" } }],
    };
  }
  const last = results[results.length - 1];
  if (!last) return { text: "Fake provider: no tools were available to run.", toolCalls: [], stopReason: "end" };
  return {
    text: last.isError
      ? `Fake provider: a tool failed: ${resultText(last)}`
      : `Fake provider: opened ${FAKE_PANEL_ID} and added a task. Result: ${resultText(last)}`,
    toolCalls: [],
    stopReason: "end",
  };
};

export class FakeProvider implements Provider {
  readonly name = "fake";
  readonly model = "fake-1";
  /** Every request seen, for assertions in tests. */
  readonly requests: ProviderRequest[] = [];

  constructor(private script: FakeScript = defaultFakeScript) {}

  async complete(request: ProviderRequest): Promise<ProviderResponse> {
    this.requests.push({ ...request, messages: request.messages.slice() });
    return this.script(request);
  }
}
