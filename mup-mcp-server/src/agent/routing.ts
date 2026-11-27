import type { NotificationLevel } from "../types.js";
import type { PanelTrigger, TurnInput } from "./agent.js";

export interface InteractionEvent { mupId: string; action: string; summary: string; data?: unknown }

export interface RouteContext {
  /** Panel the host is calling right now (a model tool call, or the host's own speak/sendMessage). */
  activeCallMupId: string | null;
  /** Effective notification level of the panel the interaction came from. */
  level: NotificationLevel;
  /** The panel's notifications.immediate: actions that start a turn whatever the level is (unless it is "silent"). */
  immediateActions?: readonly string[];
  /** The panel finished a model call a moment ago: this interaction is probably an echo of that call (see EchoGuard). */
  recentCall?: boolean;
  /** False when the person's actions on panels are not delivered to the model at all (MUP_AGENT_USER_ACTIONS=off). Default true. */
  userActions?: boolean;
}

/** MUP_AGENT_USER_ACTIONS: "off" (also false, 0, no) stops the person's panel actions from reaching the model; anything else, or unset, leaves them on. */
export function userActionsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return !/^(off|false|0|no)$/i.test(env.MUP_AGENT_USER_ACTIONS?.trim() ?? "");
}

export type Route =
  | { type: "ignore" }
  /** Start (or queue) a turn at once. `thinking`: show the chat's thinking indicator right away. */
  | { type: "turn"; input: TurnInput; thinking: boolean }
  /** Real-time panel interaction; the caller batches rapid ones before starting a turn. */
  | { type: "panel"; action: string; summary: string }
  /** Tell the user something in chat without involving the model. */
  | { type: "notice"; text: string }
  /** The stop control in the chat: end the run that is going. */
  | { type: "stop" }
  /** The chat moved to another conversation (a new one, or one from the history). `messages` is its text log, for a conversation the host has no context for. */
  | { type: "session"; id: string; messages: Array<{ role: "user" | "assistant"; text: string }> };

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

const MAX_LOG_MESSAGES = 40;
const MAX_LOG_CHARS = 2000;

/** The user and assistant texts of a chat log sent by the browser: the newest MAX_LOG_MESSAGES, each cut to a sane length. */
export function chatLogOf(value: unknown): Array<{ role: "user" | "assistant"; text: string }> {
  if (!Array.isArray(value)) return [];
  const out: Array<{ role: "user" | "assistant"; text: string }> = [];
  for (const m of value) {
    const role = (m as { role?: unknown } | null)?.role;
    const text = (m as { text?: unknown } | null)?.text;
    if ((role !== "user" && role !== "assistant") || typeof text !== "string" || !text.trim()) continue;
    out.push({ role, text: text.length > MAX_LOG_CHARS ? text.slice(0, MAX_LOG_CHARS - 3) + "..." : text });
  }
  return out.slice(-MAX_LOG_MESSAGES);
}

/**
 * Decide what a browser interaction means for the agent.
 * Interactions that come from the panel being called are ignored (they are echoes of our own action,
 * and e.g. the microphone hearing our own speech would otherwise start a new turn), as in the MCP entry.
 */
export function routeInteraction(ev: InteractionEvent, ctx: RouteContext): Route {
  if (ev.mupId === ctx.activeCallMupId) return { type: "ignore" };

  if (ev.mupId === "mup-chat") {
    if (ev.action === "message") {
      const text = str((ev.data as { text?: unknown } | undefined)?.text) ?? ev.summary;
      return { type: "turn", input: { text, source: "chat" }, thinking: true };
    }
    if (ev.action === "image") return { type: "notice", text: "這個版本還不支援圖片，請改用文字描述。" };
    if (ev.action === "stop") return { type: "stop" };
    if (ev.action === "session") {
      const data = ev.data as { id?: unknown; messages?: unknown } | undefined;
      const id = str(data?.id);
      return id ? { type: "session", id, messages: chatLogOf(data?.messages) } : { type: "ignore" };
    }
    return { type: "ignore" };
  }

  if (ev.mupId === "mup-voice") {
    if (ev.action !== "speech" || ctx.level === "silent") return { type: "ignore" };
    const transcript = str((ev.data as { transcript?: unknown } | undefined)?.transcript) ?? ev.summary;
    return { type: "turn", input: { text: `[Voice] ${transcript}`, source: "voice" }, thinking: false };
  }

  // Switch off: the person's actions on panels are neither queued as notes nor start a turn (chat and voice above still work).
  if (ctx.userActions === false) return { type: "ignore" };
  // A silent panel stays silent, even for actions its manifest lists as immediate.
  if (ctx.level === "silent") return { type: "ignore" };
  // The panel was just called by the model: what it reports now is the result of that call, not something the user did.
  if (ctx.recentCall) return { type: "ignore" };
  // immediate-level panels report everything; other panels only the actions they list. The rest is picked up between steps (notify) or ignored.
  if (ctx.level !== "immediate" && !ctx.immediateActions?.includes(ev.action)) return { type: "ignore" };
  return { type: "panel", action: ev.action, summary: ev.summary };
}

// ---- Echoes of the model's own calls ----

/** The browser batches interactions for 100 ms before sending them but returns call results at once, so an interaction that a call caused can arrive after the call returned. */
export const ECHO_GRACE_MS = 400;

/**
 * Remembers when the model called each panel. An interaction from that panel that arrived during the call, or within
 * `graceMs` after it, is the panel reporting the effect of the call (not a user action) and must not start a turn or be noted.
 * Trade-off: a real user action on the same panel within `graceMs` after a model call is dropped too.
 */
export class EchoGuard {
  private windows = new Map<string, Array<{ from: number; to: number }>>();

  constructor(private graceMs = ECHO_GRACE_MS, private now: () => number = Date.now) {}

  /** A call on `mupId` ran from `from` to `to` (default: now). */
  record(mupId: string, from: number, to: number = this.now()): void {
    const list = (this.windows.get(mupId) ?? []).filter((w) => w.to + 30_000 > to);
    list.push({ from, to });
    this.windows.set(mupId, list);
  }

  /** Forget every call (the conversation changed). */
  clear(): void { this.windows.clear(); }

  /** True when an interaction of `mupId` at time `at` falls inside a call or its grace period. */
  isEcho(mupId: string, at: number = this.now()): boolean {
    return (this.windows.get(mupId) ?? []).some((w) => at >= w.from && at <= w.to + this.graceMs);
  }
}

// ---- Turns started by panel interactions ----

export interface PanelEvent { action: string; summary: string }

const MAX_EVENTS_IN_TURN = 5;

/**
 * The user message of a turn that a panel interaction started. The model must understand that the person has just
 * done this and expects an answer now, in the panel where it makes sense.
 */
export function formatPanelTurn(mupId: string, mupName: string, events: PanelEvent[]): string {
  const shown = events.slice(-MAX_EVENTS_IN_TURN);
  const clip = (s: string) => (s.length > 300 ? s.slice(0, 297) + "..." : s);
  const lines = shown.map((e) => `- ${e.action}: ${clip(e.summary)}`);
  const omitted = events.length - shown.length;
  return [
    `[Real-time panel interaction] The user just did the following in the "${mupName}" panel (id ${mupId}), and this panel asks for an immediate response:`,
    ...(omitted > 0 ? [`(${omitted} earlier action${omitted === 1 ? "" : "s"} omitted)`] : []),
    ...lines,
    "This is the user's own action, already visible on the panel: do not repeat or undo it. Respond now, in that panel where it makes sense (for example answer a chess move with your own move, or tell the user that a timer has finished); add at most one or two sentences of text.",
  ].join("\n");
}

export interface BatcherOptions {
  /** A panel's quiet time before its collected interactions become one turn. */
  debounceMs: number;
  /** Upper bound on how long a steady stream of interactions can delay the turn (default: 4 x debounceMs). */
  maxWaitMs?: number;
  submit: (input: TurnInput) => void;
  nameOf: (mupId: string) => string;
  /** Timer functions (injectable for tests). */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => number;
}

/** Batches rapid real-time interactions of one panel into a single turn. */
export class InteractionBatcher {
  private pending = new Map<string, { timer: unknown; events: PanelEvent[]; since: number }>();
  private setTimer: (fn: () => void, ms: number) => unknown;
  private clearTimer: (handle: unknown) => void;
  private now: () => number;

  constructor(private opts: BatcherOptions) {
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.now = opts.now ?? Date.now;
  }

  get size(): number { return this.pending.size; }

  /** Forget everything that was waiting to become a turn (the conversation changed). */
  clear(): void {
    for (const entry of this.pending.values()) if (entry.timer !== undefined) this.clearTimer(entry.timer);
    this.pending.clear();
  }

  add(mupId: string, ev: PanelEvent): void {
    const entry = this.pending.get(mupId) ?? { timer: undefined, events: [], since: this.now() };
    if (entry.timer !== undefined) this.clearTimer(entry.timer);
    entry.events.push(ev);
    const maxWait = this.opts.maxWaitMs ?? this.opts.debounceMs * 4;
    const wait = Math.max(0, Math.min(this.opts.debounceMs, entry.since + maxWait - this.now()));
    entry.timer = this.setTimer(() => this.flush(mupId), wait);
    this.pending.set(mupId, entry);
  }

  private flush(mupId: string): void {
    const entry = this.pending.get(mupId);
    if (!entry) return;
    this.pending.delete(mupId);
    const mupName = this.opts.nameOf(mupId);
    const trigger: PanelTrigger = { mupId, mupName, events: entry.events.slice(-MAX_EVENTS_IN_TURN) };
    this.opts.submit({ text: formatPanelTurn(mupId, mupName, entry.events), source: "panel", trigger });
  }
}
