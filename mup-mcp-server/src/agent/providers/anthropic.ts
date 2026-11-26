import Anthropic from "@anthropic-ai/sdk";
import type { Message, Provider, ProviderRequest, ProviderResponse, StopReason, ToolCall, ToolDef, ToolResultPart } from "../types.js";

// Model default: SKILL "claude-api" (Current Models, "ALWAYS use claude-opus-5-5 unless the user explicitly names a different model").
export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";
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
      out.push({
        role: "user",
        content: m.results.map((r): BetaToolResultBlockParam => ({
          type: "tool_result",
          tool_use_id: r.callId,
          content: toAnthropicToolResultContent(r.content),
          ...(r.isError ? { is_error: true } : {}),
        })),
      });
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

export function fromAnthropicMessage(msg: Pick<BetaMessage, "content" | "stop_reason">): ProviderResponse {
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
  return { text: texts.join("\n").trim(), toolCalls, stopReason: mapAnthropicStopReason(msg.stop_reason), raw: msg.content };
}

export class AnthropicProvider implements Provider {
  readonly name = "anthropic";
  private client: Anthropic;

  constructor(apiKey: string, readonly model: string = DEFAULT_ANTHROPIC_MODEL) {
    this.client = new Anthropic({ apiKey });
  }

  async complete(request: ProviderRequest): Promise<ProviderResponse> {
    const adaptive = supportsAdaptiveThinking(this.model);
    const betas: string[] = [];
    if (adaptive) betas.push(THINKING_BINDING_BETA, SERVER_FALLBACK_BETA);
    const stream = this.client.beta.messages.stream({
      model: this.model,
      max_tokens: ANTHROPIC_MAX_TOKENS,
      system: request.system,
      tools: toAnthropicTools(request.tools),
      messages: toAnthropicMessages(request.messages),
      cache_control: { type: "ephemeral" },
      ...(adaptive ? {
        thinking: { type: "adaptive" as const, block_binding: { prefix_mismatch_behavior: "drop_block" as const } },
        fallbacks: "default" as const,
        betas,
      } : {}),
    });
    return fromAnthropicMessage(await stream.finalMessage());
  }
}
