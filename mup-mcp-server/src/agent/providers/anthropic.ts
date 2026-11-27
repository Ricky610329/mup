import Anthropic from "@anthropic-ai/sdk";
import type { Message, Provider, ProviderRequest, ProviderResponse, StopReason, TokenUsage, ToolCall, ToolDef, ToolResultPart } from "../types.js";

// Model and effort chosen by the project owner: Haiku 5.5 at high effort (Haiku's own default effort is medium).
export const DEFAULT_ANTHROPIC_MODEL = "claude-haiku-5-5";
export const ANTHROPIC_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type AnthropicEffort = (typeof ANTHROPIC_EFFORTS)[number];
export const DEFAULT_ANTHROPIC_EFFORT: AnthropicEffort = "high";
export const ANTHROPIC_MAX_TOKENS = 32_000;

/** Beta: lets the API drop (instead of rejecting) thinking blocks whose conversation prefix changed, e.g. when a panel is opened and the tool list grows. */
export const THINKING_BINDING_BETA = "thinking-binding-controls-2026-08-01";
export const SERVER_FALLBACK_BETA = "server-side-fallback-2026-07-01";

type BetaMessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type BetaContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;
type BetaToolResultBlockParam = Anthropic.Beta.Messages.BetaToolResultBlockParam;
type BetaMessage = Anthropic.Beta.Messages.BetaMessage;

const IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/** Models that take `thinking: {type: "adaptive"}` (Opus/Sonnet 4.6+, Haiku 5+, Fable, Mythos). Older ones (e.g. Haiku 4.5) need it omitted. */
export function supportsAdaptiveThinking(model: string): boolean {
  return /^claude-(opus-(4-[6-9]|[5-9])|sonnet-(4-6|[5-9])|haiku-[5-9]|fable-|mythos-)/.test(model);
}

/**
 * Models that run the preserved-thinking check and accept `thinking.block_binding`. This host rebuilds the tool
 * list when a panel opens, so on these models stale thinking blocks must be dropped rather than rejected.
 */
export function supportsThinkingBinding(model: string): boolean {
  return /^claude-(fable-5-[12]|mythos-5-[12]|opus-5-5|sonnet-5-5|haiku-5-5)$/.test(model);
}

/** Models with server-side refusal fallbacks. Haiku 5.5 has none, so `fallbacks` is not sent for it. */
export function supportsServerFallback(model: string): boolean {
  return /^claude-(fable-5-[12]|opus-5|opus-5-5|sonnet-5-5)$/.test(model);
}

/** `xhigh` arrived with Opus 4.7; Opus 4.6 and Sonnet 4.6 do not accept it. */
function effortFor(model: string, effort: AnthropicEffort): AnthropicEffort {
  return effort === "xhigh" && /^claude-(opus|sonnet)-4-6$/.test(model) ? "high" : effort;
}

export interface AnthropicRequestOptions {
  thinking?: { type: "adaptive"; block_binding?: { prefix_mismatch_behavior: "drop_block" } };
  output_config?: { effort: AnthropicEffort };
  fallbacks?: "default";
  betas?: string[];
}

/** The model-dependent part of a request, kept pure so it can be tested without a client. */
export function anthropicRequestOptions(model: string, effort: AnthropicEffort): AnthropicRequestOptions {
  if (!supportsAdaptiveThinking(model)) return {};
  const betas: string[] = [];
  const options: AnthropicRequestOptions = { thinking: { type: "adaptive" }, output_config: { effort: effortFor(model, effort) } };
  if (supportsThinkingBinding(model)) {
    options.thinking = { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } };
    betas.push(THINKING_BINDING_BETA);
  }
  if (supportsServerFallback(model)) {
    options.fallbacks = "default";
    betas.push(SERVER_FALLBACK_BETA);
  }
  if (betas.length > 0) options.betas = betas;
  return options;
}

export function toAnthropicTools(tools: ToolDef[]): Anthropic.Beta.Messages.BetaTool[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: { ...t.inputSchema, type: "object" as const },
  }));
}

export function toAnthropicToolResultContent(parts: ToolResultPart[]): NonNullable<BetaToolResultBlockParam["content"]> {
  const blocks: Array<Anthropic.Beta.Messages.BetaTextBlockParam | Anthropic.Beta.Messages.BetaImageBlockParam> = [];
  for (const p of parts) {
    if (p.type === "text") {
      if (p.text) blocks.push({ type: "text", text: p.text });
    } else if (IMAGE_MIME.has(p.mimeType)) {
      blocks.push({ type: "image", source: { type: "base64", media_type: p.mimeType as "image/png", data: p.data } });
    } else {
      blocks.push({ type: "text", text: `[image of unsupported type ${p.mimeType} omitted]` });
    }
  }
  if (blocks.length === 0) blocks.push({ type: "text", text: "(no output)" });
  return blocks;
}

export function toAnthropicMessages(messages: Message[]): BetaMessageParam[] {
  const out: BetaMessageParam[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      out.push({ role: "user", content: m.text });
    } else if (m.role === "assistant") {
      if (Array.isArray(m.raw) && m.raw.length > 0) {
        // Replay the content blocks exactly as returned (signed thinking blocks must not be touched).
        out.push({ role: "assistant", content: m.raw as BetaContentBlockParam[] });
      } else {
        const content: BetaContentBlockParam[] = [];
        if (m.text) content.push({ type: "text", text: m.text });
        for (const c of m.toolCalls) content.push({ type: "tool_use", id: c.id, name: c.name, input: c.args });
        out.push({ role: "assistant", content });
      }
    } else {
      const content: BetaContentBlockParam[] = m.results.map((r): BetaToolResultBlockParam => ({
        type: "tool_result",
        tool_use_id: r.callId,
        content: toAnthropicToolResultContent(r.content),
        ...(r.isError ? { is_error: true } : {}),
      }));
      // User activity is a text block after the last tool_result, never inside one.
      if (m.note) content.push({ type: "text", text: m.note });
      out.push({ role: "user", content });
    }
  }
  return out;
}

export function mapAnthropicStopReason(reason: string | null | undefined): StopReason {
  switch (reason) {
    case "end_turn": case "stop_sequence": return "end";
    case "tool_use": return "tool_use";
    case "max_tokens": return "max_tokens";
    case "refusal": return "refusal";
    default: return "other";
  }
}

/** The parts of a message's `usage` that are read (all of its input counters add up to what the model read). */
export interface UsageLike {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

export function usageFromAnthropic(usage: UsageLike | null | undefined): TokenUsage | undefined {
  if (!usage) return undefined;
  const inputTokens = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
  return { inputTokens, outputTokens: usage.output_tokens ?? 0 };
}

export function fromAnthropicMessage(msg: Pick<BetaMessage, "content" | "stop_reason"> & { usage?: UsageLike | null }): ProviderResponse {
  const texts: string[] = [];
  const toolCalls: ToolCall[] = [];
  for (const block of msg.content) {
    if (block.type === "text") {
      if (block.text) texts.push(block.text);
    } else if (block.type === "tool_use") {
      const input = block.input && typeof block.input === "object" && !Array.isArray(block.input) ? (block.input as Record<string, unknown>) : {};
      toolCalls.push({ id: block.id, name: block.name, args: input });
    }
  }
  const usage = usageFromAnthropic(msg.usage);
  return { text: texts.join("\n").trim(), toolCalls, stopReason: mapAnthropicStopReason(msg.stop_reason), raw: msg.content, ...(usage ? { usage } : {}) };
}

/** The parts of a raw stream event this adapter reads (the SDK's event union is much larger). */
export interface StreamEventLike {
  type: string;
  index?: number;
  content_block?: { type?: string; name?: string };
  delta?: { type?: string; text?: string; partial_json?: string };
}

export interface StreamForwardCallbacks {
  onTextDelta?: (delta: string) => void;
  onToolInput?: (info: { name: string; chars: number }) => void;
}

/**
 * Turns the SDK's raw stream events into the two optional ProviderRequest callbacks.
 * Only reply text (text_delta) and the size of tool-call arguments (input_json_delta) are forwarded;
 * thinking and signature deltas are dropped on purpose. A callback that throws cannot break the stream.
 * Two text blocks in one reply are separated by a newline, the same way fromAnthropicMessage joins them.
 */
export function createStreamForwarder(callbacks: StreamForwardCallbacks): (event: StreamEventLike) => void {
  const blocks = new Map<number, { type: string; name: string; chars: number }>();
  let sawText = false;
  let separate = false;
  const safe = (fn: () => void) => { try { fn(); } catch { /* ignore */ } };
  return (event) => {
    if (event.type === "content_block_start" && event.index !== undefined && event.content_block) {
      const type = event.content_block.type ?? "";
      const name = event.content_block.name ?? "";
      blocks.set(event.index, { type, name, chars: 0 });
      if (type === "text" && sawText) separate = true;
      if (type === "tool_use" && name) safe(() => callbacks.onToolInput?.({ name, chars: 0 }));
    } else if (event.type === "content_block_delta" && event.index !== undefined && event.delta) {
      const delta = event.delta;
      if (delta.type === "text_delta" && typeof delta.text === "string" && delta.text) {
        const text = delta.text;
        const lead = separate ? "\n" : "";
        separate = false;
        sawText = true;
        safe(() => callbacks.onTextDelta?.(lead + text));
      } else if (delta.type === "input_json_delta") {
        const block = blocks.get(event.index);
        if (block && block.type === "tool_use" && block.name) {
          block.chars += delta.partial_json?.length ?? 0;
          safe(() => callbacks.onToolInput?.({ name: block.name, chars: block.chars }));
        }
      }
    }
  };
}

export class AnthropicProvider implements Provider {
  readonly name = "anthropic";
  private client: Anthropic;

  constructor(apiKey: string, readonly model: string = DEFAULT_ANTHROPIC_MODEL, readonly effort: AnthropicEffort = DEFAULT_ANTHROPIC_EFFORT) {
    this.client = new Anthropic({ apiKey });
  }

  async complete(request: ProviderRequest): Promise<ProviderResponse> {
    const stream = this.client.beta.messages.stream({
      model: this.model,
      max_tokens: ANTHROPIC_MAX_TOKENS,
      system: request.system,
      tools: toAnthropicTools(request.tools),
      messages: toAnthropicMessages(request.messages),
      cache_control: { type: "ephemeral" },
      ...anthropicRequestOptions(this.model, this.effort),
    }, request.signal ? { signal: request.signal } : undefined);
    if (request.onTextDelta || request.onToolInput) {
      const forward = createStreamForwarder({ onTextDelta: request.onTextDelta, onToolInput: request.onToolInput });
      stream.on("streamEvent", (event) => forward(event as unknown as StreamEventLike));
    }
    return fromAnthropicMessage(await stream.finalMessage());
  }
}
