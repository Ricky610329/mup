import * as http from "node:http";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import { EventEmitter } from "node:events";
import { isLocalRequest } from "./access.js";
import type {
  FunctionResult,
  BrowserMessage,
  ServerMessage,
  LoadedMup,
} from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const FUNCTION_CALL_TIMEOUT_MS = 30_000;
const HEARTBEAT_INTERVAL_MS = 30_000;
const WS_MAX_PAYLOAD = 10 * 1024 * 1024;

interface PendingCall {
  resolve: (result: FunctionResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

export type InteractionListener = (
  mupId: string,
  action: string,
  summary: string,
  data?: unknown,
) => void;

export type StateListener = (
  mupId: string,
  summary: string,
  data?: unknown,
) => void;

export type EventListener = (
  mupId: string,
  event: string,
  data?: unknown,
) => void;

/**
 * Minimal WebSocket bridge for a single focused MUP.
 *
 * Responsibilities:
 *  - Serve ui/index.html over HTTP
 *  - Accept one WebSocket client at a time
 *  - Hold the current loaded MUP and (re)send it on `ready` / `setMup`
 *  - Round-trip `call` ↔ `result` via pendingCalls
 *  - Emit `interaction` events to listeners
 */
export class UiBridge extends EventEmitter {
  private httpServer: http.Server;
  private wss: WebSocketServer;
  private ws: WebSocket | null = null;
  private pendingCalls = new Map<string, PendingCall>();
  private callIdCounter = 0;
  private connectionEpoch = 0;
  private port: number;
  private current: LoadedMup | null = null;
  private pingInterval: ReturnType<typeof setInterval> | null = null;
  private isAlive = false;

  constructor(port: number) {
    super();
    this.port = port;

    this.httpServer = http.createServer((req, res) => this.handleHttp(req, res));
    this.wss = new WebSocketServer({
      server: this.httpServer,
      maxPayload: WS_MAX_PAYLOAD,
      verifyClient: ({ req }: { req: http.IncomingMessage }) => isLocalRequest(req, this.port),
    });

    this.wss.on("error", error => console.error("[mup] WebSocket server error:", error.message));

    this.wss.on("connection", (ws) => {
      this.connectionEpoch++;
      this.cancelPendingCalls("Browser reconnected — previous call cancelled");
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        console.error("[mup-mini] New connection replacing existing one");
        this.ws.close(4001, "Replaced by new connection");
      }

      this.ws = ws;
      this.isAlive = true;
      this.startHeartbeat();
      console.error("[mup-mini] Browser connected");

      ws.on("pong", () => {
        if (this.ws === ws) this.isAlive = true;
      });

      ws.on("error", (error) => console.error("[mup] WebSocket error:", error.message));

      ws.on("message", (data) => {
        if (this.ws !== ws) return;
        try {
          const msg = JSON.parse(data.toString()) as BrowserMessage;
          this.handleBrowserMessage(msg);
        } catch (e) {
          console.error("[mup-mini] Invalid message from browser:", e);
        }
      });

      ws.on("close", () => {
        // Closing a replaced client must not clear the active connection.
        if (this.ws !== ws) return;
        this.stopHeartbeat();
        console.error("[mup-mini] Browser disconnected");
        this.ws = null;
        this.cancelPendingCalls("Browser disconnected");
      });
    });
  }

  async start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.httpServer.once("error", reject);
      this.httpServer.listen(this.port, "127.0.0.1", () => {
        this.httpServer.removeListener("error", reject);
        this.port = (this.httpServer.address() as import("node:net").AddressInfo).port;
        console.error(`[mup-mini] UI: http://localhost:${this.port}`);
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    this.stopHeartbeat();
    this.cancelPendingCalls("Server shutting down");
    if (this.ws) {
      this.ws.terminate();
      this.ws = null;
    }
    for (const client of this.wss.clients) client.terminate();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
    this.httpServer.closeAllConnections();
    await new Promise<void>((resolve) => this.httpServer.close(() => resolve()));
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  getPort(): number {
    return this.port;
  }

  /** Set (or replace) the focused MUP. Pushes load-mup to client if connected. */
  setMup(mup: LoadedMup): void {
    this.cancelPendingCalls("MUP reloaded — previous call cancelled");
    this.current = mup;
    if (this.isConnected()) {
      this.sendRaw({
        type: "load-mup",
        mupId: mup.manifest.id,
        html: mup.html,
        manifest: mup.manifest,
      });
    }
  }

  getMup(): LoadedMup | null {
    return this.current;
  }

  onInteraction(listener: InteractionListener): void {
    this.on("interaction", listener);
  }

  onState(listener: StateListener): void {
    this.on("state", listener);
  }

  onEvent(listener: EventListener): void {
    this.on("event", listener);
  }

  /** Send a function call to the browser and await its result. */
  async callFunction(
    mupId: string,
    functionName: string,
    args: Record<string, unknown>,
  ): Promise<FunctionResult> {
    if (!this.isConnected()) {
      return {
        content: [
          {
            type: "text",
            text: `MUP UI is not connected. Open http://localhost:${this.port} in a browser.`,
          },
        ],
        isError: true,
      };
    }

    const callId = `c${this.connectionEpoch}_${++this.callIdCounter}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingCalls.delete(callId);
        resolve({
          content: [
            { type: "text", text: `Function call timed out (${FUNCTION_CALL_TIMEOUT_MS}ms)` },
          ],
          isError: true,
        });
      }, FUNCTION_CALL_TIMEOUT_MS);

      this.pendingCalls.set(callId, { resolve, timer });
      this.sendRaw({ type: "call", callId, mupId, fn: functionName, args });
    });
  }

  // ---- internals ----

  private sendRaw(msg: ServerMessage): void {
    if (this.isConnected()) {
      this.ws!.send(JSON.stringify(msg));
    }
  }

  private handleBrowserMessage(msg: BrowserMessage): void {
    switch (msg.type) {
      case "ready":
        if (this.current) {
          this.sendRaw({
            type: "load-mup",
            mupId: this.current.manifest.id,
            html: this.current.html,
            manifest: this.current.manifest,
          });
        }
        break;
      case "mup-loaded":
        this.emit("mup-loaded", msg.mupId);
        break;
      case "result": {
        const pending = this.pendingCalls.get(msg.callId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingCalls.delete(msg.callId);
          pending.resolve(msg.result);
        }
        break;
      }
      case "interaction":
        this.emit("interaction", msg.mupId, msg.action, msg.summary, msg.data);
        break;
      case "state":
        this.emit("state", msg.mupId, msg.summary, msg.data);
        break;
      case "event":
        this.emit("event", msg.mupId, msg.event, msg.data);
        break;
    }
  }

  private cancelPendingCalls(reason: string): void {
    for (const [id, pending] of this.pendingCalls) {
      clearTimeout(pending.timer);
      pending.resolve({
        content: [{ type: "text", text: reason }],
        isError: true,
      });
      this.pendingCalls.delete(id);
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.isAlive = true;
    this.pingInterval = setInterval(() => {
      if (!this.ws) {
        this.stopHeartbeat();
        return;
      }
      if (!this.isAlive) {
        console.error("[mup-mini] Heartbeat timeout — terminating stale connection");
        this.ws.terminate();
        return;
      }
      this.isAlive = false;
      this.ws.ping();
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  // ---- HTTP ----

  private handleHttp(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (!isLocalRequest(req, this.port)) { res.writeHead(403); res.end("Forbidden"); return; }
    res.setHeader("X-Content-Type-Options", "nosniff");
    const url = (req.url || "/").split("?")[0];
    const filePath = url === "/" ? "index.html" : url.replace(/^\//, "");

    if (filePath.includes("..") || path.isAbsolute(filePath)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    const fullPath = path.join(__dirname, "..", "ui", filePath);
    try {
      const content = fs.readFileSync(fullPath);
      const ext = path.extname(fullPath).toLowerCase();
      const contentType =
        ext === ".html"
          ? "text/html; charset=utf-8"
          : ext === ".js"
            ? "application/javascript; charset=utf-8"
            : ext === ".css"
              ? "text/css; charset=utf-8"
              : "application/octet-stream";
      res.writeHead(200, { "Content-Type": contentType, "Cache-Control": "no-cache" });
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  }
}
