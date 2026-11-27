import { createHash } from "node:crypto";
import type { MupManager } from "../manager.js";
import type { UiBridge } from "../bridge.js";
import { buildMupDetail } from "../handlers.js";
import { CONFIG } from "../config.js";
import type { FunctionResult, MupFunction } from "../types.js";
import type { ImagePart, ToolCall, ToolDef, ToolResultPart } from "./types.js";
import type { PanelAuthoring } from "./authoring.js";
import { AUTHORING_TOOL_NAMES, CREATE_PANEL_TOOL, READ_SOURCE_TOOL, WAIT_TOOL } from "./names.js";

// ---- Limits ----

/** Default cap (characters) on the text of one tool result. The MCP path caps at 8000 and drops the payload; here we keep a prefix. */
export const DEFAULT_MAX_RESULT_CHARS = 30_000;
/** Images above this size (decoded bytes) are replaced by a text note. Anthropic allows 5 MB per image. */
export const DEFAULT_MAX_IMAGE_BYTES = 4_500_000;

export const OPEN_PANEL_TOOL = "open_panel";
/** Tool names a panel function must never be given. */
const RESERVED_TOOL_NAMES = new Set<string>([OPEN_PANEL_TOOL, WAIT_TOOL, ...AUTHORING_TOOL_NAMES]);

// ---- Tool name encoding ----

const NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const HASH_LEN = 8;

function shortHash(s: string): string {
  return createHash("sha1").update(s).digest("hex").slice(0, HASH_LEN);
}

/**
 * Deterministic tool name for (mupId, functionName).
 * Plain form `<mupId>__<fn>` when it is already valid; otherwise the sanitised text is cut to fit and
 * suffixed with `_<hash of the original pair>`, so different inputs never share a sanitised name.
 */
export function encodeToolName(mupId: string, fn: string): string {
  const plain = `${mupId}__${fn}`;
  if (NAME_RE.test(plain)) return plain;
  return hashedToolName(mupId, fn);
}

function hashedToolName(mupId: string, fn: string): string {
  const base = `${mupId}__${fn}`.replace(/[^a-zA-Z0-9_-]/g, "_");
  return base.slice(0, 64 - HASH_LEN - 1) + "_" + shortHash(`${mupId}\u0000${fn}`);
}

export interface ToolTarget { mupId: string; functionName: string }

/** name -> (mupId, functionName). Decoding goes through this map, never through string parsing. */
export class ToolRegistry {
  private byName = new Map<string, ToolTarget>();

  /** Register a pair and return its (unique) tool name. */
  add(mupId: string, functionName: string): string {
    let name = encodeToolName(mupId, functionName);
    const clash = (n: string) => RESERVED_TOOL_NAMES.has(n) || (this.byName.has(n) && !this.same(n, mupId, functionName));
    if (clash(name)) name = hashedToolName(mupId, functionName);
    for (let i = 2; clash(name); i++) name = `${hashedToolName(mupId, functionName).slice(0, 64 - 4)}_${i}`;
    this.byName.set(name, { mupId, functionName });
    return name;
  }

  private same(name: string, mupId: string, fn: string): boolean {
    const t = this.byName.get(name);
    return !!t && t.mupId === mupId && t.functionName === fn;
  }

  resolve(name: string): ToolTarget | undefined {
    return this.byName.get(name);
  }

  get size(): number { return this.byName.size; }
}

export interface PanelFunctions { mupId: string; panelName: string; functions: MupFunction[] }

function objectSchema(schema: unknown): Record<string, unknown> {
  if (schema && typeof schema === "object" && !Array.isArray(schema)) {
    const s = schema as Record<string, unknown>;
    return s.type === "object" ? s : { ...s, type: "object", properties: s.properties ?? {} };
  }
  return { type: "object", properties: {} };
}

export function openPanelToolDef(): ToolDef {
  return {
    name: OPEN_PANEL_TOOL,
    description: "Open a panel (an interactive UI widget in the user's browser) by id. Returns the panel's functions; they then become available as tools. Call this before using any panel that is not open yet. The panel ids are listed in the system prompt.",
    inputSchema: {
      type: "object",
      properties: { panelId: { type: "string", description: "Panel id, e.g. mup-progress" } },
      required: ["panelId"],
    },
  };
}

/** Build the tool list (open_panel + one tool per function of every open panel) and the name registry. */
export function buildToolRegistry(panels: PanelFunctions[]): { tools: ToolDef[]; registry: ToolRegistry } {
  const registry = new ToolRegistry();
  const tools: ToolDef[] = [openPanelToolDef()];
  for (const panel of panels) {
    for (const fn of panel.functions) {
      const name = registry.add(panel.mupId, fn.name);
      tools.push({
        name,
        description: `[${panel.panelName}] ${fn.description}`,
        inputSchema: objectSchema(fn.inputSchema),
      });
    }
  }
  return { tools, registry };
}

// ---- Result conversion ----

export function truncateWithMarker(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max) + `\n...[truncated: showing the first ${max} of ${s.length} characters]`;
}

export interface ConvertOptions { maxChars?: number; maxImageBytes?: number }

/**
 * Neutral form of a function result: text and data parts are joined into one text part (data is
 * JSON-stringified; the joined text is cut with a visible marker instead of being dropped), images stay images.
 */
export function convertFunctionResult(result: FunctionResult, opts: ConvertOptions = {}): ToolResultPart[] {
  const maxChars = opts.maxChars ?? DEFAULT_MAX_RESULT_CHARS;
  const maxImageBytes = opts.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES;
  const texts: string[] = [];
  const images: ImagePart[] = [];
  for (const c of result.content ?? []) {
    if (c.type === "image") {
      if (!c.data || !c.mimeType) continue;
      const bytes = Math.floor((c.data.length * 3) / 4);
      if (bytes > maxImageBytes) texts.push(`[image omitted: ${bytes} bytes exceeds the ${maxImageBytes}-byte limit]`);
      else images.push({ type: "image", mimeType: c.mimeType, data: c.data });
    } else if (c.type === "data") {
      let json: string | undefined;
      try { json = JSON.stringify(c.data); } catch { json = "[unserializable data]"; }
      texts.push(json ?? "null");
    } else {
      texts.push(c.text ?? "");
    }
  }
  let text = texts.join("\n").trim();
  if (!text && images.length === 0) text = "(no output)";
  const parts: ToolResultPart[] = [];
  if (text) parts.push({ type: "text", text: truncateWithMarker(text, maxChars) });
  parts.push(...images);
  return parts;
}

// ---- Arguments a model sends as JSON text ----

function schemaAllows(schema: Record<string, unknown> | undefined, kind: "array" | "object"): boolean {
  if (!schema || typeof schema !== "object") return false;
  if (schema.type === kind || (Array.isArray(schema.type) && (schema.type as unknown[]).includes(kind))) return true;
  for (const key of ["anyOf", "oneOf"] as const) {
    const options = schema[key];
    if (Array.isArray(options) && options.some((o) => schemaAllows(o as Record<string, unknown>, kind))) return true;
  }
  return false;
}

/**
 * Models sometimes send a list or object argument as its JSON text ("[\"n1\",\"n2\"]" instead of ["n1","n2"]).
 * Where the declared schema allows an array or object for that field and the string parses as one, pass the parsed
 * value on. Strings in fields declared only as strings are left alone, so text that happens to be JSON is not touched.
 */
export function coerceJsonArgs(schema: Record<string, unknown> | undefined, args: Record<string, unknown>): Record<string, unknown> {
  const properties = (schema?.properties && typeof schema.properties === "object" ? schema.properties : {}) as Record<string, Record<string, unknown>>;
  let out = args;
  for (const [key, val] of Object.entries(args)) {
    if (typeof val !== "string") continue;
    const text = val.trim();
    const kind = text.startsWith("[") ? "array" : text.startsWith("{") ? "object" : null;
    if (!kind || !schemaAllows(properties[key], kind)) continue;
    try {
      const parsed: unknown = JSON.parse(text);
      if (kind === "array" ? Array.isArray(parsed) : parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        if (out === args) out = { ...args };
        out[key] = parsed;
      }
    } catch { /* not JSON: leave the string for the panel to interpret */ }
  }
  return out;
}

// ---- Argument validation (same rules as the MCP path: required fields + basic types) ----

export function validateArgs(schema: Record<string, unknown> | undefined, args: Record<string, unknown>): string | null {
  if (!schema) return null;
  const required = (Array.isArray(schema.required) ? schema.required : []) as string[];
  const properties = ((schema.properties && typeof schema.properties === "object") ? schema.properties : {}) as Record<string, Record<string, unknown>>;
  const missing = required.filter((r) => args[r] === undefined);
  if (missing.length > 0) return `Missing required field(s): ${missing.join(", ")}`;
  for (const [key, val] of Object.entries(args)) {
    const type = properties[key]?.type;
    if (typeof type !== "string" || val === undefined || val === null) continue;
    const actual = Array.isArray(val) ? "array" : typeof val;
    if (type === "integer") {
      if (typeof val !== "number" || !Number.isInteger(val)) return `Field "${key}" must be an integer, got ${actual}`;
    } else if (type !== actual) {
      return `Field "${key}" must be ${type}, got ${actual}`;
    }
  }
  return null;
}

// ---- Tool host ----

export interface ToolHostDeps {
  manager: Pick<MupManager, "getCatalog" | "get" | "isActive" | "activate" | "isSystemMup" | "getAll">;
  bridge: Pick<UiBridge, "sendRaw" | "callFunction" | "waitForMupLoaded" | "isConnected" | "getPort">;
  /** Called after a panel was opened by open_panel (e.g. to mark the workspace dirty). */
  onActivated?: (mupId: string) => void;
  /** Called after a panel function ran (e.g. to record call history). */
  onCall?: (mupId: string, fn: string, args: Record<string, unknown>, resultText: string) => void;
  maxResultChars?: number;
  /** Agent-side ceiling for one function call (the bridge has its own 30 s timeout). */
  toolTimeoutMs?: number;
  /** When set, the host also offers get_panel_authoring_guide, create_panel and read_panel_source. */
  authoring?: PanelAuthoring;
}

export interface ToolExecution {
  content: ToolResultPart[];
  isError: boolean;
  /** Panel the call went to or opened (undefined for unknown tools); its echoed interactions are suppressed. */
  mupId?: string;
}

const errorResult = (message: string, mupId?: string): ToolExecution => ({ content: [{ type: "text", text: message }], isError: true, mupId });

export class ToolHost {
  private registry = new ToolRegistry();
  /** Panel the host is calling or opening right now; its interactions are echoes of our own action. */
  activeCallMupId: string | null = null;

  constructor(private deps: ToolHostDeps) {}

  private isHidden(mupId: string): boolean {
    return this.deps.manager.isSystemMup(mupId);
  }

  /** Rebuild the tool list from the panels that are open right now. Call before every model call. */
  buildTools(): ToolDef[] {
    const panels: PanelFunctions[] = this.deps.manager.getAll()
      .filter((m) => !this.isHidden(m.manifest.id))
      .map((m) => ({ mupId: m.manifest.id, panelName: m.manifest.name, functions: m.manifest.functions }));
    const built = buildToolRegistry(panels);
    this.registry = built.registry;
    if (this.deps.authoring) built.tools.splice(1, 0, ...this.deps.authoring.toolDefs());
    return built.tools;
  }

  /** Which panel and function a call targets (for activity events); never throws. */
  describe(call: ToolCall): { mupId?: string; fn?: string } {
    const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
    if (call.name === OPEN_PANEL_TOOL) return { mupId: str(call.args?.panelId) };
    if (call.name === CREATE_PANEL_TOOL) return { mupId: str(call.args?.id) };
    if (call.name === READ_SOURCE_TOOL) return { mupId: str(call.args?.panelId) };
    const target = this.registry.resolve(call.name);
    return target ? { mupId: target.mupId, fn: target.functionName } : {};
  }

  /** Offer a panel event to the host-side consumers (currently the runtime-error reporter). True when consumed. */
  handlePanelEvent(mupId: string, event: string, data: unknown): boolean {
    return this.deps.authoring?.recordPanelEvent(mupId, event, data) ?? false;
  }

  async execute(call: ToolCall): Promise<ToolExecution> {
    try {
      if (call.argsError) return errorResult(`Could not parse the arguments of "${call.name}": ${call.argsError}`);
      if (call.name === OPEN_PANEL_TOOL) {
        const id = call.args?.panelId;
        this.activeCallMupId = typeof id === "string" ? id : null;
        return await this.openPanel(call.args ?? {});
      }

      if (this.deps.authoring?.handles(call.name)) {
        const id = call.name === CREATE_PANEL_TOOL ? call.args?.id : call.name === READ_SOURCE_TOOL ? call.args?.panelId : undefined;
        this.activeCallMupId = typeof id === "string" ? id : null;
        return await this.deps.authoring.execute(call);
      }

      let target = this.registry.resolve(call.name);
      if (!target) { this.buildTools(); target = this.registry.resolve(call.name); }
      if (!target) return errorResult(`Unknown tool "${call.name}". Use open_panel to open a panel; its functions then become tools.`);
      this.activeCallMupId = target.mupId;
      return await this.callPanelFunction(target, call.args);
    } catch (err) {
      return errorResult(`Tool "${call.name}" failed: ${(err as Error).message}`);
    } finally {
      this.activeCallMupId = null;
    }
  }

  private async openPanel(args: Record<string, unknown>): Promise<ToolExecution> {
    const { manager, bridge } = this.deps;
    const panelId = args.panelId;
    if (typeof panelId !== "string" || !panelId) return errorResult('open_panel requires "panelId" (string).');
    if (this.isHidden(panelId)) return errorResult(`"${panelId}" is a built-in panel and cannot be opened; just reply in plain text.`);

    const wasActive = manager.isActive(panelId);
    let mup = wasActive ? manager.get(panelId) : manager.activate(panelId);
    if (!mup) {
      const ids = manager.getCatalog().filter((e) => !this.isHidden(e.manifest.id)).map((e) => e.manifest.id);
      return errorResult(`Panel "${panelId}" not found. Available panels: ${ids.join(", ") || "(none)"}`);
    }
    if (!wasActive) {
      // sendRaw first: it resets the bridge's "loaded" flag, which waitForMupLoaded then waits to be set again.
      bridge.sendRaw({ type: "load-mup", mupId: mup.manifest.id, html: mup.html, manifest: mup.manifest });
      this.deps.onActivated?.(mup.manifest.id);
    }
    await bridge.waitForMupLoaded(mup.manifest.id);
    this.buildTools();

    const lines = [`${wasActive ? "Panel already open." : "Panel opened."} Its functions are now available as tools.`, buildMupDetail(mup.manifest)];
    if (!bridge.isConnected()) lines.push(`Note: the browser is not connected yet; ask the user to open http://localhost:${bridge.getPort()}.`);
    return { content: [{ type: "text", text: lines.join("\n") }], isError: false, mupId: mup.manifest.id };
  }

  private async callPanelFunction(target: ToolTarget, rawArgs: Record<string, unknown>): Promise<ToolExecution> {
    const { manager, bridge } = this.deps;
    const { mupId, functionName } = target;
    const mup = manager.isActive(mupId) ? manager.get(mupId) : undefined;
    if (!mup) return errorResult(`Panel "${mupId}" is not open any more. Call open_panel again.`, mupId);
    const fnDef = mup.manifest.functions.find((f) => f.name === functionName);
    if (!fnDef) return errorResult(`Function "${functionName}" is not declared by panel "${mupId}".`, mupId);

    const args = coerceJsonArgs(fnDef.inputSchema, rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {});
    const invalid = validateArgs(fnDef.inputSchema, args);
    if (invalid) return errorResult(invalid, mupId);

    await bridge.waitForMupLoaded(mupId);

    const timeoutMs = this.deps.toolTimeoutMs ?? CONFIG.functionCallTimeoutMs + 5000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<FunctionResult>((resolve) => {
      timer = setTimeout(() => resolve({ content: [{ type: "text", text: `Function call timed out after ${Math.round(timeoutMs / 1000)}s` }], isError: true }), timeoutMs);
    });
    let result: FunctionResult;
    try {
      result = await Promise.race([bridge.callFunction(mupId, functionName, args), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    const content = convertFunctionResult(result, { maxChars: this.deps.maxResultChars });
    const authoring = this.deps.authoring;
    if (authoring?.isGenerated(mupId)) {
      // Errors the page raised during or just after the call (the injected reporter forwards them).
      const late = await authoring.collectRuntimeErrors(mupId);
      if (late) content.push({ type: "text", text: late });
    }
    const text = content.map((p) => (p.type === "text" ? p.text : "[image]")).join(" ").trim();
    this.deps.onCall?.(mupId, functionName, args, text);
    return { content, isError: !!result.isError, mupId };
  }
}
