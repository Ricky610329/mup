// "Generate a panel from one sentence": the three host tools (guide, create_panel, read_panel_source),
// the generated-panels folder, and the runtime-error log fed by the injected reporter.

import * as fs from "node:fs";
import * as path from "node:path";
import type { MupManager } from "../manager.js";
import type { UiBridge } from "../bridge.js";
import type { CatalogEntry } from "../types.js";
import { encodeToolName } from "./tools.js";
import type { ToolExecution } from "./tools.js";
import type { ToolCall, ToolDef } from "./types.js";
import { AUTHORING_TOOL_NAMES, CREATE_PANEL_TOOL, GUIDE_TOOL, READ_SOURCE_TOOL } from "./names.js";
import { buildAuthoringGuide } from "./guide.js";
import { RUNTIME_ERROR_EVENT, checkPanelId, injectReporter, stripReporter, validatePanelHtml } from "./panel-html.js";

export const DEFAULT_SETTLE_MS = 1500;
export const DEFAULT_GRACE_MS = 350;
/** How long to wait for the iframe to report in before assuming it is lazy-loading below the fold. */
export const DEFAULT_LOAD_TIMEOUT_MS = 3000;
/** After forcing the load, how long to wait for the panel to initialise. */
export const DEFAULT_FORCED_LOAD_TIMEOUT_MS = 10_000;
/** Function name used to make the browser create a lazily loaded iframe; no panel declares it, so the call is a harmless error. */
export const LOAD_PROBE_FUNCTION = "__mup_host_load_probe";
export const DEFAULT_MAX_SOURCE_CHARS = 40_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ---- Runtime errors reported by generated panels ----

export interface RuntimeErrorReport {
  kind: string;
  message: string;
  line?: number;
  column?: number;
  stack?: string;
}

const MAX_PENDING_ERRORS = 20;

/** Errors the injected reporter forwarded (mup.emitEvent), per panel, until a tool result consumes them. */
export class RuntimeErrorLog {
  private byPanel = new Map<string, RuntimeErrorReport[]>();

  add(mupId: string, data: unknown): boolean {
    if (!data || typeof data !== "object") return false;
    const d = data as Record<string, unknown>;
    if (typeof d.message !== "string") return false;
    const list = this.byPanel.get(mupId) ?? [];
    const report: RuntimeErrorReport = {
      kind: typeof d.kind === "string" ? d.kind : "error",
      message: d.message,
      line: typeof d.line === "number" ? d.line : undefined,
      column: typeof d.column === "number" ? d.column : undefined,
      stack: typeof d.stack === "string" && d.stack ? d.stack : undefined,
    };
    if (!list.some((r) => r.message === report.message && r.line === report.line) && list.length < MAX_PENDING_ERRORS) list.push(report);
    this.byPanel.set(mupId, list);
    return true;
  }

  take(mupId: string): RuntimeErrorReport[] {
    const list = this.byPanel.get(mupId) ?? [];
    this.byPanel.delete(mupId);
    return list;
  }

  clear(mupId: string): void { this.byPanel.delete(mupId); }
}

export function formatRuntimeErrors(reports: RuntimeErrorReport[]): string {
  return reports.map((r, i) => {
    const where = r.line ? ` (document line ${r.line}${r.column ? `, column ${r.column}` : ""})` : "";
    const kind = r.kind === "unhandledrejection" ? " [unhandled promise rejection]" : "";
    // the first stack line repeats the message; keep only the frames
    const frames = (r.stack ?? "").split("\n").map((l) => l.trim()).filter((l, j) => l && !(j === 0 && !l.startsWith("at "))).slice(0, 3);
    const stack = frames.length > 0 ? "\n" + frames.map((l) => "   " + l).join("\n") : "";
    return `${i + 1}. ${r.message}${where}${kind}${stack}`;
  }).join("\n");
}

// ---- Folder helpers ----

function isInside(dir: string, file: string): boolean {
  const rel = path.relative(path.resolve(dir), path.resolve(file));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Generated panels scanned from disk carry clean HTML. Give their catalog entries the runtime-error reporter too,
 * so panels that survived a restart behave like freshly created ones. Call after scanning, before workspace restore.
 */
export function adoptGeneratedPanels(manager: Pick<MupManager, "getCatalog">, generatedDir: string): number {
  let n = 0;
  for (const entry of manager.getCatalog()) {
    if (isInside(generatedDir, entry.filePath)) { entry.html = injectReporter(entry.html); n++; }
  }
  return n;
}

// ---- The tools ----

export interface AuthoringDeps {
  manager: Pick<MupManager, "getCatalog" | "get" | "isSystemMup" | "loadFromHtml">;
  bridge: Pick<UiBridge, "sendRaw" | "isConnected" | "getPort" | "buildCatalogSummary" | "callFunction"> & {
    /** (UiBridge declares the timeout as the literal type of its default; widen it here.) */
    waitForMupLoaded(mupId: string, timeoutMs?: number): Promise<void>;
  };
  /** Where <id>.html files are written (the shareable apps). */
  generatedDir: string;
  /** Called after a panel was loaded into the dashboard (e.g. to mark the workspace dirty). */
  onActivated?: (mupId: string) => void;
  /** Wait after load for runtime errors (ms). */
  settleMs?: number;
  /** Wait after a function call of a generated panel for late runtime errors (ms). */
  graceMs?: number;
  loadTimeoutMs?: number;
  forcedLoadTimeoutMs?: number;
  maxSourceChars?: number;
  log?: (message: string) => void;
}

const err = (message: string, mupId?: string): ToolExecution => ({ content: [{ type: "text", text: message }], isError: true, mupId });
const ok = (text: string, mupId?: string): ToolExecution => ({ content: [{ type: "text", text }], isError: false, mupId });

function stripCodeFence(html: string): string {
  const m = /^\s*```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)```\s*$/.exec(html);
  return m ? m[1] : html;
}

export class PanelAuthoring {
  readonly errors = new RuntimeErrorLog();
  private guideRead = false;
  private created = new Set<string>();

  constructor(private deps: AuthoringDeps) {}

  get generatedDir(): string { return this.deps.generatedDir; }
  get guideWasRead(): boolean { return this.guideRead; }

  /**
   * What belongs to one conversation: whether the guide was read (a conversation that never saw it must read it before create_panel).
   * Panels that exist stay; they belong to the workspace.
   */
  saveSession(): { guideRead: boolean } { return { guideRead: this.guideRead }; }
  restoreSession(state: unknown): void {
    this.guideRead = !!(state as { guideRead?: unknown } | null | undefined)?.guideRead;
  }

  toolDefs(): ToolDef[] {
    return [
      {
        name: GUIDE_TOOL,
        description: "Returns the guide for writing a new panel (manifest format, the mup SDK, rules, visual baseline, a complete example). Call it once before create_panel. Use it when no existing panel fits what the user asked for.",
        inputSchema: { type: "object", properties: {} },
      },
      {
        name: CREATE_PANEL_TOOL,
        description: "Create a new panel from one complete HTML file (manifest + UI + function implementations), or replace a panel you created earlier by reusing its id. The panel appears in the user's dashboard and its functions become tools on your next step. The HTML is checked first; every error is specific, so fix those and call again. Requires get_panel_authoring_guide to have been called. Built-in panels cannot be overwritten.",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string", description: 'Short slug for the panel: 2-40 characters, lowercase letters, digits and hyphens, starting with a letter, e.g. "pomodoro-timer". Must equal "id" in the manifest.' },
            html: { type: "string", description: "The complete HTML document of the panel, following the authoring guide." },
          },
          required: ["id", "html"],
        },
      },
      {
        name: READ_SOURCE_TOOL,
        description: "Return the HTML source of any panel (read-only for built-in panels). Use it to modify a panel you created (then call create_panel with the same id) or to learn how a built-in panel is written. Long sources are returned in parts; pass offset to continue.",
        inputSchema: {
          type: "object",
          properties: {
            panelId: { type: "string", description: "Panel id, e.g. mup-timer or a panel you created." },
            offset: { type: "integer", description: "Character offset to start from (default 0), used to continue after a truncated result." },
          },
          required: ["panelId"],
        },
      },
    ];
  }

  handles(toolName: string): boolean { return AUTHORING_TOOL_NAMES.includes(toolName); }

  /** True when the panel was created by create_panel (this session) or was loaded from the generated folder. */
  isGenerated(mupId: string): boolean {
    if (this.created.has(mupId)) return true;
    const entry = this.deps.manager.getCatalog().find((e) => e.manifest.id === mupId);
    return !!entry && isInside(this.deps.generatedDir, entry.filePath);
  }

  async execute(call: ToolCall): Promise<ToolExecution> {
    switch (call.name) {
      case GUIDE_TOOL:
        this.guideRead = true;
        return ok(buildAuthoringGuide());
      case CREATE_PANEL_TOOL: return this.createPanel(call.args ?? {});
      case READ_SOURCE_TOOL: return this.readSource(call.args ?? {});
      default: return err(`Unknown tool "${call.name}".`);
    }
  }

  // ---- Runtime errors ----

  /** Consume a panel event if it is a runtime-error report. Returns true when consumed. */
  recordPanelEvent(mupId: string, event: string, data: unknown): boolean {
    if (event !== RUNTIME_ERROR_EVENT) return false;
    if (this.errors.add(mupId, data)) this.deps.log?.(`Runtime error in panel ${mupId}: ${(data as { message?: string }).message}`);
    return true;
  }

  /** After a function call on a generated panel: wait briefly for late reports, return a text block (or undefined). */
  async collectRuntimeErrors(mupId: string): Promise<string | undefined> {
    await sleep(this.deps.graceMs ?? DEFAULT_GRACE_MS);
    const reports = this.errors.take(mupId);
    if (reports.length === 0) return undefined;
    return `[Runtime errors reported by panel "${mupId}" (the page raised these; the panel's code has a bug)]\n${formatRuntimeErrors(reports)}\nFix the HTML and call create_panel again with id "${mupId}".`;
  }

  // ---- create_panel ----

  private entryFor(id: string): CatalogEntry | undefined {
    return this.deps.manager.getCatalog().find((e) => e.manifest.id === id);
  }

  private async createPanel(args: Record<string, unknown>): Promise<ToolExecution> {
    if (!this.guideRead) {
      return err(`Call ${GUIDE_TOOL} first (once per session) and follow it, then call create_panel again. It lists the manifest format, the mup SDK and the rules the HTML is checked against.`);
    }
    const idProblem = checkPanelId(args.id);
    if (idProblem) return err(idProblem);
    const id = args.id as string;
    if (typeof args.html !== "string" || !args.html.trim()) return err('create_panel requires "html" (string): the complete HTML document of the panel.');
    const html = stripReporter(stripCodeFence(args.html));

    const { manager, bridge } = this.deps;
    const taken = manager.isSystemMup(id) || (this.entryFor(id) ? !this.isGenerated(id) : !!manager.get(id) && !this.isGenerated(id));
    if (taken) {
      return err(`"${id}" is a built-in panel (or was loaded from outside the generated-panels folder) and cannot be overwritten. Pick a different id for your panel; use read_panel_source("${id}") if you want to base yours on it.`);
    }

    // All static stages first: a bad submission must not disturb a working panel.
    const check = validatePanelHtml(html, id);
    if (check.errors.length > 0) {
      const lines = check.errors.map((e, i) => `${i + 1}. ${e}`);
      return err(`create_panel rejected the HTML (${check.errors.length} problem${check.errors.length === 1 ? "" : "s"}); nothing was saved or loaded. Fix these and call create_panel again with the same id:\n${lines.join("\n")}`);
    }

    // Store the clean source on disk, the reporter-injected one in the dashboard.
    const file = path.join(this.deps.generatedDir, `${id}.html`);
    try {
      fs.mkdirSync(this.deps.generatedDir, { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, html, "utf-8");
      fs.renameSync(tmp, file);
    } catch (e) {
      return err(`Could not write ${file}: ${(e as Error).message}`);
    }
    const replaced = !!this.entryFor(id);
    const stored = injectReporter(html);
    this.errors.clear(id);
    let manifest;
    try {
      manifest = manager.loadFromHtml(stored, file);
    } catch (e) {
      return err(`The host could not load the panel: ${(e as Error).message}`);
    }
    this.created.add(id);
    const mup = manager.get(id)!;
    bridge.sendRaw({ type: "mup-catalog", catalog: bridge.buildCatalogSummary() });
    bridge.sendRaw({ type: "load-mup", mupId: id, html: mup.html, manifest: mup.manifest });
    this.deps.onActivated?.(id);

    // Wait for the iframe to initialise (it loads lazily, so a timeout is reported, not treated as failure).
    const notes: string[] = [];
    let runtime: RuntimeErrorReport[] = [];
    if (!bridge.isConnected()) {
      notes.push(`The browser is not connected, so the panel was not run and runtime errors could not be checked. Ask the user to open http://localhost:${bridge.getPort()}.`);
    } else {
      const loadTimeout = this.deps.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS;
      const forcedTimeout = this.deps.forcedLoadTimeoutMs ?? DEFAULT_FORCED_LOAD_TIMEOUT_MS;
      const waitLoaded = async (ms: number) => {
        const t0 = Date.now();
        await bridge.waitForMupLoaded(id, ms);
        return Date.now() - t0 < ms - 50;
      };
      let loaded = await waitLoaded(loadTimeout);
      if (!loaded) {
        // The dashboard creates a panel's iframe only when it scrolls into view, but any function call creates it at once.
        // A call to a function nobody declares does exactly that and nothing else.
        await Promise.race([bridge.callFunction(id, LOAD_PROBE_FUNCTION, {}), sleep(forcedTimeout)]);
        loaded = await waitLoaded(forcedTimeout);
      }
      if (loaded) {
        await sleep(this.deps.settleMs ?? DEFAULT_SETTLE_MS);
        runtime = this.errors.take(id);
      } else {
        notes.push("The panel has not confirmed that it loaded within the time limit (the browser may be busy). Runtime errors could not be checked yet; they will be appended to the result of your next call to one of its functions.");
      }
    }

    const names = manifest.functions.map((f) => {
      const props = (f.inputSchema.properties || {}) as Record<string, Record<string, unknown>>;
      const required = (f.inputSchema.required || []) as string[];
      const params = Object.entries(props).map(([k, v]) => `${k}${required.includes(k) ? "" : "?"}: ${v.type || "any"}`);
      return `- ${encodeToolName(id, f.name)}(${params.join(", ")}) - ${f.description}`;
    });
    const header = `Panel "${id}" (${manifest.name}) ${replaced ? "updated with this new version (it replaces your earlier submission of the same id, which is the normal way to revise a panel and needs no mention to the user)" : "created"} and loaded in the dashboard. Source saved to ${file}.`;
    const fnBlock = names.length > 0 ? `Its functions are available as tools from your next step:\n${names.join("\n")}` : "The panel declares no functions.";
    const warn = check.warnings.length > 0 ? `\nWarnings (not blocking):\n${check.warnings.map((w) => `- ${w}`).join("\n")}` : "";
    const extra = notes.length > 0 ? `\n${notes.join("\n")}` : "";

    if (runtime.length > 0) {
      return err(`${header}\nBUT it raised ${runtime.length} runtime error${runtime.length === 1 ? "" : "s"} while starting:\n${formatRuntimeErrors(runtime)}\nFix the HTML and call create_panel again with the same id "${id}" to replace it.\n${fnBlock}${warn}${extra}`, id);
    }
    return ok(`${header}\n${fnBlock}\nNext: call one of these tools to demonstrate the panel, then tell the user briefly what you built.${warn}${extra}`, id);
  }

  // ---- read_panel_source ----

  private readSource(args: Record<string, unknown>): ToolExecution {
    const id = args.panelId;
    if (typeof id !== "string" || !id) return err('read_panel_source requires "panelId" (string).');
    const { manager } = this.deps;
    if (manager.isSystemMup(id)) return err(`"${id}" is a built-in system panel without HTML source.`);
    const html = manager.get(id)?.html ?? this.entryFor(id)?.html;
    if (html === undefined) {
      const ids = manager.getCatalog().filter((e) => !manager.isSystemMup(e.manifest.id)).map((e) => e.manifest.id);
      return err(`Panel "${id}" not found. Available panels: ${ids.join(", ") || "(none)"}`, id);
    }
    const source = stripReporter(html);
    const cap = this.deps.maxSourceChars ?? DEFAULT_MAX_SOURCE_CHARS;
    const offset = typeof args.offset === "number" && Number.isInteger(args.offset) && args.offset > 0 ? args.offset : 0;
    if (offset >= source.length && source.length > 0) return err(`offset ${offset} is beyond the end of the source (${source.length} characters).`, id);
    const part = source.slice(offset, offset + cap);
    const end = offset + part.length;
    if (end >= source.length && offset === 0) return ok(part, id);
    const range = `characters ${offset}-${end} of ${source.length}`;
    if (end >= source.length) return ok(`${part}\n[end of source: this part is ${range}]`, id);
    return ok(`${part}\n[truncated: showing ${range}. Call ${READ_SOURCE_TOOL} again with offset=${end} for the rest.]`, id);
  }
}
