import type { NotificationLevel } from "../types.js";
import type { TurnInput } from "./agent.js";

export interface InteractionEvent { mupId: string; action: string; summary: string; data?: unknown }

export interface RouteContext {
  /** Panel the host is calling right now (a model tool call, or the host's own speak/sendMessage). */
  activeCallMupId: string | null;
  /** Effective notification level of the panel the interaction came from. */
  level: NotificationLevel;
}

export type Route =
  | { type: "ignore" }
  /** Start (or queue) a turn at once. `thinking`: show the chat's thinking indicator right away. */
  | { type: "turn"; input: TurnInput; thinking: boolean }
  /** Immediate-level panel interaction; the caller batches rapid ones before starting a turn. */
  | { type: "panel"; summary: string }
  /** Tell the user something in chat without involving the model. */
  | { type: "notice"; text: string };

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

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
    if (ev.action === "image") return { type: "notice", text: "Images are not supported by the standalone agent yet. Please describe it in text." };
    return { type: "ignore" };
  }

  if (ev.mupId === "mup-voice") {
    if (ev.action !== "speech" || ctx.level === "silent") return { type: "ignore" };
    const transcript = str((ev.data as { transcript?: unknown } | undefined)?.transcript) ?? ev.summary;
    return { type: "turn", input: { text: `[Voice] ${transcript}`, source: "voice" }, thinking: false };
  }

  // notify-level events are picked up between steps by the agent; silent ones are ignored
  if (ctx.level !== "immediate") return { type: "ignore" };
  return { type: "panel", summary: ev.summary };
}
