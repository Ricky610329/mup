#!/usr/bin/env node

// Standalone agent host: talks to the Anthropic or OpenAI API directly and chats in the dashboard's Chat panel.
// No MCP client involved. (The MCP entry point is ../index.ts and is unchanged.)

import * as fs from "node:fs";
import * as path from "node:path";
import * as net from "node:net";
import { exec } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MupManager } from "../manager.js";
import { UiBridge } from "../bridge.js";
import { WorkspaceManager } from "../workspace.js";
import { CONFIG } from "../config.js";
import { scanHtmlFiles, buildFolderTree } from "../scanner.js";
import type { FolderTreeNode, FunctionResult, SendLoadMupFn, ServerMessage } from "../types.js";
import { Agent, type TurnInput } from "./agent.js";
import { PanelAuthoring, adoptGeneratedPanels } from "./authoring.js";
import { ToolHost, DEFAULT_MAX_RESULT_CHARS } from "./tools.js";
import { buildSystemPrompt, workspaceView } from "./prompt.js";
import { defaultEnvFiles, loadEnvFiles } from "./env.js";
import { createProvider, resolveProviderName, StartupError } from "./providers/index.js";
import { runChunks, splitForSpeech } from "./speech.js";
import { registerVoiceActions } from "./voice.js";
import { routeInteraction, InteractionBatcher, userActionsEnabled } from "./routing.js";
import { ImmediateActions } from "./immediate.js";

const TAG = "[mup-agent]";
const log = (message: string) => console.error(`${TAG} ${message}`);

// ---- CLI ----

export interface AgentCliConfig {
  mupsDirs: string[];
  /** Folder for panels the model writes (<id>.html). Enables get_panel_authoring_guide / create_panel / read_panel_source. */
  generatedDir?: string;
  port: number;
  provider?: string;
  /** Model id for this run; wins over ANTHROPIC_MODEL / OPENAI_MODEL. */
  model?: string;
  /** Reasoning effort for this run (Anthropic); wins over ANTHROPIC_EFFORT. */
  effort?: string;
  noOpen: boolean;
  noEnvFile: boolean;
  help: boolean;
}

export function parseAgentArgs(argv: string[]): AgentCliConfig {
  const config: AgentCliConfig = { mupsDirs: [], port: CONFIG.defaultPort, noOpen: false, noEnvFile: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new StartupError(`${arg} requires a value.`);
      return v;
    };
    if (arg === "--mups-dir") config.mupsDirs.push(path.resolve(value()));
    else if (arg === "--generated-dir") config.generatedDir = path.resolve(value());
    else if (arg === "--port") {
      config.port = Number(value());
      if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new StartupError("--port must be an integer between 1 and 65535.");
    } else if (arg === "--provider") config.provider = value();
    else if (arg === "--model") config.model = value();
    else if (arg === "--effort") config.effort = value();
    else if (arg === "--no-open") config.noOpen = true;
    else if (arg === "--no-env-file") config.noEnvFile = true;
    else if (arg === "--help" || arg === "-h") config.help = true;
    else throw new StartupError(`Unknown argument: ${arg}`);
  }
  return config;
}

const HELP = `
mup-agent — standalone MUP agent host (no MCP client needed)

Usage:
  mup-agent [options]

Options:
  --mups-dir <dir>     Load all .html MUP panels from a directory (repeatable)
  --generated-dir <dir>  Let the model write new panels into <dir> (created on first use) and load the ones already there
  --port <port>        UI panel port (default: ${CONFIG.defaultPort})
  --provider <name>    anthropic | openai | fake (or set MUP_AGENT_PROVIDER)
  --model <id>         Model for this run (overrides ANTHROPIC_MODEL / OPENAI_MODEL)
  --effort <level>     Reasoning effort for this run: low | medium | high | xhigh | max (overrides ANTHROPIC_EFFORT)
  --no-open            Don't auto-open the browser
  --no-env-file        Don't read .env files (cwd, then repo root)
  -h, --help           Show this help

Environment (also read from .env): ANTHROPIC_API_KEY, ANTHROPIC_MODEL, OPENAI_API_KEY, OPENAI_MODEL, MUP_AGENT_PROVIDER
Limits of one run (the agent decides when it is done; these only stop one that goes on too long): MUP_AGENT_MAX_STEPS (default 100), MUP_AGENT_MAX_RUN_SECONDS (default 1200), MUP_AGENT_MAX_RUN_TOKENS (default 5000000)
MUP_AGENT_USER_ACTIONS=off: do not tell the model about the person's actions on panels (default on)
Voice (when OPENAI_API_KEY is set): OPENAI_TRANSCRIBE_MODEL, OPENAI_TTS_MODEL, OPENAI_TTS_VOICE, MUP_VOICE_LANGUAGE
`;

// ---- Utilities ----

export function isInsideDir(dir: string, file: string): boolean {
  const rel = path.relative(path.resolve(dir), path.resolve(file));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function openBrowser(url: string): void {
  const cmd = process.platform === "win32" ? `start "" "${url}"` : process.platform === "darwin" ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

async function findAvailablePort(startPort: number): Promise<number> {
  for (let port = startPort; port <= 65535 && port < startPort + CONFIG.portScanRange; port++) {
    const available = await new Promise<boolean>((resolve) => {
      const server = net.createServer();
      server.once("error", () => resolve(false));
      server.once("listening", () => { server.close(() => resolve(true)); });
      server.listen(port, "127.0.0.1");
    });
    if (available) return port;
  }
  throw new StartupError(`No available port starting at ${startPort}`);
}

// ---- Browser events (the same wiring the MCP entry does, minus hot reload and folder switching) ----

function setupBrowserEvents(bridge: UiBridge, manager: MupManager, ws: WorkspaceManager, sendLoadMup: SendLoadMupFn, hostInfo: Extract<ServerMessage, { type: "host-info" }>): void {
  bridge.typedOn("browser-ready", () => {
    bridge.sendRaw(hostInfo);
    ws.sendRestoredState(bridge);
  });

  bridge.typedOn("activate-mup", (mupId) => {
    const mup = manager.activate(mupId);
    if (mup) { sendLoadMup(mupId, mup); ws.markMetadataDirty(); log(`Activated: ${mup.manifest.name}`); }
  });

  bridge.typedOn("deactivate-mup", (mupId) => {
    manager.deactivate(mupId);
    ws.onMupDeactivated(mupId);
    log(`Deactivated: ${mupId}`);
  });

  bridge.typedOn("new-instance", (baseMupId, customName) => {
    const mup = manager.activateInstance(baseMupId);
    if (mup) {
      if (customName) { mup.manifest.name = customName; ws.customNames[mup.manifest.id] = customName; }
      sendLoadMup(mup.manifest.id, mup); ws.markMetadataDirty();
      log(`New instance: ${mup.manifest.name} (${mup.manifest.id})`);
    }
  });

  bridge.typedOn("load-folder", (mups) => {
    for (const { html, fileName } of mups) {
      try { manager.scanFromHtml(html, fileName); }
      catch (err: unknown) { log(`Skipping ${fileName}: ${(err as Error).message}`); }
    }
    bridge.sendRaw({ type: "mup-catalog", catalog: bridge.buildCatalogSummary() });
  });

  bridge.typedOn("register-and-activate", (mupId, html, fileName) => {
    try {
      const manifest = manager.parseManifest(html, fileName);
      manifest.id = mupId;
      if (!manager.getCatalog().find((e) => e.manifest.id === mupId)) manager.loadFromHtml(html, fileName);
      else manager.activate(mupId);
      const mup = manager.get(mupId);
      if (mup) { sendLoadMup(mupId, mup); ws.markMetadataDirty(); log(`Registered + activated: ${manifest.name}`); }
    } catch (err: unknown) { log(`Failed to register: ${(err as Error).message}`); }
  });

  bridge.typedOn("save-grid-layout", (layout) => { if (Array.isArray(layout)) { ws.gridLayout = layout; ws.markMetadataDirty(); } });
  bridge.typedOn("rename-mup", (mupId, newName) => { if (mupId && newName) { ws.customNames[mupId] = newName; ws.markMetadataDirty(); log(`Renamed: ${mupId} -> ${newName}`); } });
  bridge.typedOn("browser-disconnected", () => { ws.flushSave(); log("Saved on disconnect"); });
  bridge.typedOn("flush-save", () => { ws.flushSave(); bridge.sendRaw({ type: "auto-saved" }); });
  bridge.typedOn("rename-workspace", (name) => { ws.name = name; ws.markMetadataDirty(); });
}

// ---- Main ----

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const cli = parseAgentArgs(argv);
  if (cli.help) { console.error(HELP); return; }

  if (!cli.noEnvFile) {
    const loaded = loadEnvFiles(defaultEnvFiles());
    if (loaded.files.length > 0) log(`Loaded ${loaded.applied.length} variable(s) from: ${loaded.files.join(", ")}`);
  }
  const providerName = resolveProviderName(cli.provider, process.env);
  // --model and --effort apply to this run only, on top of whatever .env sets.
  const providerEnv: NodeJS.ProcessEnv = { ...process.env };
  if (cli.model) providerEnv[providerName === "openai" ? "OPENAI_MODEL" : "ANTHROPIC_MODEL"] = cli.model;
  if (cli.effort) providerEnv.ANTHROPIC_EFFORT = cli.effort;
  const provider = createProvider(providerName, providerEnv);

  const mupFiles: string[] = [];
  const mupsDirs: string[] = [];
  for (const dir of cli.mupsDirs) {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { log(`Directory not found (skipped): ${dir}`); continue; }
    mupFiles.push(...scanHtmlFiles(dir));
    mupsDirs.push(dir);
  }
  // Generated panels are scanned first so a same-id built-in from --mups-dir wins if the two ever collide.
  if (cli.generatedDir && fs.existsSync(cli.generatedDir) && fs.statSync(cli.generatedDir).isDirectory()) {
    mupFiles.unshift(...scanHtmlFiles(cli.generatedDir));
  }
  const workspaceRoot = path.resolve(process.cwd());
  if (mupsDirs.length === 0) {
    const savedPath = WorkspaceManager.getSavedMupsPath(workspaceRoot);
    if (savedPath && fs.existsSync(savedPath)) {
      mupFiles.push(...scanHtmlFiles(savedPath));
      mupsDirs.push(savedPath);
      log(`Restored MUP source: ${savedPath}`);
    } else {
      log("No MUP source configured. Pass --mups-dir <dir>.");
    }
  }

  // --- Manager ---
  const manager = new MupManager();

  // Built-in Chat system MUP, identical to the MCP entry.
  // NOTE: Chat functions are implemented in ui/chat.js (handleChatFunctionCall).
  manager.registerSystemMup({
    protocol: "mup/2026-03-17",
    id: "mup-chat",
    name: "對話",
    version: "1.0.0",
    description: "Chat with the LLM. User types messages, LLM responds via sendMessage. Supports markdown rendering in assistant messages.",
    functions: [
      { name: "sendMessage", description: "Send a message to display in the chat as the assistant. Supports markdown formatting.", inputSchema: { type: "object", properties: { text: { type: "string", description: "Message text to display (supports markdown)" }, notice: { type: "boolean", description: "Show it as a quiet notice line instead of a message from the assistant (host use)." } }, required: ["text"] } },
      { name: "getHistory", description: "Get the full chat message history for the current session", inputSchema: { type: "object", properties: {} } },
      { name: "clearHistory", description: "Archive current messages and clear the chat", inputSchema: { type: "object", properties: {} } },
      { name: "resume", description: "Resume the most recent archived chat session, restoring its messages to the display", inputSchema: { type: "object", properties: {} } },
      { name: "listHistory", description: "List archived chat sessions with date, preview, and message count", inputSchema: { type: "object", properties: {} } },
      { name: "loadSession", description: "Load a specific archived chat session by its ID", inputSchema: { type: "object", properties: { id: { type: "string", description: "The session ID to load" } }, required: ["id"] } },
    ],
    notifications: { level: "immediate", overridable: false },
  });

  for (const file of mupFiles) {
    try { const m = manager.scanFile(file); log(`Scanned: ${m.name} (${m.id})`); }
    catch (err: unknown) { log(`Skip ${file}: ${(err as Error).message}`); }
  }

  // Give panels that survived a restart the same runtime-error reporter as freshly created ones (before workspace restore).
  if (cli.generatedDir) {
    const adopted = adoptGeneratedPanels(manager, cli.generatedDir);
    if (adopted > 0) log(`Generated panels loaded from ${cli.generatedDir}: ${adopted}`);
  }

  const serverFolderTree: FolderTreeNode[] = [];
  for (const dir of mupsDirs) serverFolderTree.push(...buildFolderTree(dir, manager));

  const port = await findAvailablePort(cli.port);

  // --- Workspace: restore BEFORE the bridge starts (avoid a race with reconnecting browsers) ---
  const ws = new WorkspaceManager(manager, workspaceRoot);
  if (mupsDirs.length > 0) ws.mupsPath = mupsDirs[0];
  const restored = ws.restoreFromDisk();
  if (restored.length > 0) log(`Restored: ${restored.join(", ")}`);

  const bridge = new UiBridge(manager, port);
  bridge.folderTree = serverFolderTree;
  bridge.folderPath = mupsDirs.length > 0 ? mupsDirs[0] : "";
  await bridge.start();
  ws.setBridge(bridge);

  const sendLoadMup: SendLoadMupFn = (_mupId, mup) => {
    bridge.sendRaw({ type: "load-mup", mupId: mup.manifest.id, html: mup.html, manifest: mup.manifest });
  };
  // The library drawer tells AI-written panels apart from built-in ones: mark catalog entries that live in the generated folder.
  if (cli.generatedDir) {
    const generatedDir = cli.generatedDir;
    const baseSummary = bridge.buildCatalogSummary.bind(bridge);
    bridge.buildCatalogSummary = () => {
      const files = new Map(manager.getCatalog().map((e) => [e.manifest.id, e.filePath]));
      return baseSummary().map((c) => {
        const file = files.get(c.id);
        return file && isInsideDir(generatedDir, file) ? { ...c, generated: true } : c;
      });
    };
  }
  // Speech for the Voice panel through the OpenAI API (host side only); without OPENAI_API_KEY the panel uses the browser.
  registerVoiceActions(bridge, process.env, log);
  setupBrowserEvents(bridge, manager, ws, sendLoadMup, { type: "host-info", mode: "agent", provider: provider.name, model: provider.model, authoring: !!cli.generatedDir });

  function gracefulShutdown() { ws.flushSave(); log("Saved on shutdown"); process.exit(0); }
  process.on("SIGINT", gracefulShutdown);
  process.on("SIGTERM", gracefulShutdown);
  setInterval(() => ws.autoSave(), CONFIG.autoSaveIntervalMs);

  // --- Agent ---
  const maxResultChars = Number(process.env.MUP_AGENT_MAX_RESULT_CHARS);
  const authoring = cli.generatedDir
    ? new PanelAuthoring({ manager, bridge, generatedDir: cli.generatedDir, onActivated: () => ws.markMetadataDirty(), log })
    : undefined;
  const toolHost = new ToolHost({
    manager, bridge, authoring,
    onActivated: () => ws.markMetadataDirty(),
    onCall: (mupId, fn, args, text) => { ws.addCallHistory(mupId, fn, args, text); ws.markMetadataDirty(); },
    maxResultChars: Number.isFinite(maxResultChars) && maxResultChars > 0 ? maxResultChars : DEFAULT_MAX_RESULT_CHARS,
  });
  // Optional JSONL trace of turns and tool calls (MUP_AGENT_TRACE=<file>), used by scripts/agent-tasks.mjs to measure runs.
  const tracePath = process.env.MUP_AGENT_TRACE?.trim();
  const trace = (record: Record<string, unknown>) => {
    if (!tracePath) return;
    try { fs.appendFileSync(tracePath, JSON.stringify({ t: Date.now(), ...record }) + "\n"); }
    catch (err) { log(`Trace write failed: ${(err as Error).message}`); }
  };
  // With tracing on, failed tool calls are recorded with their arguments and error text so a run can be diagnosed afterwards.
  type ToolCallArg = Parameters<typeof toolHost.execute>[0];
  const tools = !tracePath ? toolHost : {
    buildTools: () => toolHost.buildTools(),
    describe: (call: ToolCallArg) => toolHost.describe(call),
    execute: async (call: ToolCallArg) => {
      const result = await toolHost.execute(call);
      if (result.isError) {
        const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join(" ");
        trace({ type: "tool-error", tool: call.name, args: JSON.stringify(call.args).slice(0, 600), error: text.slice(0, 800) });
      }
      return result;
    },
  };
  // notifications.immediate: actions a panel lists start a turn on their own, whatever the panel's level is.
  const immediate = new ImmediateActions(manager);
  const echoGrace = Number(process.env.MUP_AGENT_ECHO_GRACE_MS);
  // Safety limits of one run (the agent decides when it is done; these only stop one that goes on far too long). Defaults in agent.ts.
  const limit = (name: string, scale = 1): number | undefined => {
    const n = Number(process.env[name]);
    return process.env[name]?.trim() && Number.isFinite(n) && n > 0 ? n * scale : undefined;
  };
  // What the model keeps per conversation outside the agent: what the authoring tools showed it, and the per-MUP record of calls.
  // (batcher is created below; the callbacks only run later.)
  const session = {
    save: () => ({ authoring: authoring?.saveSession(), callHistory: ws.callHistory }),
    restore: (state: unknown) => {
      const s = state as { authoring?: unknown; callHistory?: typeof ws.callHistory } | undefined;
      authoring?.restoreSession(s?.authoring);
      ws.callHistory = s?.callHistory ?? Object.create(null);
      batcher.clear();
    },
  };
  const userActions = userActionsEnabled();
  if (!userActions) log("MUP_AGENT_USER_ACTIONS=off: the person's actions on panels are not delivered to the model");
  const agent = new Agent({
    provider, tools, manager, immediate, session, userActions,
    workspace: () => workspaceView(manager),
    echoGraceMs: process.env.MUP_AGENT_ECHO_GRACE_MS?.trim() && Number.isFinite(echoGrace) && echoGrace >= 0 ? echoGrace : undefined,
    maxIterations: limit("MUP_AGENT_MAX_STEPS"),
    maxRunMs: limit("MUP_AGENT_MAX_RUN_SECONDS", 1000),
    maxRunTokens: limit("MUP_AGENT_MAX_RUN_TOKENS"),
    systemPrompt: () => buildSystemPrompt(manager, { authoring: !!authoring }), log,
  });

  // While the host speaks, the microphone may hear it: the Voice panel's interactions must not start a new turn.
  // (sendMessage causes no chat interaction, and a user message typed meanwhile must never be dropped.)
  let hostCallMupId: string | null = null;
  // `notice`: a quiet line in the chat (the person stopped the run, a limit was reached), not the model speaking.
  const toChat = async (text: string, notice = false) => {
    const r = await bridge.callFunction("mup-chat", "sendMessage", notice ? { text, notice: true } : { text });
    if (r.isError) log(`Could not deliver chat message: ${r.content.map((c) => c.text ?? "").join(" ")}`);
  };
  // One reply is split into short chunks. The next chunk is requested while the current one plays (the panel prepares and queues it),
  // so there is no gap of synthesis time between chunks. A panel call that comes back marked "interrupted" ends the reply.
  let speakCallsInFlight = 0;
  const wasInterrupted = (r: FunctionResult) => r.content.some((c) => c.type === "data" && (c.data as { interrupted?: unknown } | undefined)?.interrupted === true);
  const speak = async (text: string) => {
    const speakChunk = async (chunk: string): Promise<FunctionResult> => {
      hostCallMupId = "mup-voice";
      speakCallsInFlight++;
      try { return await bridge.callFunction("mup-voice", "speak", { text: chunk }); }
      finally { if (--speakCallsInFlight === 0) hostCallMupId = null; }
    };
    const chunks = splitForSpeech(text);
    log(`Voice reply: ${chunks.length} piece(s) of ${chunks.map((c) => c.length).join("+")} characters`);
    const { results } = await runChunks(chunks, speakChunk, {
      ahead: 1,
      stop: (r) => r.isError || wasInterrupted(r),
    });
    const failed = results.find((r) => r.isError);
    if (failed) log(`Could not speak (is the Voice panel open?): ${failed.content.map((c) => c.text ?? "").join(" ")}`);
  };
  agent.hooks = {
    onTurnStart: (input) => {
      trace({ type: "turn-start", source: input.source, ...(input.trigger ? { panel: input.trigger.mupId, actions: input.trigger.events.map((e) => e.action) } : {}) });
      // A turn that a panel interaction started: tell the chat why the AI is about to speak.
      if (input.trigger) bridge.sendRaw({ type: "agent-trigger", ...input.trigger });
      bridge.sendRaw({ type: "thinking", active: true });
    },
    onText: async (text, { input, final }) => {
      // The text may have been streamed into a live bubble: tell the browser that this message replaces it.
      bridge.sendRaw({ type: "chat-commit" });
      await toChat(text);
      if (final && input.source === "voice") await speak(text);
      else if (!final) bridge.sendRaw({ type: "thinking", active: true }); // sendMessage renders below the indicator; put it back at the bottom
    },
    onTurnEnd: (_input, outcome) => {
      trace({ type: "turn-end", iterations: outcome.iterations, hitCap: outcome.hitCap, limit: outcome.limit ?? null, stopped: outcome.stopped ?? false, tokens: outcome.tokens ?? 0, error: outcome.error ?? null, texts: outcome.texts.length, notices: outcome.notices?.length ?? 0 });
      if (agent.queued === 0) bridge.sendRaw({ type: "thinking", active: false });
    },
    onNotice: async (text) => { trace({ type: "notice", text }); await toChat(text, true); },
    // Something the person did on a MUP reached a run that is going on: say so in the chat as for a turn that it started.
    onInjected: (input) => {
      trace({ type: "injected", panel: input.trigger?.mupId ?? null, actions: input.trigger?.events.map((e) => e.action) ?? [] });
      if (input.trigger) bridge.sendRaw({ type: "agent-trigger", ...input.trigger });
    },
    // What the AI is doing: tool calls, the long stretch where it writes a new panel, and the reply as it is typed.
    onToolActivity: (activity) => {
      if (activity.phase === "start" && activity.tool === "wait") trace({ type: "wait-start", seconds: activity.seconds ?? null });
      if (activity.phase === "end") trace({ type: "tool", tool: activity.tool, mupId: activity.mupId ?? null, fn: activity.fn ?? null, ok: activity.ok ?? null, ms: activity.ms ?? null, ...(activity.seconds !== undefined ? { seconds: activity.seconds } : {}) });
      bridge.sendRaw({ type: "agent-activity", ...activity });
    },
    onToolInput: ({ name, chars }) => { bridge.sendRaw({ type: "agent-compose", tool: name, chars }); },
    onTextDelta: (delta) => { bridge.sendRaw({ type: "chat-delta", text: delta }); },
    onTextDiscard: () => { bridge.sendRaw({ type: "chat-discard" }); },
  };

  // Runtime errors that generated panels report (the injected reporter uses mup.emitEvent) are consumed here,
  // never treated as user interactions.
  bridge.typedOn("mup-event", (mupId, event, data) => { toolHost.handlePanelEvent(mupId, event, data); });

  // --- Interactions that start a turn ---
  const submit = (input: TurnInput) => { void agent.submit(input); };
  // Rapid interactions from one panel become a single turn (same debounce as the MCP entry).
  const batcher = new InteractionBatcher({
    debounceMs: CONFIG.channelDebounceMs,
    submit,
    nameOf: (mupId) => ws.customNames[mupId] ?? manager.get(mupId)?.manifest.name ?? mupId,
  });

  bridge.typedOn("interaction", (mupId, action, summary, data) => {
    const route = routeInteraction({ mupId, action, summary, data }, {
      activeCallMupId: toolHost.activeCallMupId ?? hostCallMupId,
      level: manager.getNotificationLevel(mupId),
      immediateActions: immediate.of(mupId),
      recentCall: agent.echo.isEcho(mupId),
      userActions,
    });
    if (mupId !== "mup-chat") trace({ type: "interaction", mupId, action, route: route.type, level: manager.getNotificationLevel(mupId), echo: agent.echo.isEcho(mupId), running: agent.active });
    switch (route.type) {
      case "ignore": return;
      case "notice": void toChat(route.text); return;
      case "stop":
        if (agent.stop()) log("Run stopped by the person");
        return;
      case "session":
        // A new conversation, or another one from the history: the agent's context for the old one must not reach it.
        if (agent.switchConversation(route.id, route.messages)) {
          batcher.clear();
          log(`Conversation: ${route.id}`);
          if (!agent.busy) bridge.sendRaw({ type: "thinking", active: false });
        }
        return;
      case "turn":
        if (route.thinking) bridge.sendRaw({ type: "thinking", active: true });
        submit(route.input);
        return;
      case "panel":
        batcher.add(mupId, { action: route.action, summary: route.summary });
    }
  });

  // --- Browser auto-open ---
  if (!cli.noOpen) {
    const openTimer = setTimeout(() => { if (!bridge.isConnected()) openBrowser(`http://localhost:${port}`); }, CONFIG.browserOpenDelayMs);
    bridge.typedOnce("browser-connected", () => clearTimeout(openTimer));
  }

  log(`Agent host running with provider "${provider.name}" (model ${provider.model}). UI panel on port ${port}: http://localhost:${port}  ${manager.getCatalog().length} MUPs loaded. Workspace: ${workspaceRoot}`);
}

function isEntryPoint(): boolean {
  try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
}

if (isEntryPoint()) {
  main().catch((err) => {
    if (err instanceof StartupError) console.error(`${TAG} ${err.message}`);
    else console.error(`${TAG} Fatal:`, err);
    process.exit(1);
  });
}
