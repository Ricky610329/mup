#!/usr/bin/env node
// Dev tool: run natural-language tasks through the real agent host with a real model, in headless Chrome,
// and measure what happened. Each run starts a fresh host in a fresh working directory.
//
//   node scripts/agent-tasks.mjs --tasks tasks.json --out <dir> [--runs 3] [--only id,id] [--record]
//
// tasks.json: [{ "id": "slides", "prompts": ["first message", "second message"],
//                "files": [{ "from": "C:/abs/or/relative-to-tasks-file.pdf", "to": ".mup/mup-pdf-reader/paper.pdf" }],
//                "expect": ["text the final reply should contain"], "timeoutS": 180 }]
//
// Options:
//   --tasks <file>     Task list (required).
//   --out <dir>        Where results.json, screenshots and recordings go (required; keep it outside the repo).
//   --runs <n>         Repetitions per task (default 1).
//   --only <ids>       Comma-separated task ids to run.
//   --record           Also save an .mp4 of each run (needs ffmpeg on PATH). Video only: there is no audio.
//   --provider <name>  Passed to the host (default: whatever .env selects).
//   --builder          Enable panel generation (the host's --generated-dir), for tasks that ask for a new panel.
//   --viewport <WxH>   Browser window (default 1600x1000).
//   --port <n>         First port to use (default 3520; the next one is used for Chrome).
//
// The host reads the repo's .env by itself, so real model calls cost money. Requires a built mup-mcp-server.
// A run counts as clean when the turn ended without error or step cap and no tool call failed.

import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOST = path.join(REPO, "mup-mcp-server", "dist", "agent", "main.js");
const require = createRequire(path.join(REPO, "mup-mcp-server", "package.json"));
const WebSocket = require("ws");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const o = { tasks: null, out: null, runs: 1, only: null, record: false, provider: null, builder: false, viewport: [1600, 1000], port: 3520 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--tasks") o.tasks = path.resolve(argv[++i]);
    else if (a === "--out") o.out = path.resolve(argv[++i]);
    else if (a === "--runs") o.runs = Number(argv[++i]);
    else if (a === "--only") o.only = new Set(argv[++i].split(","));
    else if (a === "--record") o.record = true;
    else if (a === "--provider") o.provider = argv[++i];
    else if (a === "--builder") o.builder = true;
    else if (a === "--viewport") o.viewport = argv[++i].split("x").map(Number);
    else if (a === "--port") o.port = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.tasks || !o.out) throw new Error("--tasks <file> and --out <dir> are required");
  return o;
}

function findChrome() {
  const found = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find((p) => fs.existsSync(p));
  if (!found) throw new Error("Chrome not found. Set CHROME_PATH.");
  return found;
}

const readTrace = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf-8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

async function runOnce(task, runIndex, opts) {
  const tag = `${task.id}-${runIndex + 1}`;
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "mup-task-"));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mup-task-chrome-"));
  const traceFile = path.join(workdir, "trace.jsonl");
  for (const f of task.files ?? []) {
    const from = path.isAbsolute(f.from) ? f.from : path.resolve(path.dirname(opts.tasks), f.from);
    const to = path.join(workdir, f.to);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }

  const hostArgs = [HOST, "--mups-dir", path.join(REPO, "mups"), "--no-open", "--port", String(opts.port)];
  if (opts.provider) hostArgs.push("--provider", opts.provider);
  if (opts.builder) hostArgs.push("--generated-dir", path.join(workdir, "generated"));
  const hostLog = [];
  const host = spawn(process.execPath, hostArgs, { cwd: workdir, env: { ...process.env, MUP_AGENT_TRACE: traceFile }, stdio: ["ignore", "pipe", "pipe"] });
  host.stdout.on("data", (d) => hostLog.push(String(d)));
  host.stderr.on("data", (d) => hostLog.push(String(d)));
  let hostExit = null;
  host.on("exit", (code) => { hostExit = code; });

  const cdpPort = opts.port + 1;
  let chrome = null;
  const result = { id: task.id, run: runIndex + 1, clean: false, turns: [], toolCalls: 0, toolErrors: [], panels: [], reply: "", expectMet: null, model: null, pageErrors: [] };
  const frames = [];

  try {
    await sleep(2500);
    if (hostExit !== null) throw new Error(`host exited early (${hostExit}): ${hostLog.join("").slice(0, 400)}`);
    result.model = (hostLog.join("").match(/\(model ([^)]+)\)/) || [])[1] ?? null;

    chrome = spawn(findChrome(), ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", "--autoplay-policy=no-user-gesture-required",
      "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--window-size=${opts.viewport[0]},${opts.viewport[1]}`,
      `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, `http://127.0.0.1:${opts.port}/`], { stdio: "ignore" });

    let target;
    for (let i = 0; i < 60 && !target; i++) {
      await sleep(300);
      try { target = (await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()).find((t) => t.type === "page" && t.url.includes(`:${opts.port}`)); } catch {}
    }
    if (!target) throw new Error("could not attach to the browser page");
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
    let seq = 0; const pending = new Map();
    const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
    ws.on("message", (raw) => {
      const m = JSON.parse(raw);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
      if (m.method === "Runtime.exceptionThrown") result.pageErrors.push(String(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300));
      if (m.method === "Page.screencastFrame") {
        frames.push({ t: m.params.metadata.timestamp, data: m.params.data });
        void send("Page.screencastFrameAck", { sessionId: m.params.sessionId });
      }
    });
    const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
    await send("Runtime.enable"); await send("Page.enable");
    // Headless Chrome reports reduced motion, which would turn the panels' highlight animations into static marks.
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });

    for (let i = 0; i < 60; i++) { if (await evaluate("typeof chatSendText === 'function' && !!document.querySelector('#chatInput')")) break; await sleep(300); }
    await sleep(600);
    if (opts.record) await send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 1 });

    const timeoutMs = (task.timeoutS ?? 180) * 1000;
    for (const [pi, prompt] of task.prompts.entries()) {
      const sentAt = Date.now();
      await evaluate(`chatSendText(${JSON.stringify(prompt)})`);
      let ended = null;
      while (Date.now() - sentAt < timeoutMs) {
        await sleep(400);
        const ends = readTrace(traceFile).filter((r) => r.type === "turn-end");
        if (ends.length > pi) { ended = ends[pi]; break; }
        if (hostExit !== null) break;
      }
      const trace = readTrace(traceFile);
      const firstTool = trace.find((r) => r.type === "tool" && r.t >= sentAt);
      result.turns.push({ prompt, seconds: ended ? +((ended.t - sentAt) / 1000).toFixed(1) : null, firstToolSeconds: firstTool ? +((firstTool.t - firstTool.ms - sentAt) / 1000).toFixed(1) : null,
        iterations: ended?.iterations ?? null, hitCap: ended?.hitCap ?? null, error: ended ? ended.error : "timed out waiting for the turn to end" });
      if (!ended) break;
      await sleep(1200);
    }

    await sleep(task.settleMs ?? 1500);
    const trace = readTrace(traceFile);
    result.toolCalls = trace.filter((r) => r.type === "tool").length;
    result.toolErrors = trace.filter((r) => r.type === "tool-error").map((r) => ({ tool: r.tool, args: r.args, error: r.error }));
    result.tools = trace.filter((r) => r.type === "tool").map((r) => (r.fn ? `${r.mupId}.${r.fn}` : r.tool));
    result.panels = (await evaluate("JSON.stringify([...document.querySelectorAll('.grid-stack-item')].map(e=>e.getAttribute('gs-id')||e.id||e.dataset.mupId).filter(Boolean))").then((s) => JSON.parse(s || "[]")).catch(() => []));
    const msgs = JSON.parse((await evaluate("JSON.stringify(chatMessages.map(m=>({role:m.role,text:String(m.text)})))")) || "[]");
    result.reply = msgs.filter((m) => m.role !== "user").map((m) => m.text).join("\n---\n").slice(0, 1500);
    if (task.expect) result.expectMet = task.expect.every((e) => result.reply.includes(e));
    const allEnded = result.turns.length === task.prompts.length && result.turns.every((t) => t.seconds !== null && !t.error && !t.hitCap);
    result.clean = allEnded && result.toolErrors.length === 0 && result.pageErrors.length === 0 && result.expectMet !== false;

    const shot = await send("Page.captureScreenshot", { format: "png" });
    if (shot.result?.data) { result.screenshot = path.join(opts.out, `${tag}.png`); fs.writeFileSync(result.screenshot, Buffer.from(shot.result.data, "base64")); }
    if (opts.record) { await send("Page.stopScreencast"); await sleep(300); result.video = writeVideo(frames, path.join(opts.out, `${tag}.mp4`)); }
    ws.close();
  } catch (err) {
    result.error = String(err.message ?? err);
  } finally {
    try { chrome?.kill(); } catch {}
    try { host.kill(); } catch {}
    await sleep(600);
    fs.writeFileSync(path.join(opts.out, `${tag}.host.log`), hostLog.join(""));
    try { fs.copyFileSync(traceFile, path.join(opts.out, `${tag}.trace.jsonl`)); } catch {}
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }
  return result;
}

/** Frames arrive only when the page changes, so each one is shown until the next arrives. */
function writeVideo(frames, outFile) {
  if (frames.length < 2) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mup-frames-"));
  const lines = [];
  frames.forEach((f, i) => {
    const name = `f${String(i).padStart(5, "0")}.jpg`;
    fs.writeFileSync(path.join(dir, name), Buffer.from(f.data, "base64"));
    const duration = i + 1 < frames.length ? Math.max(0.01, frames[i + 1].t - f.t) : 1.5;
    lines.push(`file '${name}'`, `duration ${duration.toFixed(3)}`);
  });
  lines.push(`file 'f${String(frames.length - 1).padStart(5, "0")}.jpg'`);
  fs.writeFileSync(path.join(dir, "list.txt"), lines.join("\n"));
  const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", "list.txt", "-vf", "fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", outFile], { cwd: dir, encoding: "utf-8" });
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  if (r.status !== 0) { console.log(`ffmpeg failed: ${(r.stderr || r.error?.message || "").slice(0, 300)}`); return null; }
  return outFile;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(HOST)) throw new Error("mup-mcp-server/dist is missing. Run `npm run build --prefix mup-mcp-server` first.");
  fs.mkdirSync(opts.out, { recursive: true });
  const tasks = JSON.parse(fs.readFileSync(opts.tasks, "utf-8")).filter((t) => !opts.only || opts.only.has(t.id));
  const results = [];
  for (const task of tasks) {
    for (let r = 0; r < opts.runs; r++) {
      const res = await runOnce(task, r, opts);
      results.push(res);
      const secs = res.turns.map((t) => (t.seconds ?? "timeout")).join("+");
      console.log(`${res.clean ? "CLEAN " : "ISSUE "} ${task.id} #${r + 1}: ${secs}s, ${res.toolCalls} tool calls, ${res.toolErrors.length} tool errors${res.expectMet === false ? ", expectation not met" : ""}${res.error ? `, ${res.error}` : ""}`);
      for (const e of res.toolErrors.slice(0, 4)) console.log(`        ${e.tool}: ${e.error.slice(0, 220)}`);
      fs.writeFileSync(path.join(opts.out, "results.json"), JSON.stringify(results, null, 2));
    }
  }
  const clean = results.filter((r) => r.clean).length;
  console.log(`\n${clean}/${results.length} runs clean. Results: ${path.join(opts.out, "results.json")}`);
}

main().catch((e) => { console.log(`agent-tasks fatal: ${e.message}`); process.exit(1); });
