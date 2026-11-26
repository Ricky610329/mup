#!/usr/bin/env node
// Dev tool: load MUP panels through the real host bridge in headless Chrome,
// call their functions, capture a screenshot, and report page errors.
//
//   node scripts/panel-shot.mjs --panel mup-slides --calls calls.json --out shot.png
//
// Options:
//   --panel <mupId>      Panel to load (repeatable). The first one is the screenshot target.
//   --mups-dir <dir>     Where to scan for panels (default: <repo>/mups). Repeatable.
//   --calls <file.json>  Array of { "mup": id, "fn": name, "args": {...}, "waitMs": n }. "mup" defaults to the first panel.
//   --grid <WxH>         Size of the target panel in grid cells (default 4x3; one cell is ~260px).
//   --viewport <WxH>     Browser viewport in px (default 1600x1000).
//   --out <file.png>     Screenshot path (default: panel-shot.png in the current directory).
//   --full               Capture the whole dashboard instead of only the target panel.
//   --settle <ms>        Extra wait before the screenshot (default 800).
//   --workdir <dir>      Host working directory (panel file workspaces live here). Default: a new temp dir.
//   --port <n>           Bridge port (default 3350).
//
// Requires `npm run build` in mup-mcp-server first. Chrome path: $CHROME_PATH or the usual install locations.
// Exit code 0 only if every panel loaded, no call returned isError, and the page logged no errors.

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(REPO, "mup-mcp-server", "dist");
const require = createRequire(path.join(REPO, "mup-mcp-server", "package.json"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const o = { panels: [], mupsDirs: [], calls: null, grid: [4, 3], viewport: [1600, 1000], out: "panel-shot.png", full: false, settle: 800, workdir: null, port: 3350 };
  const pair = (v) => v.split("x").map(Number);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--panel") o.panels.push(argv[++i]);
    else if (a === "--mups-dir") o.mupsDirs.push(path.resolve(argv[++i]));
    else if (a === "--calls") o.calls = path.resolve(argv[++i]);
    else if (a === "--grid") o.grid = pair(argv[++i]);
    else if (a === "--viewport") o.viewport = pair(argv[++i]);
    else if (a === "--out") o.out = argv[++i];
    else if (a === "--full") o.full = true;
    else if (a === "--settle") o.settle = Number(argv[++i]);
    else if (a === "--workdir") o.workdir = path.resolve(argv[++i]);
    else if (a === "--port") o.port = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (o.panels.length === 0) throw new Error("--panel <mupId> is required");
  if (o.mupsDirs.length === 0) o.mupsDirs.push(path.join(REPO, "mups"));
  o.out = path.resolve(o.out);
  return o;
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error("Chrome not found. Set CHROME_PATH.");
  return found;
}

const short = (v) => JSON.stringify(v, (_, x) => (typeof x === "string" && x.length > 300 ? `${x.slice(0, 300)}…(${x.length} chars)` : x));

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(path.join(DIST, "bridge.js"))) throw new Error("mup-mcp-server/dist is missing. Run `npm run build --prefix mup-mcp-server` first.");

  const workdir = opts.workdir ?? fs.mkdtempSync(path.join(os.tmpdir(), "mup-shot-"));
  fs.mkdirSync(workdir, { recursive: true });
  process.chdir(workdir);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mup-shot-chrome-"));

  const imp = (f) => import(pathToFileURL(path.join(DIST, f)).href);
  const { MupManager } = await imp("manager.js");
  const { UiBridge } = await imp("bridge.js");
  const { scanHtmlFiles } = await imp("scanner.js");
  const WebSocket = require("ws");

  const realError = console.error;
  console.error = () => {}; // host modules log progress to stderr; keep our report readable
  const manager = new MupManager();
  for (const dir of opts.mupsDirs) for (const f of scanHtmlFiles(dir)) { try { manager.scanFile(f); } catch (e) { console.log(`scan failed: ${f}: ${e.message}`); } }

  const bridge = new UiBridge(manager, opts.port);
  await bridge.start();
  const cdpPort = opts.port + 1000;
  const chrome = spawn(findChrome(), [
    "--headless=new", "--mute-audio", "--disable-gpu", "--no-first-run", "--hide-scrollbars",
    "--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
    `--window-size=${opts.viewport[0]},${opts.viewport[1]}`, `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`,
    `http://127.0.0.1:${opts.port}/`,
  ], { stdio: "ignore" });

  let failed = false;
  const pageErrors = [];
  const cleanup = async () => {
    try { chrome.kill(); } catch {}
    await sleep(400);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
    console.error = realError;
  };

  try {
    // --- CDP ---
    let target;
    for (let i = 0; i < 60 && !target; i++) {
      await sleep(300);
      try { target = (await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()).find((t) => t.type === "page" && t.url.includes(`:${opts.port}`)); } catch {}
    }
    if (!target) throw new Error("Could not attach to the browser page");
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
    let seq = 0; const pending = new Map();
    ws.on("message", (raw) => {
      const m = JSON.parse(raw);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
      if (m.method === "Runtime.exceptionThrown") pageErrors.push(`exception: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
      if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") pageErrors.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}`);
      if (m.method === "Log.entryAdded" && m.params.entry.level === "error") pageErrors.push(`log: ${m.params.entry.text} ${m.params.entry.url ?? ""}`);
    });
    const cdp = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression) => (await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
    await cdp("Runtime.enable"); await cdp("Log.enable"); await cdp("Page.enable");

    if (!bridge.isConnected()) await new Promise((res) => { const t = setTimeout(res, 20000); bridge.typedOnce("browser-ready", () => { clearTimeout(t); res(); }); });
    await sleep(500);

    // --- Load panels ---
    for (const id of opts.panels) {
      const mup = manager.activate(id);
      if (!mup) { console.log(`load ${id}: NOT FOUND (known: ${manager.getCatalog().map((e) => e.manifest.id).join(", ")})`); failed = true; continue; }
      const loaded = new Promise((res) => {
        const t = setTimeout(() => res(false), 20000);
        bridge.typedOn("mup-loaded", (lid) => { if (lid === id) { clearTimeout(t); res(true); } });
      });
      bridge.sendRaw({ type: "load-mup", mupId: id, html: mup.html, manifest: mup.manifest });
      const ok = await loaded;
      console.log(`load ${id}: ${ok ? "ok" : "TIMEOUT"}`);
      if (!ok) failed = true;
    }
    const targetId = opts.panels[0];
    bridge.sendRaw({ type: "set-layout", layout: [{ id: targetId, x: 0, y: 0, w: opts.grid[0], h: opts.grid[1] }] });
    await sleep(600);

    // --- Calls ---
    bridge.typedOn("interaction", (id, action, summary) => console.log(`  [interaction] ${id} ${action}: ${String(summary).slice(0, 160)}`));
    bridge.typedOn("mup-event", (id, event) => console.log(`  [event] ${id} ${event}`));
    const calls = opts.calls ? JSON.parse(fs.readFileSync(opts.calls, "utf-8")) : [];
    for (const c of calls) {
      const mupId = c.mup ?? targetId;
      const t0 = Date.now();
      try {
        const r = await bridge.callFunction(mupId, c.fn, c.args ?? {});
        if (r?.isError) failed = true;
        console.log(`call ${mupId}.${c.fn} ${r?.isError ? "ERROR" : "ok"} ${Date.now() - t0}ms ${short(r?.content)}`);
      } catch (e) { failed = true; console.log(`call ${mupId}.${c.fn} THREW ${e.message}`); }
      if (c.waitMs) await sleep(c.waitMs);
    }
    await sleep(opts.settle);

    // --- Screenshot ---
    let clip;
    if (!opts.full) {
      const rect = await evaluate(`(() => { const id = ${JSON.stringify(targetId)};
        const el = [...document.querySelectorAll('.grid-stack-item')].find(e => e.getAttribute('gs-id') === id || e.id === id || e.dataset.mupId === id);
        if (!el) return null; el.scrollIntoView({ block: 'start' }); const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
      if (rect && rect.width > 0) clip = { ...rect, scale: 1 };
      else console.log("warning: target panel element not found; capturing the full page");
    }
    const shot = await cdp("Page.captureScreenshot", { format: "png", ...(clip ? { clip } : {}) });
    if (shot.result?.data) { fs.mkdirSync(path.dirname(opts.out), { recursive: true }); fs.writeFileSync(opts.out, Buffer.from(shot.result.data, "base64")); console.log(`screenshot: ${opts.out}`); }
    else { failed = true; console.log(`screenshot failed: ${short(shot.error ?? shot)}`); }
    ws.close();
  } catch (e) {
    failed = true;
    console.log(`panel-shot error: ${e.message}`);
  }

  if (pageErrors.length > 0) { failed = true; console.log(`page errors (${pageErrors.length}):`); for (const e of [...new Set(pageErrors)].slice(0, 20)) console.log(`  ${e.slice(0, 400)}`); }
  else console.log("page errors: none");
  console.log(`workdir: ${workdir}`);
  await cleanup();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.log(`panel-shot fatal: ${e.message}`); process.exit(1); });
