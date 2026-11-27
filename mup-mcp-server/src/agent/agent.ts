import type { MupManager } from "../manager.js";
import type { ToolExecution } from "./tools.js";
import type { Message, Provider, ToolCall, ToolDef, ToolResult, ToolResultPart } from "./types.js";
import { EchoGuard } from "./routing.js";
import { WAIT_TOOL } from "./names.js";
import { formatWorkspaceChange, type MupRef, type WorkspaceView } from "./prompt.js";

// ---- Limits of one run ----
// A run (one message from the person, with everything the agent then does by itself) ends when the agent has nothing more to do.
// These are the safety nets, not the pacing: generous enough for a long tour, real enough to stop a model that is going round in circles.

/** Steps (model calls) in one run. */
export const MAX_ITERATIONS = 100;
/** Wall-clock time of one run, including the pauses it chose. */
export const MAX_RUN_MS = 20 * 60_000;
/** Tokens read and written by all the model calls of one run (a cost bound; only counted when the provider reports usage). */
export const MAX_RUN_TOKENS = 5_000_000;
/** The longest single pause the agent can ask for. */
export const WAIT_MAX_SECONDS = 60;
/** Conversations whose context is kept in memory at once (the oldest are forgotten first). */
export const MAX_CONVERSATIONS = 30;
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

export type RunLimit = "steps" | "time" | "tokens";

export interface TurnOutcome {
  /** Every non-empty assistant text delivered during the turn, in order. */
  texts: string[];
  iterations: number;
  /** A safety limit ended the run (see `limit`). */
  hitCap: boolean;
  limit?: RunLimit;
  /** The run was cut off from outside: the person pressed stop, sent another message, or moved to another conversation. */
  stopped?: boolean;
  /** Tokens used by the run's model calls (0 when the provider does not report usage). */
  tokens?: number;
  /** Notices shown in the chat besides the model's texts (stop, limits). */
  notices?: string[];
  /** This input was handed to a run that was already going (a panel interaction); it did not start a run of its own. */
  injected?: boolean;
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
  /** The wait tool: how long the pause was asked to be. */
  seconds?: number;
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
  /** Something the person did on a MUP was handed to the run that is going on (it reaches the model at its next step). */
  onInjected?(input: TurnInput): void;
  /** A quiet line for the chat that is not the model speaking: the person stopped the run, or a safety limit ended it. */
  onNotice?(text: string): void | Promise<void>;
}

export interface AgentDeps {
  provider: Provider;
  tools: { buildTools(): ToolDef[]; execute(call: ToolCall): Promise<ToolExecution>; describe?(call: ToolCall): { mupId?: string; fn?: string } };
  manager: Pick<MupManager, "drainEvents" | "getNotificationLevel">;
  /** Which MUPs are open and which are closed right now (read at every step to notice what the person opened or closed by hand). */
  workspace?: () => WorkspaceView;
  /**
   * State that belongs to one conversation but lives outside the agent (what the authoring tools have shown, per-MUP call history).
   * save() is called when the conversation is left, restore() when one is entered (undefined: a conversation seen for the first time).
   */
  session?: { save(): unknown; restore(state: unknown): void };
  /** Actions a panel lists in notifications.immediate: they start their own turn, so they are not repeated as panel activity. */
  immediate?: { has(mupId: string, action: string): boolean };
  systemPrompt: () => string;
  maxIterations?: number;
  /** Wall-clock limit of one run (ms). */
  maxRunMs?: number;
  /** Token limit of one run. */
  maxRunTokens?: number;
  /** Milliseconds per second of the wait tool (tests shrink it). */
  waitMsPerSecond?: number;
  /** Clock (tests). */
  now?: () => number;
  maxContextTokens?: number;
  /** How long after a model call on a panel its reports still count as echoes of that call (default: ECHO_GRACE_MS). */
  echoGraceMs?: number;
  /** False: the person's panel actions are not noted for the model (MUP_AGENT_USER_ACTIONS=off). Default true. */
  userActions?: boolean;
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

/** What the wait tool is offered as. */
export function waitToolDef(): ToolDef {
  return {
    name: WAIT_TOOL,
    description: `Pause for a number of seconds (1 to ${WAIT_MAX_SECONDS}) so the user can look at what is on screen, for example between the stops of a tour. It ends early if the user sends a message, acts on a panel that asks for an immediate response, or presses stop. Use it only to let the user watch; tool calls already return when they are done, so do not use it to wait for them.`,
    inputSchema: {
      type: "object",
      properties: { seconds: { type: "number", description: `How long to pause, 1 to ${WAIT_MAX_SECONDS}. A few seconds (3 to 8) is right for looking at one thing.` } },
      required: ["seconds"],
    },
  };
}

const CHAT_LOG_LEAD = "[The earlier part of this conversation, restored from the chat log. Tool calls and what happened on the panels are not part of it.]\n";

/** A conversation's messages rebuilt from the texts in the chat log (roles alternate, it starts with the user). */
export function historyFromChatLog(log: Array<{ role: "user" | "assistant"; text: string }>): Message[] {
  const merged: Array<{ role: "user" | "assistant"; text: string }> = [];
  for (const m of log) {
    const text = m.text.trim();
    if (!text) continue;
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) last.text += `\n\n${text}`;
    else merged.push({ role: m.role, text });
  }
  while (merged.length > 0 && merged[0].role !== "user") merged.shift();
  return merged.map((m, i): Message => (m.role === "user"
    ? { role: "user", text: i === 0 ? CHAT_LOG_LEAD + m.text : m.text }
    : { role: "assistant", text: m.text, toolCalls: [] }));
}

/** Everything the agent knows about one conversation. Switching conversations swaps this whole object. */
interface Conversation {
  id: string;
  history: Message[];
  /** What the person did on MUPs that has not been told to the model yet. */
  notes: PanelNote[];
  /** The ids of the MUPs that were open when the model was last told (null: not looked at yet in this conversation). */
  told: Set<string> | null;
  /** Said to the model with the next message: how the last run ended when it did not end by itself. */
  pendingNote: string | null;
  /** Whatever the host keeps for this conversation outside the agent (see AgentDeps.session). */
  external?: unknown;
}

type StopKind = "stop" | "replaced" | "switch";

/** One run in progress. */
interface Run {
  ctx: Conversation;
  input: TurnInput;
  abort: AbortController;
  stopKind?: StopKind;
  /** Panel interactions that arrived while the run was going; they are given to the model at its next step. */
  injected: Array<{ input: TurnInput; resolve: (o: TurnOutcome) => void }>;
  /** Pauses that end early when something happens. */
  wakers: Set<() => void>;
}

interface Job { input: TurnInput; ctx: Conversation; resolve: (o: TurnOutcome) => void }

const MID_RUN_TRAILER = "You are in the middle of a task. Answer this briefly, then continue the task or change it to fit; do not start over.";

export class Agent {
  hooks: AgentHooks = {};
  /** When the model called which panel: what a panel reports during or just after such a call is not something the user did. */
  readonly echo: EchoGuard;

  private contexts = new Map<string, Conversation>();
  private ctx: Conversation;
  private queue: Job[] = [];
  private running = false;
  private current: Run | null = null;
  private readonly maxIterations: number;
  private readonly maxRunMs: number;
  private readonly maxRunTokens: number;
  private readonly maxContextTokens: number;
  private readonly waitMs: number;
  private readonly now: () => number;

  constructor(private deps: AgentDeps) {
    this.maxIterations = deps.maxIterations ?? MAX_ITERATIONS;
    this.maxRunMs = deps.maxRunMs ?? MAX_RUN_MS;
    this.maxRunTokens = deps.maxRunTokens ?? MAX_RUN_TOKENS;
    this.maxContextTokens = deps.maxContextTokens ?? DEFAULT_MAX_CONTEXT_TOKENS;
    this.waitMs = deps.waitMsPerSecond ?? 1000;
    this.now = deps.now ?? Date.now;
    this.echo = new EchoGuard(deps.echoGraceMs);
    this.ctx = this.newConversation("default");
    this.contexts.set("default", this.ctx);
  }

  /** The message history of the conversation that is current. */
  get history(): Message[] { return this.ctx.history; }
  get conversationId(): string { return this.ctx.id; }
  get busy(): boolean { return this.running; }
  get queued(): number { return this.queue.length; }
  /** A run is going on right now (its steps, pauses and tool calls). */
  get active(): boolean { return this.current !== null; }

  private newConversation(id: string): Conversation {
    return { id, history: [], notes: [], told: null, pendingNote: null };
  }

  /**
   * Queue a turn. Turns run one at a time, in arrival order; resolves when this turn has finished.
   * A message from the person (chat or voice) that arrives while a run is going stops that run, and is the next to start.
   * A panel interaction that arrives during a run is not a turn of its own: the run takes it at its next step.
   */
  submit(input: TurnInput): Promise<TurnOutcome> {
    return new Promise((resolve) => {
      const run = this.current;
      if (run && !run.stopKind && input.source === "panel") {
        run.injected.push({ input, resolve });
        this.wake(run);
        try { this.hooks.onInjected?.(input); } catch (err) { this.log(`onInjected hook failed: ${errText(err)}`); }
        return;
      }
      this.queue.push({ input, ctx: this.ctx, resolve });
      if (run && input.source !== "panel") this.abortRun(run, "replaced");
      void this.pump();
    });
  }

  /** The person pressed stop: end the run that is going and forget what was waiting behind it. True when there was a run. */
  stop(): boolean {
    const run = this.current;
    this.dropQueued();
    if (!run || run.stopKind) return false;
    this.abortRun(run, "stop");
    return true;
  }

  /**
   * Move to another conversation (a new one, or one from the history). The run of the old one ends, what was queued for it is dropped,
   * and everything the agent holds for a conversation (messages, notes, what it was told about open MUPs, the host's own per-conversation
   * state) is swapped. A conversation that was left comes back exactly as it was; one never seen starts empty, or from `seed`
   * (the texts of the chat log) when the host has lost its context for it. Returns false when `id` is already the current one.
   */
  switchConversation(id: string, seed?: Array<{ role: "user" | "assistant"; text: string }>): boolean {
    if (id === this.ctx.id) return false;
    const run = this.current;
    this.dropQueued();
    if (run) this.abortRun(run, "switch");
    const leaving = this.ctx;
    leaving.external = this.deps.session?.save();
    leaving.notes = []; // the person's actions belonged to the conversation they were made in; they are not carried back later
    // Whatever the person did on MUPs and nobody collected yet belongs to the conversation that is left.
    this.deps.manager.drainEvents();
    // (the echo windows stay: a MUP that the old run called a moment ago may still report that call, and it is not the person)
    let next = this.contexts.get(id);
    if (!next) {
      next = this.newConversation(id);
      if (seed && seed.length > 0) next.history.push(...historyFromChatLog(seed));
    }
    // the most recently used conversation goes last; the oldest are forgotten
    this.contexts.delete(id);
    this.contexts.set(id, next);
    for (const old of [...this.contexts.keys()]) {
      if (this.contexts.size <= MAX_CONVERSATIONS) break;
      if (old !== id && old !== leaving.id) this.contexts.delete(old);
    }
    this.ctx = next;
    this.deps.session?.restore(next.external);
    return true;
  }

  private dropQueued(): void {
    const dropped = this.queue.splice(0);
    for (const j of dropped) j.resolve({ texts: [], iterations: 0, hitCap: false, stopped: true });
  }

  private abortRun(run: Run, kind: StopKind): void {
    if (!run.stopKind) run.stopKind = kind;
    run.abort.abort();
    this.wake(run);
  }

  private wake(run: Run): void {
    for (const w of [...run.wakers]) w();
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let job = this.queue.shift(); job; job = this.queue.shift()) {
        job.resolve(await this.runTurn(job));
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

  private async notice(text: string, outcome: TurnOutcome): Promise<void> {
    (outcome.notices ??= []).push(text);
    try { await this.hooks.onNotice?.(text); }
    catch (err) { this.log(`onNotice hook failed: ${errText(err)}`); }
  }

  // ---- Panel activity ----

  /**
   * Move queued panel interactions into the note buffer. Only `notify`-level panels are reported
   * (immediate ones are handed to the run (or start one) by the host, silent ones are ignored, chat/voice are handled by the host),
   * actions a panel lists in notifications.immediate are left out (they take that other way),
   * and interactions that a model call itself caused are suppressed: those of the call on `excludeMupId`
   * (timestamp >= echoSince), and any that arrive within the echo grace period after a call returned.
   */
  collectEvents(excludeMupId?: string, echoSince = 0, ctx: Conversation = this.ctx): void {
    for (const e of this.deps.manager.drainEvents()) {
      if (HOST_HANDLED_PANELS.has(e.mupId)) continue;
      if (this.deps.userActions === false) continue;
      if (excludeMupId && e.mupId === excludeMupId && e.timestamp >= echoSince) continue;
      if (this.echo.isEcho(e.mupId, e.timestamp)) continue;
      if (this.deps.manager.getNotificationLevel(e.mupId) !== "notify") continue;
      if (this.deps.immediate?.has(e.mupId, e.action)) continue;
      ctx.notes.push({ mupName: e.mupName, action: e.action, summary: e.summary });
    }
  }

  private takeNote(ctx: Conversation): string {
    const note = formatPanelNote(ctx.notes);
    ctx.notes = [];
    return note;
  }

  // ---- What is open ----

  /** What the person opened or closed by hand since the model was last told (empty when nothing). The first look only records the state. */
  private workspaceNote(ctx: Conversation): string {
    const view = this.deps.workspace?.();
    if (!view) return "";
    const open = new Set(view.open.map((m) => m.id));
    const told = ctx.told;
    ctx.told = open;
    if (!told) return "";
    const opened = view.open.filter((m) => !told.has(m.id));
    const known = new Map<string, MupRef>([...view.open, ...view.closed].map((m) => [m.id, m]));
    const closed = [...told].filter((id) => !open.has(id)).map((id) => known.get(id) ?? { id, name: id });
    return formatWorkspaceChange(opened, closed, view);
  }

  // ---- One turn ----

  private async runTurn(job: Job): Promise<TurnOutcome> {
    const { input, ctx } = job;
    const outcome: TurnOutcome = { texts: [], iterations: 0, hitCap: false };
    const run: Run = { ctx, input, abort: new AbortController(), injected: [], wakers: new Set() };
    this.current = run;
    try { await this.hooks.onTurnStart?.(input); } catch (err) { this.log(`onTurnStart hook failed: ${errText(err)}`); }
    try {
      await this.loop(run, outcome);
    } catch (err) {
      // Defensive: nothing in the loop is expected to throw (provider and tool errors are handled inside).
      outcome.error = errText(err);
      this.log(`Turn failed unexpectedly: ${outcome.error}`);
      await this.emit(`發生未預期的錯誤：${outcome.error}`, input, true, outcome);
    }
    this.current = null;
    if (run.stopKind) outcome.stopped = true;
    // Interactions the run did not get to (they arrived too late) are not lost: they become turns of their own, first in line.
    const late = run.injected.splice(0);
    if (late.length > 0 && !run.stopKind && ctx === this.ctx) this.queue.unshift(...late.map((l) => ({ input: l.input, ctx, resolve: l.resolve })));
    else for (const l of late) l.resolve({ texts: [], iterations: 0, hitCap: false, stopped: true });
    try { await this.hooks.onTurnEnd?.(input, outcome); } catch (err) { this.log(`onTurnEnd hook failed: ${errText(err)}`); }
    return outcome;
  }

  /** What the run has been handed since its last step, as one text for the model; resolves those inputs. Empty when none. */
  private takeInjected(run: Run): string {
    const taken = run.injected.splice(0);
    if (taken.length === 0) return "";
    for (const t of taken) t.resolve({ texts: [], iterations: 0, hitCap: false, injected: true });
    return [...taken.map((t) => t.input.text), MID_RUN_TRAILER].join("\n\n");
  }

  private joinNotes(...parts: string[]): string {
    return parts.filter((p) => p).join("\n\n");
  }

  /** The run ends because it was cut off. The history stays valid; the next message says what happened. */
  private async finishStopped(run: Run, outcome: TurnOutcome): Promise<void> {
    run.ctx.pendingNote = "[The person stopped your previous run before it was finished, so what you were doing may be incomplete. Do not carry on with it unless they ask.]";
    // "stop" is the person's own button: say so. A new message or another conversation needs no notice (that is what they asked for).
    if (run.stopKind === "stop") await this.notice("已停止。", outcome);
  }

  private async limitReached(run: Run, outcome: TurnOutcome, limit: RunLimit): Promise<void> {
    outcome.hitCap = true;
    outcome.limit = limit;
    const what = limit === "steps" ? `步數上限（${this.maxIterations} 步）` : limit === "time" ? `時間上限（${Math.round(this.maxRunMs / 60_000)} 分鐘）` : "用量上限";
    run.ctx.pendingNote = `[Your previous run was ended by the host because it reached the ${limit} limit, so the task may be unfinished.]`;
    await this.notice(`已達單次工作的${what}，先停在這裡；需要的話請告訴我繼續。`, outcome);
  }

  private async loop(run: Run, outcome: TurnOutcome): Promise<void> {
    const { provider, tools } = this.deps;
    const { ctx, input } = run;
    const startedAt = this.now();
    outcome.tokens = 0;

    const kept = pruneHistory(ctx.history, this.maxContextTokens);
    if (kept.length !== ctx.history.length) {
      this.log(`Context pruned: ${ctx.history.length} -> ${kept.length} messages`);
      ctx.history.splice(0, ctx.history.length - kept.length);
    }

    this.collectEvents(undefined, 0, ctx);
    const note = this.joinNotes(this.takeNote(ctx), this.workspaceNote(ctx));
    const lead = ctx.pendingNote ? `${ctx.pendingNote}\n\n` : "";
    ctx.pendingNote = null;
    ctx.history.push({ role: "user", text: `${lead}${input.text}${note ? `\n\n${note}` : ""}` });

    for (let i = 1; ; i++) {
      if (run.stopKind) return this.finishStopped(run, outcome);
      if (i > this.maxIterations) return this.limitReached(run, outcome, "steps");
      if (this.now() - startedAt > this.maxRunMs) return this.limitReached(run, outcome, "time");
      if ((outcome.tokens ?? 0) > this.maxRunTokens) return this.limitReached(run, outcome, "tokens");
      outcome.iterations = i;
      let response;
      let streamed = false;
      let lastInputAt = 0;
      try {
        response = await provider.complete({
          system: this.deps.systemPrompt(),
          tools: [...tools.buildTools(), waitToolDef()],
          messages: ctx.history.slice(),
          signal: run.abort.signal,
          onTextDelta: (delta) => { if (run.stopKind) return; streamed = true; this.safely(() => this.hooks.onTextDelta?.(delta)); },
          onToolInput: (info) => {
            if (run.stopKind) return;
            const t = Date.now();
            if (info.chars > 0 && t - lastInputAt < TOOL_INPUT_THROTTLE_MS) return;
            lastInputAt = t;
            this.safely(() => this.hooks.onToolInput?.(info));
          },
        });
      } catch (err) {
        if (streamed) this.safely(() => this.hooks.onTextDiscard?.());
        if (run.stopKind) return this.finishStopped(run, outcome);
        outcome.error = errText(err);
        this.log(`Provider error: ${outcome.error}`);
        await this.emit(`模型請求失敗：${outcome.error}`, input, true, outcome);
        return;
      }
      if (run.stopKind) {
        // The reply arrived but nobody wants it any more.
        if (streamed) this.safely(() => this.hooks.onTextDiscard?.());
        return this.finishStopped(run, outcome);
      }
      if (response.usage) outcome.tokens = (outcome.tokens ?? 0) + response.usage.inputTokens + response.usage.outputTokens;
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
        ctx.history.push({ role: "assistant", text: response.text, toolCalls: calls, raw: response.raw });
      }

      if (calls.length === 0) {
        const cut = response.stopReason === "max_tokens" ? "\n\n（回覆因長度上限被截斷。）" : "";
        // A voice utterance the model chose not to answer yields no reply at all.
        if (response.text || input.source !== "voice") {
          await this.emit(response.text ? response.text + cut : "（模型沒有回覆內容。）", input, true, outcome);
        }
        if (run.stopKind) return this.finishStopped(run, outcome);
        // The person acted on a MUP while the model was writing its last reply: that is not the end of the run.
        const more = this.takeInjected(run);
        if (more) {
          this.collectEvents(undefined, 0, ctx);
          ctx.history.push({ role: "user", text: this.joinNotes(more, this.takeNote(ctx), this.workspaceNote(ctx)) });
          continue;
        }
        return;
      }

      if (response.text) await this.emit(response.text, input, false, outcome);

      const results: ToolResult[] = [];
      for (const call of calls) results.push(await this.runTool(run, call, response.stopReason === "max_tokens"));

      let injected = "";
      if (!run.stopKind) {
        this.collectEvents(undefined, 0, ctx);
        injected = this.takeInjected(run);
      }
      const note2 = this.joinNotes(this.takeNote(ctx), this.workspaceNote(ctx), injected);
      ctx.history.push(note2 ? { role: "tool", results, note: note2 } : { role: "tool", results });
    }
  }

  private async runTool(run: Run, call: ToolCall, truncated: boolean): Promise<ToolResult> {
    const base = { callId: call.id, name: call.name };
    const text = (t: string, isError: boolean): ToolResult => ({ ...base, isError, content: [{ type: "text", text: t }] });
    if (truncated) {
      return text("Not run: your reply was cut off by the output limit before this call was complete. Retry with shorter arguments.", true);
    }
    if (run.stopKind) return text("Not run: the person stopped you before this call.", true);
    if (call.name === WAIT_TOOL) return this.runWait(run, call);

    const { ctx } = run;
    const startedAt = Date.now();
    let target: { mupId?: string; fn?: string } = {};
    try { target = this.deps.tools.describe?.(call) ?? {}; } catch { /* activity details are optional */ }
    this.activity({ phase: "start", callId: call.id, tool: call.name, ...target });
    const execution = (async (): Promise<ToolExecution> => {
      try { return await this.deps.tools.execute(call); }
      catch (err) { return { isError: true, content: [{ type: "text", text: `Tool "${call.name}" failed: ${errText(err)}` }] }; }
    })();
    // The person can stop while a call is still running (a long one, such as writing a MUP): the run does not wait for it.
    let abandoned = false;
    const cut = new Promise<ToolExecution>((resolve) => {
      const onAbort = () => { abandoned = true; resolve({ isError: true, content: [{ type: "text", text: "Interrupted: the person stopped you while this call was running; it may or may not have finished." }] }); };
      if (run.abort.signal.aborted) onAbort(); else run.abort.signal.addEventListener("abort", onAbort, { once: true });
    });
    const exec = await Promise.race([execution, cut]);
    if (abandoned) {
      // The call goes on without us; when it ends, the MUP's report of it is an echo too.
      void execution.then((late) => { const p = late.mupId ?? target.mupId; if (p) this.echo.record(p, startedAt, Date.now()); });
    }
    const endedAt = Date.now();
    this.activity({ phase: "end", callId: call.id, tool: call.name, ...target, mupId: exec.mupId ?? target.mupId, ok: !exec.isError, ms: endedAt - startedAt });
    // The panel we just called echoes our own action back as an interaction (up to a moment after the call returned); do not tell the model about that.
    const calledPanel = exec.mupId ?? target.mupId;
    if (calledPanel) this.echo.record(calledPanel, startedAt, endedAt);
    // A panel the model opened itself needs no "the person opened it" note.
    if (!exec.isError && exec.mupId && (call.name === "open_panel" || call.name === "create_panel")) ctx.told?.add(exec.mupId);
    if (!abandoned) this.collectEvents(exec.mupId, startedAt, ctx);
    return { ...base, isError: exec.isError, content: exec.content.length > 0 ? exec.content : [{ type: "text", text: "(no output)" }] };
  }

  /** The wait tool: a pause the model asked for, cut short by stop, by a new message and by an interaction that wants an answer now. */
  private async runWait(run: Run, call: ToolCall): Promise<ToolResult> {
    const base = { callId: call.id, name: call.name };
    const reply = (t: string, isError = false): ToolResult => ({ ...base, isError, content: [{ type: "text", text: t }] });
    const raw = call.args?.seconds;
    const asked = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
    if (!Number.isFinite(asked) || asked <= 0) return reply(`wait needs "seconds": a number from 1 to ${WAIT_MAX_SECONDS}.`, true);
    const seconds = Math.min(WAIT_MAX_SECONDS, Math.max(1, asked));
    this.activity({ phase: "start", callId: call.id, tool: WAIT_TOOL, seconds });
    const t0 = Date.now();
    const reason = await new Promise<"done" | "cut">((resolve) => {
      if (run.stopKind || run.injected.length > 0) return resolve("cut");
      let timer: ReturnType<typeof setTimeout> | undefined;
      const wake = () => { if (timer) clearTimeout(timer); run.wakers.delete(wake); resolve("cut"); };
      timer = setTimeout(() => { run.wakers.delete(wake); resolve("done"); }, seconds * this.waitMs);
      run.wakers.add(wake);
    });
    const ms = Date.now() - t0;
    this.activity({ phase: "end", callId: call.id, tool: WAIT_TOOL, seconds, ok: true, ms });
    if (reason === "done") return reply(`Waited ${seconds} second${seconds === 1 ? "" : "s"}.`);
    return reply(run.stopKind ? "Wait ended: the person stopped you." : `Wait cut short after ${(ms / 1000).toFixed(1)} s: the person did something that asks for an answer now (it follows).`);
  }
}
