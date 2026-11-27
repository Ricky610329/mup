// ---- Provider-neutral conversation types for the standalone agent host ----

/** A tool as offered to the model (vendor adapters convert this to their own format). */
export interface ToolDef {
  name: string;
  description: string;
  /** JSON Schema for the arguments (always an object schema). */
  inputSchema: Record<string, unknown>;
}

/** A tool call requested by the model. */
export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** Set when the vendor payload carried arguments that could not be parsed as a JSON object. */
  argsError?: string;
}

export interface ImagePart { type: "image"; mimeType: string; data: string }
export interface TextPart { type: "text"; text: string }
export type ToolResultPart = TextPart | ImagePart;

/** The outcome of one tool call, as fed back to the model. */
export interface ToolResult {
  callId: string;
  name: string;
  content: ToolResultPart[];
  isError: boolean;
}

export type Message =
  | { role: "user"; text: string }
  | {
      role: "assistant";
      text: string;
      toolCalls: ToolCall[];
      /**
       * Vendor-opaque payload of the assistant turn (Anthropic content blocks incl. signed thinking,
       * OpenAI output items incl. reasoning). Replayed verbatim by the same adapter; never inspected elsewhere.
       */
      raw?: unknown;
    }
  | {
      role: "tool";
      results: ToolResult[];
      /**
       * What the user did on the panels while the tools ran. Adapters deliver it as its own user-turn text
       * AFTER the tool results, never inside a tool result: models treat text inside tool results as untrusted.
       */
      note?: string;
    };

export type StopReason = "end" | "tool_use" | "max_tokens" | "refusal" | "other";

export interface ProviderRequest {
  system: string;
  tools: ToolDef[];
  messages: Message[];
  /**
   * Optional streaming hook: called with the reply text as the model writes it (never thinking content).
   * The final ProviderResponse still carries the complete text; adapters that cannot stream simply never call this.
   */
  onTextDelta?: (delta: string) => void;
  /**
   * Optional progress hook for the long silent part of a turn: the model is writing the arguments of a tool call
   * (for create_panel that is the whole HTML file). Called when the call starts (chars 0) and as the arguments grow.
   */
  onToolInput?: (info: { name: string; chars: number }) => void;
  /** Aborting it cancels the request in flight (the person pressed stop, or started another conversation). complete() then rejects. */
  signal?: AbortSignal;
}

/** Tokens one request used, when the vendor reports it. `inputTokens` counts everything the model read, cached or not. */
export interface TokenUsage { inputTokens: number; outputTokens: number }

export interface ProviderResponse {
  text: string;
  toolCalls: ToolCall[];
  stopReason: StopReason;
  raw?: unknown;
  usage?: TokenUsage;
}

export interface Provider {
  readonly name: string;
  readonly model: string;
  complete(request: ProviderRequest): Promise<ProviderResponse>;
}

export type ProviderName = "anthropic" | "openai" | "fake";
export const PROVIDER_NAMES: readonly ProviderName[] = ["anthropic", "openai", "fake"];
