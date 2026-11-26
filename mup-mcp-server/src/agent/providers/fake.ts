import type { Message, Provider, ProviderRequest, ProviderResponse, ToolResult } from "../types.js";

export const FAKE_PANEL_ID = "mup-progress";
export const FAKE_ADD_TASK_TOOL = `${FAKE_PANEL_ID}__addTask`;

export type FakeScript = (request: ProviderRequest) => ProviderResponse | Promise<ProviderResponse>;

function countToolCalls(messages: Message[]): number {
  return messages.reduce((n, m) => n + (m.role === "assistant" ? m.toolCalls.length : 0), 0);
}

function resultText(r: ToolResult): string {
  return r.content.map((p) => (p.type === "text" ? p.text : "[image]")).join(" ").trim();
}

/**
 * Deterministic round trip with no network: open the Progress panel, add a task to it,
 * then answer with text that includes the tool result.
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
