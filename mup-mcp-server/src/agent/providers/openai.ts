import OpenAI from "openai";
import { toResponseInputItems } from "openai/lib/responses/ResponseInputItems";
import type { Message, Provider, ProviderRequest, ProviderResponse, StopReason, ToolCall, ToolDef, ToolResultPart } from "../types.js";

type ResponseInputItem = OpenAI.Responses.ResponseInputItem;
type ResponseOutputItem = OpenAI.Responses.ResponseOutputItem;
type FunctionTool = OpenAI.Responses.FunctionTool;
type FunctionOutput = OpenAI.Responses.ResponseInputText | OpenAI.Responses.ResponseInputImage;

/** Responses API (the SDK's primary API). Stateless: we replay the history ourselves (store:false). */
export function toOpenAITools(tools: ToolDef[]): FunctionTool[] {
  return tools.map((t) => ({
    type: "function" as const,
    name: t.name,
    description: t.description,
    parameters: { ...t.inputSchema, type: "object" },
    // MUP schemas do not follow the strict-mode rules (additionalProperties:false, all fields required).
    strict: false,
  }));
}

/** function_call_output.output: a plain string, or a list of input_text / input_image when the result has images. */
export function toOpenAIToolOutput(parts: ToolResultPart[], isError: boolean): string | FunctionOutput[] {
  const prefix = isError ? "Error: " : "";
  const hasImage = parts.some((p) => p.type === "image");
  if (!hasImage) {
    const text = parts.map((p) => (p.type === "text" ? p.text : "")).join("\n").trim();
    return prefix + (text || "(no output)");
  }
  const items: FunctionOutput[] = [];
  let first = true;
  for (const p of parts) {
    if (p.type === "text") {
      if (p.text) { items.push({ type: "input_text", text: (first ? prefix : "") + p.text }); first = false; }
    } else {
      items.push({ type: "input_image", image_url: `data:${p.mimeType};base64,${p.data}`, detail: "auto" });
    }
  }
  return items;
}

export function toOpenAIInput(messages: Message[]): ResponseInputItem[] {
  const out: ResponseInputItem[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      out.push({ role: "user", content: m.text });
    } else if (m.role === "assistant") {
      if (Array.isArray(m.raw) && m.raw.length > 0) {
        // Replay output items (reasoning, messages, function calls) in order, as the SDK README requires.
        let items: ResponseInputItem[];
        try { items = toResponseInputItems(m.raw as ResponseOutputItem[]); }
        catch { items = m.raw as ResponseInputItem[]; }
        out.push(...items);
      } else {
        if (m.text) out.push({ role: "assistant", content: m.text });
        for (const c of m.toolCalls) out.push({ type: "function_call", call_id: c.id, name: c.name, arguments: JSON.stringify(c.args) });
      }
    } else {
      for (const r of m.results) {
        out.push({ type: "function_call_output", call_id: r.callId, output: toOpenAIToolOutput(r.content, r.isError) });
      }
      // User activity goes in its own user message after the outputs, not inside a function output.
      if (m.note) out.push({ role: "user", content: m.note });
    }
  }
  return out;
}

function parseArguments(raw: string): { args: Record<string, unknown>; error?: string } {
  if (!raw || !raw.trim()) return { args: {} };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return { args: parsed as Record<string, unknown> };
    return { args: {}, error: "arguments must be a JSON object" };
  } catch (err) {
    return { args: {}, error: `invalid JSON (${(err as Error).message})` };
  }
}

/** Structural subset of OpenAI.Responses.Response that the conversion needs. */
export interface OpenAIResponseLike {
  output: unknown[];
  status?: string | null;
  incomplete_details?: { reason?: string } | null;
  usage?: { input_tokens?: number | null; output_tokens?: number | null } | null;
}

export function fromOpenAIResponse(resp: OpenAIResponseLike): ProviderResponse {
  const texts: string[] = [];
  const toolCalls: ToolCall[] = [];
  let refused = false;
  for (const item of resp.output as Array<Record<string, unknown>>) {
    if (item.type === "message") {
      for (const part of (item.content as Array<Record<string, unknown>>) ?? []) {
        if (part.type === "output_text" && typeof part.text === "string" && part.text) texts.push(part.text);
        else if (part.type === "refusal") { refused = true; if (typeof part.refusal === "string" && part.refusal) texts.push(part.refusal); }
      }
    } else if (item.type === "function_call") {
      const { args, error } = parseArguments(String(item.arguments ?? ""));
      toolCalls.push({ id: String(item.call_id), name: String(item.name), args, ...(error ? { argsError: error } : {}) });
    }
  }
  let stopReason: StopReason = "end";
  const reason = resp.incomplete_details?.reason;
  if (resp.status === "incomplete") stopReason = reason === "content_filter" ? "refusal" : reason === "max_output_tokens" ? "max_tokens" : "other";
  else if (refused && toolCalls.length === 0) stopReason = "refusal";
  else if (toolCalls.length > 0) stopReason = "tool_use";
  const usage = resp.usage ? { inputTokens: resp.usage.input_tokens ?? 0, outputTokens: resp.usage.output_tokens ?? 0 } : undefined;
  return { text: texts.join("\n").trim(), toolCalls, stopReason, raw: resp.output, ...(usage ? { usage } : {}) };
}

export class OpenAIProvider implements Provider {
  readonly name = "openai";
  private client: OpenAI;

  constructor(apiKey: string, readonly model: string) {
    this.client = new OpenAI({ apiKey });
  }

  async complete(request: ProviderRequest): Promise<ProviderResponse> {
    const response = await this.client.responses.create({
      model: this.model,
      instructions: request.system,
      input: toOpenAIInput(request.messages),
      tools: toOpenAITools(request.tools),
      // Stateless: nothing is stored server-side; reasoning items are replayed via their encrypted content.
      store: false,
      include: ["reasoning.encrypted_content"],
    }, request.signal ? { signal: request.signal } : undefined);
    return fromOpenAIResponse(response);
  }
}
