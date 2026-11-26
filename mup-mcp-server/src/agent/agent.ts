import type { MupManager } from "../manager.js";
import type { ToolExecution } from "./tools.js";
import type { Message, Provider, ToolCall, ToolDef, ToolResult, ToolResultPart } from "./types.js";
import { EchoGuard } from "./routing.js";

export const MAX_ITERATIONS = 25;
/** Rough budget for the replayed history (chars/4 estimate). Pruning only ever drops whole old turns. */
export const DEFAULT_MAX_CONTEXT_TOKENS = 100_000;
/** Panels whose interactions are handled by the host itself and never reported as "panel activity". */
const HOST_HANDLED_PANELS = new Set(["mup-chat", "mup-voice"]);

/** What the user did on a panel to start a turn (shown in chat as a compact line). */
export interface PanelTrigger {
  mupId: string;
  mupName: string;
  events: Array<{ action: string; summary: string }>;
}

export interface TurnInput {
  /** Text handed to the model as the user message. */
  text: string;
  source: "chat" | "voice" | "panel";
  /** Set for source "panel": the interactions that started this turn. */
  trigger?: PanelTrigger;
}

export interface TurnOutcome {
  /** Every non-empty assistant text delivered during the turn, in order. */
  texts: string[];
  iterations: number;
  hitCap: boolean;
  error?: string;
}

export interface TextInfo {
  input: TurnInput;
  /** True for the text that ends the turn (a reply with no tool calls, or a cap/error notice). */
  final: boolean;
}

/** One tool call, as shown to the UI ("what is the AI doing"). Sent twice: phase "start" and phase "end". */
export interface ToolActivity {
  phase: "start" | "end";
  callId: string;
  tool: string;
  mupId?: string;
  fn?: string;
  /** end only */
  ok?: boolean;
  /** end only: duration in milliseconds */
  ms?: number;
}

export interface AgentHooks {
  onTurnStart?(input: TurnInput): void | Promise<void>;
  onText?(text: string, info: TextInfo): void | Promise<void>;
  onTurnEnd?(input: TurnInput, outcome: TurnOutcome): void | Promise<void>;
  onToolActivity?(activity: ToolActivity): void;
  /** Streaming: reply text as the model writes it. The complete text still arrives through onText afterwards. */
  onTextDelta?(delta: string): void;
  /** Streaming: text was streamed for a model call but will not be delivered through onText (failed call, or nothing to say). */
  onTextDiscard?(): void;
  /** The model is writing the arguments of a tool call (throttled; chars is the size so far, 0 when the call starts). */
  onToolInput?(info: { name: string; chars: number }): void;
}

export interface AgentDeps {
  provider: Provider;
  tools: { buildTools(): ToolDef[]; execute(call: ToolCall): Promise<ToolExecution>; describe?(call: ToolCall): { mupId?: string; fn?: string } };
  manager: Pick<MupManager, "drainEvents" | "getNotificationLevel">;
  /** Actions a panel lists in notifications.immediate: they start their own turn, so they are not repeated as panel activity. */
  immediate?: { has(mupId: string, action: string): boolean };
  systemPrompt: () => string;
  maxIterations?: number;
  maxContextTokens?: number;
  /** How long after a model call on a panel its reports still count as echoes of that call (default: ECHO_GRACE_MS). */
  echoGraceMs?: number;
  log?: (message: string) => void;
}

interface PanelNote { mupName: string; action: string; summary: string }

export function estimateTokens(messages: Message[]): number {
  let chars = 0;
  let images = 0;
  const parts = (ps: ToolResultPart[]) => { for (const p of ps) { if (p.type === "text") chars += p.text.length; else images++; } };
  for (const m of messages) {
    if (m.role === "user") chars += m.text.length;
    else if (m.role === "assistant") { chars += m.text.length; for (const c of m.toolCalls) chars += c.name.length + JSON.stringify(c.args).length; }
    else { for (const r of m.results) parts(r.content); chars += m.note?.length ?? 0; }
  }
  return Math.ceil(chars / 4) + images * 1500;
}

/**
 * Drop whole turns (a turn starts at a user message) from the front until the estimate fits.
 * Because every tool call is answered inside its own turn, a call is never separated from its result.
 * The newest turn is always kept.
 */
export function pruneHistory(history: Message[], maxTokens: number): Message[] {
  let start = 0;
  const starts: number[] = [];
  history.forEach((m, i) => { if (m.role === "user") starts.push(i); });
  let k = 0;
  while (k < starts.length - 1 && estimateTokens(history.slice(start)) > maxTokens) { k++; start = starts[k]; }
  return start === 0 ? history : history.slice(start);
}

export function formatPanelNote(notes: PanelNote[], maxLines = 12): string {
  if (notes.length === 0) return "";
  const groups = new Map<string, { mupName: string; action: string; count: number; last: string }>();
  for (const n of notes) {
    const key = `${n.mupName}|${n.action}`;
    const g = groups.get(key);
    if (g) { g.count++; g.last = n.summary; } else groups.set(key, { mupName: n.mupName, action: n.action, count: 1, last: n.summary });
  }
  const clip = (s: string) => (s.length > 160 ? s.slice(0, 157) + "..." : s);
  const lines = Array.from(groups.values()).map((g) =>
    g.count === 1 ? `[${g.mupName}] ${g.action}: ${clip(g.last)}` : `[${g.mupName}] ${g.action} (${g.count}x, latest: ${clip(g.last)})`);
  const shown = lines.slice(0, maxLines);
  if (lines.length > shown.length) shown.push(`... and ${lines.length - shown.length} more`);
  return "[Panel activity since your last step]\n" + shown.join("\n");
}

/** How often onToolInput fires while the model writes tool arguments (the call start always passes). */
export const TOOL_INPUT_THROTTLE_MS = 250;

const errText = (e: unknown): string => {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.length > 400 ? msg.slice(0, 397) + "..." : msg;
};

export class Agent {
  readonly history: Message[] = [];
  hooks: AgentHooks = {};
  /** When the model called which panel: what a panel reports during or just after such a call is not something the user did. */
  readonly echo: EchoGuard;

  private queue: Array<{ input: TurnInput; resolve: (o: TurnOutcome) => void }> = [];
  private running = false;
  private notes: PanelNote[] = [];
  private readonly maxIterations: number;
  private readonly maxContextTokens: number;

  constructor(private deps: AgentDeps) {
    this.maxIterations = deps.maxIterations ?? MAX_ITERATIONS;
    this.maxContextTokens = deps.maxContextTokens ?? DEFAULT_MAX_CONTEXT_TOKENS;
    this.echo = new EchoGuard(deps.echoGraceMs);
  }

  get busy(): boolean { return this.running; }
  get queued(): number { return this.queue.length; }

  /** Queue a turn. Turns run one at a time, in arrival order; resolves when this turn has finished. */
  submit(input: TurnInput): Promise<TurnOutcome> {
    return new Promise((resolve) => {
      this.queue.push({ input, resolve });
      void this.pump();
    });
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let job = this.queue.shift(); job; job = this.queue.shift()) {
        job.resolve(await this.runTurn(job.input));
      }
    } finally {
      this.running = false;
    }
  }

  private log(message: string): void { this.deps.log?.(message); }

  private activity(a: ToolActivity): void {
    try { this.hooks.onToolActivity?.(a); }
    catch (err) { this.log(`onToolActivity hook failed: ${errText(err)}`); }
  }

  /** Hooks must never break a turn. */
  private safely(fn: () => void): void {
    try { fn(); } catch (err) { this.log(`hook failed: ${errText(err)}`); }
  }

  private async emit(text: string, input: TurnInput, final: boolean, outcome: TurnOutcome): Promise<void> {
    if (!text.trim()) return;
    outcome.texts.push(text);
    try { await this.hooks.onText?.(text, { input, final }); }
    catch (err) { this.log(`onText hook failed: ${errText(err)}`); }
  }

  // ---- Panel activity ----

  /**
   * Move queued panel interactions into the note buffer. Only `notify`-level panels are reported
   * (immediate ones start their own turn, silent ones are ignored, chat/voice are handled by the host),
   * actions a panel lists in notifications.immediate are left out (they start their own turn),
   * and interactions that a model call itself caused are suppressed: those of the call on `excludeMupId`
   * (timestamp >= echoSince), and any that arrive within the echo grace period after a call returned.
   */
  collectEvents(excludeMupId?: string, echoSince = 0): void {
    for (const e of this.deps.manager.drainEvents()) {
      if (HOST_HANDLED_PANELS.has(e.mupId)) continue;
      if (excludeMupId && e.mupId === excludeMupId && e.timestamp >= echoSince) continue;
      if (this.echo.isEcho(e.mupId, e.timestamp)) continue;
      if (this.deps.manager.getNotificationLevel(e.mupId) !== "notify") continue;
      if (this.deps.immediate?.has(e.mupId, e.action)) continue;
      this.notes.push({ mupName: e.mupName, action: e.action, summary: e.summary });
    }
  }

  private takeNote(): string {
    const note = formatPanelNote(this.notes);
    this.notes = [];
    return note;
  }

  // ---- One turn ----

  private async runTurn(input: TurnInput): Promise<TurnOutcome> {
    const outcome: TurnOutcome = { texts: [], iterations: 0, hitCap: false };
    try { await this.hooks.onTurnStart?.(input); } catch (err) { this.log(`onTurnStart hook failed: ${errText(err)}`); }
    try {
      await this.loop(input, outcome);
    } catch (err) {
      // Defensive: nothing in the loop is expected to throw (provider and tool errors are handled inside).
      outcome.error = errText(err);
      this.log(`Turn failed unexpectedly: ${outcome.error}`);
      await this.emit(`發生未預期的錯誤：${outcome.error}`, input, true, outcome);
    }
    try { await this.hooks.onTurnEnd?.(input, outcome); } catch (err) { this.log(`onTurnEnd hook failed: ${errText(err)}`); }
    return outcome;
  }

  private async loop(input: TurnInput, outcome: TurnOutcome): Promise<void> {
    const { provider, tools } = this.deps;

    const kept = pruneHistory(this.history, this.maxContextTokens);
    if (kept.length !== this.history.length) {
      this.log(`Context pruned: ${this.history.length} -> ${kept.length} messages`);
      this.history.splice(0, this.history.length - kept.length);
    }

    this.collectEvents();
    const note = this.takeNote();
    this.history.push({ role: "user", text: note ? `${input.text}\n\n${note}` : input.text });

    for (let i = 1; i <= this.maxIterations; i++) {
      outcome.iterations = i;
      let response;
      let streamed = false;
      let lastInputAt = 0;
      try {
        response = await provider.complete({
          system: this.deps.systemPrompt(),
          tools: tools.buildTools(),
          messages: this.history.slice(),
          onTextDelta: (delta) => { streamed = true; this.safely(() => this.hooks.onTextDelta?.(delta)); },
          onToolInput: (info) => {
            const now = Date.now();
            if (info.chars > 0 && now - lastInputAt < TOOL_INPUT_THROTTLE_MS) return;
            lastInputAt = now;
            this.safely(() => this.hooks.onToolInput?.(info));
          },
        });
      } catch (err) {
        if (streamed) this.safely(() => this.hooks.onTextDiscard?.());
        outcome.error = errText(err);
        this.log(`Provider error: ${outcome.error}`);
        await this.emit(`模型請求失敗：${outcome.error}`, input, true, outcome);
        return;
      }
      // Streamed text that is not going to be delivered (nothing to say alongside the tool calls) must not stay on screen.
      if (streamed && !response.text.trim() && (response.toolCalls.length > 0 || (input.source === "voice" && response.stopReason !== "refusal"))) {
        this.safely(() => this.hooks.onTextDiscard?.());
      }

      if (response.stopReason === "refusal") {
        // Discard the declined response (its tool calls were never run).
        await this.emit(response.text || "模型拒絕繼續處理這個要求。", input, true, outcome);
        return;
      }

      const calls = response.toolCalls;
      if (response.text || calls.length > 0) {
        this.history.push({ role: "assistant", text: response.text, toolCalls: calls, raw: response.raw });
      }

      if (calls.length === 0) {
        const cut = response.stopReason === "max_tokens" ? "\n\n（回覆因長度上限被截斷。）" : "";
        // A voice utterance the model chose not to answer yields no reply at all.
        if (response.text || input.source !== "voice") {
          await this.emit(response.text ? response.text + cut : "（模型沒有回覆內容。）", input, true, outcome);
        }
        return;
      }

      if (response.text) await this.emit(response.text, input, false, outcome);

      const results: ToolResult[] = [];
      for (const call of calls) results.push(await this.runTool(call, response.stopReason === "max_tokens"));

      this.collectEvents();
      const note2 = this.takeNote();
      this.history.push(note2 ? { role: "tool", results, note: note2 } : { role: "tool", results });
    }

    outcome.hitCap = true;
    await this.emit(
      `已達單次回合的步數上限（${this.maxIterations} 步），先停在這裡；需要的話請告訴我繼續。`,
      input, true, outcome);
  }

  private async runTool(call: ToolCall, truncated: boolean): Promise<ToolResult> {
    const base = { callId: call.id, name: call.name };
    if (truncated) {
      return { ...base, isError: true, content: [{ type: "text", text: "Not run: your reply was cut off by the output limit before this call was complete. Retry with shorter arguments." }] };
    }
    const startedAt = Date.now();
    let target: { mupId?: string; fn?: string } = {};
    try { target = this.deps.tools.describe?.(call) ?? {}; } catch { /* activity details are optional */ }
    this.activity({ phase: "start", callId: call.id, tool: call.name, ...target });
    let exec: ToolExecution;
    try {
      exec = await this.deps.tools.execute(call);
    } catch (err) {
      exec = { isError: true, content: [{ type: "text", text: `Tool "${call.name}" failed: ${errText(err)}` }] };
    }
    const endedAt = Date.now();
    this.activity({ phase: "end", callId: call.id, tool: call.name, ...target, mupId: exec.mupId ?? target.mupId, ok: !exec.isError, ms: endedAt - startedAt });
    // The panel we just called echoes our own action back as an interaction (up to a moment after the call returned); do not tell the model about that.
    const calledPanel = exec.mupId ?? target.mupId;
    if (calledPanel) this.echo.record(calledPanel, startedAt, endedAt);
    this.collectEvents(exec.mupId, startedAt);
    return { ...base, isError: exec.isError, content: exec.content.length > 0 ? exec.content : [{ type: "text", text: "(no output)" }] };
  }
}
