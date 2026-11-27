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

/** Reply of the /md script: mixed Chinese and English markdown for checking how the chat renders it. */
export const FAKE_MARKDOWN_REPLY = [
  "## 本週計畫 Weekly plan",
  "",
  "這是一段**中英文混合**的說明：Here is **bold**, *italic*, `inline code` and a [link](https://example.com)。",
  "",
  "**重要：**請先完成 API 設計，再開始 UI。",
  "",
  "1. 第一步：Open the *Progress* panel",
  "2. 第二步：新增三個任務",
  "   - 設計 Design",
  "   - 開發 Build",
  "",
  "| 任務 Task | 狀態 Status |",
  "|---|---|",
  "| 設計 Design | 完成 |",
  "| 開發 Build | 進行中 |",
  "",
  "```ts",
  "const sum = (a: number, b: number) => a + b;",
  "```",
  "",
  "> 引用：Keep it simple，先讓它動起來。",
].join("\n");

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

const TOUR_STOPS = ["Orion", "Ursa Major", "Cassiopeia", "Scorpius", "Leo", "Cygnus"];
export const FAKE_STAR_MAP = "mup-star-map";

function tourScript(stops: number, request: ProviderRequest, calls: Array<{ name: string }>, id: string): ProviderResponse {
  const call = (name: string, args: Record<string, unknown>, text = ""): ProviderResponse => ({ text, stopReason: "tool_use", toolCalls: [{ id, name, args }] });
  const { messages, tools } = request;
  const show = `${FAKE_STAR_MAP}__showConstellation`;
  if (!tools.some((t) => t.name === show)) {
    return calls.some((c) => c.name === "open_panel") ? { text: "Fake provider: the star map did not open.", toolCalls: [], stopReason: "end" } : call("open_panel", { panelId: FAKE_STAR_MAP });
  }
  const last = messages[messages.length - 1];
  const reacted = last?.role === "tool" && !!last.note && /Real-time panel interaction/.test(last.note);
  const lead = reacted ? "Fake provider: you tapped a star; carrying on. " : "";
  const shown = calls.filter((c) => c.name === show).length;
  const waits = calls.filter((c) => c.name === "wait").length;
  if (shown > waits) return call("wait", { seconds: 2 }, lead.trim());
  if (shown < stops) return call(show, { name: TOUR_STOPS[shown % TOUR_STOPS.length] }, `${lead}Fake provider: stop ${shown + 1}, ${TOUR_STOPS[shown % TOUR_STOPS.length]}.`);
  return { text: `${lead}Fake provider: the tour of ${stops} constellations is done.`, toolCalls: [], stopReason: "end" };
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

  if (/^\/md(?![A-Za-z])/.test(userText)) return { text: FAKE_MARKDOWN_REPLY, toolCalls: [], stopReason: "end" };

  // /call <tool name> [JSON arguments]: call one tool (for driving a panel in an end-to-end check), then report its result.
  const callCmd = /^\/call\s+(\S+)(?:\s+(\{[\s\S]*\}))?\s*$/.exec(userText);
  if (callCmd) {
    if (calls.length === 0) {
      let args: Record<string, unknown> = {};
      try { if (callCmd[2]) args = JSON.parse(callCmd[2]) as Record<string, unknown>; } catch { /* the call itself reports bad arguments */ }
      return { text: "", stopReason: "tool_use", toolCalls: [{ id, name: callCmd[1], args }] };
    }
    const done = results[results.length - 1];
    return { text: `Fake provider: called ${callCmd[1]}. Result: ${done ? resultText(done) : "(none)"}`, toolCalls: [], stopReason: "end" };
  }

  // A turn that a panel interaction started ([Real-time panel interaction] ...): answer in text only.
  if (/^\[Real-time panel interaction\]/.test(userText)) {
    const first = /^- ([^:\n]+): ([^\n]*)$/m.exec(userText);
    return { text: `Fake provider: reacted to ${first ? `${first[1]} (${first[2].slice(0, 60)})` : "the panel interaction"}.`, toolCalls: [], stopReason: "end" };
  }

  // /tour [n]: a multi-step run for checking the loop without a model: open the star map, then n times (show a constellation, say a
  // sentence, wait 2 s); an interaction that arrives mid-run (it is in the last tool message's note) is answered with one more sentence.
  const tour = /^\/tour(?:\s+(\d+))?/.exec(userText);
  if (tour) return tourScript(Number(tour[1] ?? 4), request, calls, id);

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

export interface FakeStreamOptions {
  /** Pause between streamed text chunks (ms). Default: env MUP_FAKE_STREAM_DELAY_MS, else 0. */
  streamDelayMs?: number;
  /** Total time spent "writing" the arguments of a create_panel call (ms), reported in steps. Default: env MUP_FAKE_COMPOSE_MS, else 0. */
  composeMs?: number;
  /** Characters per streamed text chunk. */
  chunkChars?: number;
}

const envNumber = (name: string): number => { const n = Number(process.env[name]); return Number.isFinite(n) && n > 0 ? n : 0; };

export class FakeProvider implements Provider {
  readonly name = "fake";
  readonly model = "fake-1";
  /** Every request seen, for assertions in tests. */
  readonly requests: ProviderRequest[] = [];
  private streamDelayMs: number;
  private composeMs: number;
  private chunkChars: number;

  constructor(private script: FakeScript = defaultFakeScript, options: FakeStreamOptions = {}) {
    this.streamDelayMs = options.streamDelayMs ?? envNumber("MUP_FAKE_STREAM_DELAY_MS");
    this.composeMs = options.composeMs ?? envNumber("MUP_FAKE_COMPOSE_MS");
    this.chunkChars = Math.max(1, options.chunkChars ?? 6);
  }

  async complete(request: ProviderRequest): Promise<ProviderResponse> {
    this.requests.push({ ...request, messages: request.messages.slice() });
    const work = (async () => {
      const response = await this.script(request);
      await this.simulateStreaming(request, response);
      return response;
    })();
    const { signal } = request;
    if (!signal) return work;
    // Like a real adapter, give up as soon as the request is aborted.
    return new Promise<ProviderResponse>((resolve, reject) => {
      const onAbort = () => reject(new Error("Request was aborted."));
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
      work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
    });
  }

  /** Like a real adapter: report the tool arguments as they are "written", then the reply text in small chunks. */
  private async simulateStreaming(request: ProviderRequest, response: ProviderResponse): Promise<void> {
    const pause = (ms: number) => (ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve());
    if (request.onToolInput) {
      for (const call of response.toolCalls) {
        const size = JSON.stringify(call.args).length;
        const steps = this.composeMs > 0 && call.name === CREATE_PANEL_TOOL ? 24 : 3;
        request.onToolInput({ name: call.name, chars: 0 });
        for (let i = 1; i <= steps; i++) {
          await pause(call.name === CREATE_PANEL_TOOL ? this.composeMs / steps : 0);
          request.onToolInput({ name: call.name, chars: Math.round((size * i) / steps) });
        }
      }
    }
    if (request.onTextDelta && response.text) {
      const chars = Array.from(response.text);
      for (let i = 0; i < chars.length; i += this.chunkChars) {
        request.onTextDelta(chars.slice(i, i + this.chunkChars).join(""));
        await pause(this.streamDelayMs);
      }
    }
  }
}
