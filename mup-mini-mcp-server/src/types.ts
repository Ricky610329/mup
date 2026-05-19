// ---- Minimal shared types for mup-mini ----

export interface MupFunction {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface MupManifest {
  protocol: string;
  id: string;
  name: string;
  version: string;
  description: string;
  functions: MupFunction[];
}

export interface LoadedMup {
  manifest: MupManifest;
  html: string;
  filePath: string;
}

export type FunctionContentItem =
  | { type: "text"; text: string; data?: never; mimeType?: never }
  | { type: "image"; data: string; mimeType: string; text?: never }
  | { type: "data"; data: unknown; text?: never; mimeType?: never };

export interface FunctionResult {
  content: FunctionContentItem[];
  isError: boolean;
}

// ---- Wire messages ----

export type BrowserMessage =
  | { type: "ready" }
  | { type: "mup-loaded"; mupId: string }
  | { type: "result"; callId: string; result: FunctionResult }
  | { type: "interaction"; mupId: string; action: string; summary: string; data?: unknown }
  | { type: "state"; mupId: string; summary: string; data?: unknown }
  | { type: "event"; mupId: string; event: string; data?: unknown };

export type ServerMessage =
  | { type: "load-mup"; mupId: string; html: string; manifest: MupManifest }
  | { type: "call"; callId: string; mupId: string; fn: string; args: Record<string, unknown> };
