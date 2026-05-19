#!/usr/bin/env node

import * as fs from "node:fs";
import * as path from "node:path";
import * as net from "node:net";
import { exec } from "node:child_process";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { bundleHtml } from "./bundler.js";
import { parseManifest } from "./manifest.js";
import { watchTarget } from "./watcher.js";
import { UiBridge } from "./bridge.js";
import { ChannelNotifier } from "./channel.js";
import type { LoadedMup, MupManifest } from "./types.js";

const DEFAULT_PORT = 3210;
const PORT_SCAN_RANGE = 20;
const BROWSER_OPEN_DELAY_MS = 3000;

// ---- Utilities ----

function openBrowser(url: string): void {
  const cmd =
    process.platform === "win32"
      ? `start "" "${url}"`
      : process.platform === "darwin"
        ? `open "${url}"`
        : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

async function findAvailablePort(startPort: number): Promise<number> {
  for (let port = startPort; port < startPort + PORT_SCAN_RANGE; port++) {
    const available = await new Promise<boolean>((resolve) => {
      const server = net.createServer();
      server.once("error", () => resolve(false));
      server.once("listening", () => {
        server.close();
        resolve(true);
      });
      server.listen(port);
    });
    if (available) return port;
  }
  return startPort;
}

// ---- CLI ----

interface CliConfig {
  target: string | null;
  port: number;
  noOpen: boolean;
}

function printHelp(): void {
  console.error(`
mup-mini — Focused MCP server for one MUP (scaffolding for iterative development)

Usage:
  mup-mini [mup-file.html | mup-directory/]

If no target is given, the server starts empty. Use the "load" tool to load a
MUP at runtime.

Options:
  --port <port>     UI port (default: ${DEFAULT_PORT})
  --no-open         Don't auto-open the browser
  -h, --help        Show this help
`);
}

function parseCliArgs(): CliConfig {
  const args = process.argv.slice(2);
  let target: string | null = null;
  let port = DEFAULT_PORT;
  let noOpen = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--port" && args[i + 1]) {
      port = parseInt(args[++i], 10);
    } else if (arg === "--no-open") {
      noOpen = true;
    } else if (arg === "-h" || arg === "--help") {
      printHelp();
      process.exit(0);
    } else if (!arg.startsWith("--") && !target) {
      target = path.resolve(arg);
    }
  }

  return { target, port, noOpen };
}

// ---- MUP Loading ----

interface LoadResult {
  mup: LoadedMup;
  /** Path passed to watcher (directory for dir-MUP, file otherwise). */
  watchPath: string;
  /** Path to index.html (for dir-MUP) or the file itself. */
  htmlPath: string;
}

function loadMup(target: string): LoadResult {
  if (!fs.existsSync(target)) {
    throw new Error(`Target not found: ${target}`);
  }
  const stat = fs.statSync(target);
  let htmlPath: string;
  let html: string;
  let watchPath: string;
  if (stat.isDirectory()) {
    htmlPath = path.join(target, "index.html");
    if (!fs.existsSync(htmlPath)) {
      throw new Error(`No index.html in directory: ${target}`);
    }
    html = bundleHtml(htmlPath);
    watchPath = target;
  } else {
    htmlPath = target;
    html = fs.readFileSync(htmlPath, "utf-8");
    watchPath = target;
  }
  const manifest = parseManifest(html, htmlPath);
  return {
    mup: { manifest, html, filePath: htmlPath },
    watchPath,
    htmlPath,
  };
}

// ---- Tool Description ----

function buildToolDescription(manifest: MupManifest, filePath: string): string {
  const lines = [
    `MUP Mini: ${manifest.name} v${manifest.version}`,
    `File: ${filePath}`,
    ``,
    `Call: { "functionName": "...", "functionArgs": { ... } }`,
    ``,
    `Functions:`,
  ];
  if (manifest.functions.length === 0) {
    lines.push(`  (none declared in manifest)`);
  } else {
    for (const fn of manifest.functions) {
      const props = (fn.inputSchema.properties || {}) as Record<
        string,
        Record<string, unknown>
      >;
      const required = (fn.inputSchema.required || []) as string[];
      const params = Object.entries(props).map(
        ([k, v]) => `${k}${required.includes(k) ? "" : "?"}: ${v.type || "any"}`,
      );
      lines.push(`  - ${fn.name}(${params.join(", ")}) — ${fn.description}`);
    }
  }
  return lines.join("\n");
}

// ---- Main ----

const INSTRUCTIONS = [
  `mup-mini: a single MUP loaded for focused, iterative development.`,
  ``,
  `Tools:`,
  `  - mup    Call a function on the currently focused MUP: { "functionName": "<fn>", "functionArgs": { ... } }`,
  `  - load   Switch the focused MUP: { "path": "/absolute/path/to/mup.html | mup-dir/" }`,
  ``,
  `Channel events from the focused MUP arrive as:`,
  `  <channel source="mup" mup_id="..." mup_name="..." action="...">summary</channel>`,
  ``,
  `Only functions declared in the active MUP's manifest are callable; see the "mup" tool description for the current list.`,
].join("\n");

async function main(): Promise<void> {
  const { target: initialTarget, port: requestedPort, noOpen } = parseCliArgs();

  const port = await findAvailablePort(requestedPort);
  const bridge = new UiBridge(port);
  await bridge.start();

  // ---- Tool description cache ----
  let cachedToolDesc: string | null = null;
  const invalidateToolDesc = () => {
    cachedToolDesc = null;
  };
  const getToolDesc = () => {
    const cur = bridge.getMup();
    if (!cur) return "MUP Mini: (no MUP loaded — use the \"load\" tool to load one)";
    if (cachedToolDesc) return cachedToolDesc;
    cachedToolDesc = buildToolDescription(cur.manifest, cur.filePath);
    return cachedToolDesc;
  };

  // ---- Active target + watcher (swap on `load` tool call) ----
  let activeTarget: string | null = null;
  let stopActiveWatcher: (() => void) | null = null;

  function activate(target: string): LoadResult {
    const loaded = loadMup(target);
    bridge.setMup(loaded.mup);
    invalidateToolDesc();
    // Stop previous watcher (if any) only after the new one is ready to bind
    const myTarget = target;
    const newStop = watchTarget(loaded.watchPath, () => {
      // Defensive: ignore stale callbacks after switch
      if (activeTarget !== myTarget) return;
      try {
        const next = loadMup(myTarget);
        bridge.setMup(next.mup);
        invalidateToolDesc();
        console.error(
          `[mup-mini] Hot-reloaded: ${next.mup.manifest.name} (${next.mup.manifest.id})`,
        );
      } catch (err) {
        console.error(`[mup-mini] Reload error: ${(err as Error).message}`);
      }
    });
    if (stopActiveWatcher) stopActiveWatcher();
    stopActiveWatcher = newStop;
    activeTarget = myTarget;
    console.error(
      `[mup-mini] Activated: ${loaded.mup.manifest.name} (${loaded.mup.manifest.id}) from ${loaded.htmlPath}`,
    );
    return loaded;
  }

  // Initial activation (if CLI target was provided)
  if (initialTarget) {
    try {
      activate(initialTarget);
    } catch (err) {
      console.error(`[mup-mini] Failed to load initial MUP: ${(err as Error).message}`);
      console.error(`[mup-mini] Continuing without a MUP — use the "load" tool to load one.`);
    }
  } else {
    console.error(`[mup-mini] No initial MUP. Use the "load" tool to load one.`);
  }

  // ---- MCP Server ----
  const server = new Server(
    { name: "mup-mini", version: "0.1.0" },
    {
      capabilities: {
        tools: {},
        experimental: { "claude/channel": {} },
      },
      instructions: INSTRUCTIONS,
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "mup",
        description: getToolDesc(),
        inputSchema: {
          type: "object" as const,
          properties: {
            functionName: {
              type: "string",
              description: "Name of a function declared in the MUP manifest.",
            },
            functionArgs: {
              type: "object",
              description: "Arguments object for the function.",
            },
          },
          required: ["functionName"],
        },
      },
      {
        name: "load",
        description:
          "Load a different MUP into the focused panel. Pass an absolute path to a .html file, or to a directory containing index.html. Replaces the currently focused MUP; the browser updates and hot-reload tracks the new file.",
        inputSchema: {
          type: "object" as const,
          properties: {
            path: {
              type: "string",
              description: "Absolute path to a .html file or a directory containing index.html.",
            },
          },
          required: ["path"],
        },
      },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const args = (request.params.arguments || {}) as Record<string, unknown>;

    // ---- load tool ----
    if (toolName === "load") {
      const rawPath = args.path;
      if (typeof rawPath !== "string" || !rawPath) {
        return {
          content: [{ type: "text", text: "Missing required field: path (string)." }],
          isError: true,
        };
      }
      const resolved = path.resolve(rawPath);
      try {
        const loaded = activate(resolved);
        const fnCount = loaded.mup.manifest.functions.length;
        return {
          content: [
            {
              type: "text",
              text:
                `Loaded: ${loaded.mup.manifest.name} v${loaded.mup.manifest.version} (id: ${loaded.mup.manifest.id})\n` +
                `File: ${loaded.htmlPath}\n` +
                `Functions: ${fnCount} declared. Use the "mup" tool description for signatures.`,
            },
          ],
        };
      } catch (err) {
        return {
          content: [
            { type: "text", text: `Load failed: ${(err as Error).message}` },
          ],
          isError: true,
        };
      }
    }

    // ---- mup tool (call function on current MUP) ----
    const functionName = args.functionName as string | undefined;
    const rawArgs = args.functionArgs;
    const functionArgs: Record<string, unknown> =
      typeof rawArgs === "string"
        ? (JSON.parse(rawArgs) as Record<string, unknown>)
        : ((rawArgs as Record<string, unknown> | undefined) ?? {});

    if (!functionName) {
      return {
        content: [{ type: "text", text: "Missing required field: functionName" }],
        isError: true,
      };
    }

    const cur = bridge.getMup();
    if (!cur) {
      return {
        content: [{ type: "text", text: "No MUP loaded. Use the \"load\" tool to load one first." }],
        isError: true,
      };
    }

    const fn = cur.manifest.functions.find((f) => f.name === functionName);
    if (!fn) {
      const available =
        cur.manifest.functions.map((f) => f.name).join(", ") || "(none)";
      return {
        content: [
          {
            type: "text",
            text: `Function "${functionName}" not declared in manifest. Available: ${available}`,
          },
        ],
        isError: true,
      };
    }

    const result = await bridge.callFunction(cur.manifest.id, functionName, functionArgs);
    return { content: result.content, isError: result.isError };
  });

  // ---- Channel notifications ----
  const notifier = new ChannelNotifier(async (n) => {
    await server.notification({
      method: "notifications/claude/channel",
      params: { content: n.content, meta: n.meta },
    });
  });

  bridge.onInteraction((mupId, action, summary) => {
    const cur = bridge.getMup();
    if (!cur || cur.manifest.id !== mupId) return;
    notifier.notifyInteraction(cur.manifest, action, summary);
  });

  bridge.onState((mupId, summary) => {
    const cur = bridge.getMup();
    if (!cur || cur.manifest.id !== mupId) return;
    notifier.notifyInteraction(cur.manifest, "state", summary);
  });

  bridge.onEvent((mupId, event) => {
    const cur = bridge.getMup();
    if (!cur || cur.manifest.id !== mupId) return;
    notifier.notifyInteraction(cur.manifest, `event:${event}`, event);
  });

  // ---- Auto-open browser ----
  if (!noOpen) {
    setTimeout(() => {
      if (!bridge.isConnected()) openBrowser(`http://localhost:${port}`);
    }, BROWSER_OPEN_DELAY_MS);
  }

  // ---- Lifecycle ----
  const shutdown = () => {
    if (stopActiveWatcher) stopActiveWatcher();
    notifier.clear();
    bridge.stop().finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  // ---- Start MCP transport ----
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const cur = bridge.getMup();
  console.error(
    `[mup-mini] MCP server running (stdio). UI on port ${port}. ` +
      (cur ? `Focused on: ${cur.manifest.name}` : `No MUP loaded — use the "load" tool.`),
  );
}

main().catch((err) => {
  console.error("[mup-mini] Fatal:", err);
  process.exit(1);
});
