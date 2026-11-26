import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vm from "node:vm";
import { JSDOM, VirtualConsole } from "jsdom";
import { MupManager } from "../manager.js";
import type { FunctionResult } from "../types.js";
import { Agent, type ToolActivity, type TurnInput } from "../agent/agent.js";
import { ToolHost } from "../agent/tools.js";
import { buildSystemPrompt } from "../agent/prompt.js";
import { FakeProvider } from "../agent/providers/fake.js";
import { minimalExample, buildAuthoringGuide } from "../agent/guide.js";
import {
  validatePanelHtml, injectReporter, stripReporter, checkPanelId, sdkInsertLine, RUNTIME_ERROR_EVENT, REPORTER_ATTR,
} from "../agent/panel-html.js";
import { PanelAuthoring, adoptGeneratedPanels, RuntimeErrorLog, formatRuntimeErrors, LOAD_PROBE_FUNCTION } from "../agent/authoring.js";
import { CREATE_PANEL_TOOL, GUIDE_TOOL, READ_SOURCE_TOOL } from "../agent/names.js";
import type { Message } from "../agent/types.js";

// ---- Fixtures ----

const text = (r: { content: Array<{ type: string; text?: string }> }) => r.content.map((p) => p.text ?? "").join("\n");
const good = (id = "counter") => minimalExample(id);

/** Replace exactly one occurrence, failing the test if the fixture text changed. */
function mutate(html: string, from: string, to: string): string {
  assert.ok(html.includes(from), `fixture does not contain: ${from}`);
  return html.replace(from, to);
}

function builtinHtml(id: string): string {
  return `<html><head><script type="application/mup-manifest">${JSON.stringify({ id, name: "Timer", description: "A timer.", functions: [{ name: "start", description: "Start.", inputSchema: { type: "object", properties: {} } }] })}</script></head><body>timer</body></html>`;
}

interface Sent { type: string; mupId?: string }

function makeBridge(opts: { connected?: boolean; onSend?: (m: Sent) => void; onCall?: (mupId: string, fn: string) => void; result?: FunctionResult } = {}) {
  const sent: Sent[] = [];
  const calls: Array<{ mupId: string; fn: string; args: Record<string, unknown> }> = [];
  return {
    sent, calls,
    sendRaw: (m: Sent) => { sent.push(m); opts.onSend?.(m); },
    isConnected: () => opts.connected ?? true,
    getPort: () => 3333,
    buildCatalogSummary: () => [],
    waitForMupLoaded: async () => {},
    callFunction: async (mupId: string, fn: string, args: Record<string, unknown>): Promise<FunctionResult> => {
      calls.push({ mupId, fn, args });
      opts.onCall?.(mupId, fn);
      return opts.result ?? { content: [{ type: "text", text: `ok:${fn}` }], isError: false };
    },
  };
}

let dir: string;
let genDir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mup-authoring-"));
  genDir = path.join(dir, "mups-generated");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function setup(bridgeOpts: Parameters<typeof makeBridge>[0] = {}, authoringOpts: { settleMs?: number; graceMs?: number; maxSourceChars?: number; loadTimeoutMs?: number; forcedLoadTimeoutMs?: number } = {}) {
  const manager = new MupManager();
  manager.registerSystemMup({
    protocol: "mup/2026-03-17", id: "mup-chat", name: "Chat", version: "1.0.0", description: "chat",
    functions: [{ name: "sendMessage", description: "send", inputSchema: { type: "object", properties: {} } }],
    notifications: { level: "immediate", overridable: false },
  });
  manager.scanFromHtml(builtinHtml("mup-timer"), path.join(dir, "builtin", "timer.html"));
  const bridge = makeBridge(bridgeOpts);
  const activated: string[] = [];
  const authoring = new PanelAuthoring({
    manager, bridge: bridge as never, generatedDir: genDir, onActivated: (id) => activated.push(id),
    settleMs: 0, graceMs: 0, ...authoringOpts,
  });
  const tools = new ToolHost({ manager, bridge: bridge as never, authoring });
  return { manager, bridge, authoring, tools, activated };
}

const guideCall = { id: "g", name: GUIDE_TOOL, args: {} };
const create = (id: unknown, html: unknown, callId = "c") => ({ id: callId, name: CREATE_PANEL_TOOL, args: { id, html } as Record<string, unknown> });

// ---- The guide ----

describe("authoring guide", () => {
  const guide = buildAuthoringGuide();

  it("is compact and carries the contents the brief lists", () => {
    assert.ok(guide.split(/\s+/).length < 3700, `guide has ${guide.split(/\s+/).length} words`);
    for (const needle of [
      "strict JSON", "mup.registerFunction", "mup.onReady", "mup.onThemeChange", "mup.updateState", "mup.notifyInteraction",
      "isError", "mup-sdk.js", "230px", "localStorage", "prefix",
      // the design standard: tokens, type, shapes, the AI's mark and the do-not list
      "--surface-2:#F3F4F6", "--surface-3:#E7E9EC", "--ink:#17202C", "--mark:#FFD84A", "--line:#DADEE2", "--radius:6px", "--c1:#2C6E9B", "body.dark", "--surface:#1A2028",
      '"Segoe UI Variable Text"', '"Bahnschrift"', "tabular-nums", "13px", "40px", "30px", "inline SVG", "darkMode",
      "Traditional Chinese", "preferredWidth", "preferredHeight", "2x2", "never for the user's own actions", "version 3", "transient note",
      // real-time reactions
      "notifications.immediate", '"immediate": ["answer-submitted"]', "notifyInteraction('answer-submitted'",
    ]) assert.ok(guide.includes(needle), `guide misses: ${needle}`);
    for (const gone of ["Inter,", "#2563EB", "#DBEAFE", "#F8FAFC", "260x260", "accent soft", "--ok:", "--warn:", "--fam-", "--paper:", "border-bottom: 1px", "border-top: 1px", 'id="status"']) assert.ok(!guide.includes(gone), `guide still carries: ${gone}`);
  });

  it("states how a panel is sized (preferred size, grown once only without preferredHeight) and that visible text is Traditional Chinese by default", () => {
    assert.match(guide, /about 220px wide: a new panel gets its preferred size \(default 2x2 cells/);
    assert.match(guide, /Without preferredHeight, the dashboard grows the panel once/);
    assert.match(guide, /Traditional Chinese as written in Taiwan by default/);
    assert.ok(!/every panel starts in a 1x1 cell/.test(guide));
  });

  it("only mentions SDK members that exist in ui/mup-sdk.js", () => {
    const sdk = fs.readFileSync(new URL("../../ui/mup-sdk.js", import.meta.url), "utf8");
    for (const m of guide.matchAll(/\bmup\.([A-Za-z]+)\(/g)) {
      assert.ok(new RegExp(`\\b${m[1]}\\(`).test(sdk), `mup.${m[1]} is not in mup-sdk.js`);
    }
  });

  it("contains a complete example that passes every validation stage, with no warnings", () => {
    assert.ok(guide.includes(minimalExample("counter")));
    const v = validatePanelHtml(minimalExample("counter"), "counter");
    assert.deepEqual(v.errors, []);
    assert.deepEqual(v.warnings, []);
    assert.deepEqual(v.registered.sort(), ["getCount", "setCount"]);
  });
});

// ---- Validation stages ----

describe("validatePanelHtml", () => {
  const errorsOf = (html: string, id = "counter") => validatePanelHtml(html, id).errors;
  const one = (html: string, pattern: RegExp, id = "counter") => {
    const errors = errorsOf(html, id);
    assert.ok(errors.some((e) => pattern.test(e)), `expected an error matching ${pattern}, got:\n${errors.join("\n")}`);
    return errors;
  };

  it("stage 1: a missing manifest is reported with the tag to add", () => {
    one("<html><body>hi</body></html>", /No manifest found.*application\/mup-manifest/);
  });

  it("stage 1: invalid JSON reports the message, the document line and the strictness rule", () => {
    const html = mutate(good(), '"darkMode": true,', '"darkMode": true,\n  // a comment\n');
    const errors = one(html, /not valid JSON/);
    assert.match(errors[0], /position \d+/);
    assert.match(errors[0], /document line \d+, column \d+, near: "/);
    assert.match(errors[0], /no comments, no trailing commas/);
    // a trailing comma is located on the right line
    const trailing = mutate(good(), '"preferredHeight": 2 }', '"preferredHeight": 2, }');
    const line = trailing.split("\n").findIndex((l) => l.includes('"preferredHeight": 2, }')) + 1;
    assert.match(validatePanelHtml(trailing, "counter").errors[0], new RegExp(`document line ${line},`));
    // truncated JSON may carry no position, but is still reported as invalid JSON
    one('<script type="application/mup-manifest">{"name": "x"</script>', /not valid JSON/);
  });

  it("stage 2: validateManifest failures are reported", () => {
    one(mutate(good(), '"name": "setCount"', '"name": "getCount"'), /manifest was rejected: duplicate function getCount/);
    one(mutate(good(), '"name": "getCount"', '"name": "1bad"'), /manifest was rejected: invalid function name/);
    one(mutate(good(), '"name": "計數器",', '"name": "",'), /manifest was rejected: name must be a non-empty string/);
  });

  it("stage 2: fields the JSON schema requires but validateManifest does not", () => {
    one(mutate(good(), /"description": "A counter[^\n]*\n/.exec(good())![0], ""), /manifest\.description is required/);
    one(mutate(good(), '"description": "Return the current counter value.",', ""), /functions\[0\] \("getCount"\)\.description is required/);
    one(mutate(good(), '"inputSchema": { "type": "object", "properties": {} }', '"x": 1'), /functions\[0\] \("getCount"\)\.inputSchema is required/);
    one(mutate(good(), '"inputSchema": { "type": "object", "properties": {} }', '"inputSchema": { "type": "string" }'), /inputSchema\.type must be "object"/);
    one(mutate(good(), '"grid": { "minWidth": 1, "minHeight": 1,', '"grid": { "minWidth": 1,'), /grid\.minHeight is required when "grid" is present/);
    one(mutate(good(), '"grid": { "minWidth": 1, "minHeight": 1,', '"grid": { "minWidth": 1.5, "minHeight": 1,'), /grid\.minWidth must be an integer >= 0/);
    // grid is optional as a whole (the schema only requires its members when it is present)
    assert.deepEqual(errorsOf(mutate(good(), '  "grid": { "minWidth": 1, "minHeight": 1, "preferredWidth": 2, "preferredHeight": 2 },\n', "")), []);
  });

  it("stage 2: the manifest id must be present and equal the create_panel id", () => {
    one(mutate(good(), '"id": "counter",', ""), /manifest\.id is missing: add "id": "counter"/);
    one(good("other"), /manifest\.id is "other" but the create_panel id is "counter"/);
  });

  it("stage 3: a script syntax error is reported with the message and the document line", () => {
    const html = mutate(good(), "const el = document.getElementById('count');", "const el = (document.getElementById('count');");
    const line = html.split("\n").findIndex((l) => l.includes("const el = (")) + 1;
    const errors = one(html, /Inline script #1 has a syntax error at document line \d+: SyntaxError/);
    assert.match(errors[0], new RegExp(`document line ${line}:`));
    assert.match(errors[0], /line reads: const el = \(/);
    // a syntax error does not cascade into "never registered" complaints
    assert.equal(errors.length, 1, errors.join("\n"));
  });

  it("stage 3: scripts are compiled, never executed", () => {
    (globalThis as Record<string, unknown>).__panelRan = false;
    const html = mutate(good(), "let count = 0;", "globalThis.__panelRan = true; let count = 0;");
    assert.deepEqual(errorsOf(html), []);
    assert.equal((globalThis as Record<string, unknown>).__panelRan, false);
    delete (globalThis as Record<string, unknown>).__panelRan;
  });

  it('stage 3: type="module" scripts are rejected', () => {
    one(mutate(good(), "<script>\n  let count", '<script type="module">\n  let count'), /type="module".*not supported/);
  });

  it("stage 4: declared-but-unregistered and registered-but-undeclared names are both reported", () => {
    const html = mutate(good(), "registerFunction('getCount'", "registerFunction('getCnt'");
    const errors = errorsOf(html);
    assert.equal(errors.length, 2, errors.join("\n"));
    assert.match(errors[0], /Declared in the manifest but never registered: getCount\./);
    assert.match(errors[1], /Registered with mup\.registerFunction but not declared in the manifest: getCnt\./);
  });

  it("stage 4: names registered in a loop (as the built-in panels do) cannot be verified, so they only warn", () => {
    const looped = mutate(good(), "  mup.registerFunction('getCount',", "  for (const n of ['getCount']) mup.registerFunction(n, async () => ({ content: [{ type: 'text', text: 'x' }], isError: false }));\n  void ((x) => x)('getCount',");
    const v = validatePanelHtml(looped, "counter");
    assert.deepEqual(v.errors, []);
    assert.match(v.warnings.join("\n"), /no literal mup\.registerFunction\("name", \.\.\.\) call: getCount.*computed at runtime/);
    // a literal registration of an undeclared name is still an error
    assert.ok(errorsOf(mutate(looped, "mup.registerFunction('setCount'", "mup.registerFunction('setCnt'")).some((e) => /not declared in the manifest: setCnt/.test(e)));
  });

  it("stage 3: a script in <head> that uses mup is rejected (the SDK is injected just before </head>)", () => {
    const moved = good().replace(/<script>\n  let count[\s\S]*?<\/script>\n/, "").replace("</head>", (m) => `<script>mup.onReady(() => {});</script>\n${m}`);
    one(moved, /Inline script #1 \(document line \d+\) is inside <head> but uses "mup".*Move it to the end of <body>/);
    // a head script that does not touch mup is fine, and so is a body script after the markup
    assert.deepEqual(errorsOf(mutate(good(), "</head>", "<script>window.__x = 1;</script>\n</head>")), []);
  });

  it("stage 5: script src, the mup-sdk.js tag, link href, img src and CSS urls are rejected", () => {
    const withHead = (extra: string) => mutate(good(), "<style>", `${extra}\n<style>`);
    one(withHead('<script src="https://cdn.example.com/lib.js"></script>'), /<script src="https:\/\/cdn\.example\.com\/lib\.js">.*one self-contained file/);
    const sdk = errorsOf(withHead('<script src="mup-sdk.js"></script>'));
    assert.ok(sdk.some((e) => /Remove the <script src="mup-sdk\.js"> tag.*injects the global "mup"/.test(e)), sdk.join("\n"));
    one(withHead('<link rel="stylesheet" href="https://fonts.googleapis.com/css?family=Inter">'), /<link href="https:\/\/fonts\.googleapis\.com.*loads an external or separate file/);
    one(withHead('<link rel="stylesheet" href="style.css">'), /<link href="style\.css">/);
    one(mutate(good(), '<div class="stage">', '<img src="https://x.test/a.png"><div class="stage">'), /<img src="https:\/\/x\.test\/a\.png">/);
    one(mutate(good(), "<style>", "<style>@import url(https://fonts.example/x.css);"), /CSS reference "https:\/\/fonts\.example\/x\.css"/);
    one(mutate(good(), ".stage {", ".label { background: url('bg.png');"), /CSS reference "bg\.png"/);
    one(mutate(good(), "  let count = 0;", "  fetch('https://api.example.com/x');\n  let count = 0;"), /fetch\("https:\/\/api\.example\.com\/x"\) at document line \d+ reaches the network/);
  });

  it("stage 5: legitimate references are not flagged (svg namespace, data URIs, fragments, anchors, strings in scripts)", () => {
    const html = mutate(good(), '<div class="stage">', [
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><use href="#dot"/></svg>',
      '<img src="data:image/png;base64,AAAA">',
      '<a href="https://example.com/docs">docs</a>',
      '<div class="stage">',
    ].join(""));
    const withString = mutate(html, "  let count = 0;", "  const note = '<img src=\"https://example.com/x.png\"> and http://example.com';\n  const ns = document.createElementNS('http://www.w3.org/2000/svg', 'svg');\n  let count = 0;");
    assert.deepEqual(errorsOf(withString), []);
    assert.deepEqual(errorsOf(mutate(good(), ".stage {", ".label { background: url(data:image/svg+xml;base64,AAAA) no-repeat;")), []);
  });

  it("collects independent problems so one retry can fix them all", () => {
    let html = mutate(good(), "registerFunction('getCount'", "registerFunction('getCnt'");
    html = mutate(html, "<style>", '<script src="x.js"></script><style>');
    html = mutate(html, '"description": "Return the current counter value.",', "");
    assert.equal(errorsOf(html).length, 4, errorsOf(html).join("\n"));
  });

  it("warns, without failing, about localStorage without the id, missing notifyInteraction and body.dark without darkMode", () => {
    const base = mutate(good("zz-panel"), "  let count = 0;", "  localStorage.setItem('count', '0');\n  let count = 0;");
    assert.match(validatePanelHtml(base, "zz-panel").warnings.join("\n"), /localStorage.*prefix every key with the panel id/);
    assert.deepEqual(validatePanelHtml(mutate(base, "'count', '0'", "'zz-panel:count', '0'"), "zz-panel").warnings, []);
    const silent = good().replace(/mup\.notifyInteraction/g, "void");
    assert.match(validatePanelHtml(silent, "counter").warnings.join("\n"), /never calls mup\.notifyInteraction/);
    assert.match(validatePanelHtml(mutate(good(), '  "darkMode": true,\n', ""), "counter").warnings.join("\n"), /body\.dark but the manifest lacks "darkMode": true/);
    assert.match(validatePanelHtml(mutate(good(), '"description": "The new counter value, e.g. 7."', '"x": 1'), "counter").warnings.join("\n"), /no "description".*setCount\.value/);
  });

  it("rejects bad ids (slug rules, Windows device names) before anything touches a path", () => {
    assert.equal(checkPanelId("pomodoro-timer"), null);
    for (const bad of ["", "A", "a", "Upper", "9lives", "has space", "dot.dot", "under_score", "../escape", "a/b", "x".repeat(41), "con", "nul", "com1", undefined, 5]) {
      assert.ok(checkPanelId(bad), `expected ${JSON.stringify(bad)} to be rejected`);
    }
  });
});

// ---- Reporter injection (pure) ----

describe("runtime error reporter injection", () => {
  it("is idempotent, reversible, and does not move any line", () => {
    const html = good();
    const once = injectReporter(html);
    assert.equal(injectReporter(once), once);
    assert.equal(stripReporter(once), html);
    assert.equal(once.split("\n").length, html.split("\n").length);
    assert.ok(once.includes(REPORTER_ATTR));
    assert.equal((once.match(new RegExp(REPORTER_ATTR, "g")) ?? []).length, 1);
    // right after <head>, so it runs before the panel's own scripts
    assert.ok(once.indexOf(REPORTER_ATTR) < once.indexOf("application/mup-manifest"));
    assert.ok(once.indexOf(REPORTER_ATTR) < once.indexOf("<style>"));
  });

  it("falls back to <html>, the doctype, or the start when there is no <head>", () => {
    assert.match(injectReporter("<html><body>x</body></html>"), /^<html><script data-mup-host-reporter>/);
    assert.match(injectReporter("<!DOCTYPE html><body>x</body>"), /^<!DOCTYPE html><script data-mup-host-reporter>/);
    assert.match(injectReporter("<p>x</p>"), /^<script data-mup-host-reporter>.*<\/script><p>x<\/p>$/s);
    assert.ok(!/<header/i.test("") && injectReporter("<header>h</header>").startsWith("<script"), "<header> is not <head>");
  });

  it("is valid JavaScript on a single line that never contains a closing script tag", () => {
    const m = /<script data-mup-host-reporter>([\s\S]*?)<\/script>/.exec(injectReporter(good()))!;
    assert.ok(!m[1].includes("\n"));
    assert.ok(!m[1].includes("</script"));
    new vm.Script(m[1]); // compiles
    assert.ok(m[1].includes(RUNTIME_ERROR_EVENT));
    assert.ok(!m[1].includes("class MupSDK"), "the reporter must not contain the marker it uses to find the SDK");
  });

  it("computes the line after which the browser's SDK injection shifts the document, like app.js does", () => {
    assert.equal(sdkInsertLine("<html>\n<head>\n</head>\n<body></body></html>"), 3);
    assert.equal(sdkInsertLine("<html>\n<body class='a'>\nx</body></html>"), 2);
    assert.equal(sdkInsertLine("<p>x</p>"), 0);
  });

  it("reports a load-time error and an unhandled rejection through mup.emitEvent, once each", async () => {
    const html = mutate(good(), "  let count = 0;", "  boom();\n  boom();\n  let count = 0;");
    const injected = injectReporter(html).replace(REPORTER_ATTR + ">", `${REPORTER_ATTR}>`).replace(
      "<head>", "<head><script>const mup={_port:{},emitEvent(n,d){(window.__events=window.__events||[]).push([n,d])},registerFunction(){},onReady(){},onThemeChange(){},updateState(){},notifyInteraction(){}};</script>");
    const dom = new JSDOM(injected, { runScripts: "dangerously", virtualConsole: new VirtualConsole() });
    // jsdom cannot raise a real unhandled rejection inside the page, so dispatch the event the browser would
    const rejection = new dom.window.Event("unhandledrejection") as Event & { reason?: unknown };
    rejection.reason = new Error("async boom");
    dom.window.dispatchEvent(rejection);
    await new Promise((r) => setTimeout(r, 200));
    const events = (dom.window as unknown as { __events: Array<[string, { kind: string; message: string; line?: number }]> }).__events;
    dom.window.close();
    assert.ok(events.every(([name]) => name === RUNTIME_ERROR_EVENT));
    const messages = events.map(([, d]) => d.message);
    assert.deepEqual(messages.filter((m) => /boom is not defined/.test(m)).length, 1, "the same error is reported once");
    assert.equal(typeof events.find(([, d]) => /boom is not defined/.test(d.message))![1].line, "number");
  });

  it("buffers reports until the SDK port exists, then flushes them", async () => {
    const html = mutate(good(), "  let count = 0;", "  boom();\n  let count = 0;");
    const stub = "<script>const mup={_port:null,emitEvent(n,d){(window.__events=window.__events||[]).push([n,d])},registerFunction(){},onReady(){},onThemeChange(){},updateState(){},notifyInteraction(){}};</script>";
    const dom = new JSDOM(injectReporter(html).replace("<head>", "<head>" + stub), { runScripts: "dangerously", virtualConsole: new VirtualConsole() });
    const w = dom.window as unknown as { __events?: unknown[]; mup?: unknown };
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(w.__events, undefined, "nothing is sent while the port is missing");
    dom.window.eval("mup._port = {}");
    await new Promise((r) => setTimeout(r, 200));
    assert.equal((dom.window as unknown as { __events?: unknown[] }).__events?.length, 1);
    dom.window.close();
  });
});

// ---- Runtime error log ----

describe("RuntimeErrorLog", () => {
  it("collects, dedupes, takes and clears per panel", () => {
    const log = new RuntimeErrorLog();
    assert.equal(log.add("p", { message: "x is not defined", line: 3, kind: "error", stack: "at f" }), true);
    assert.equal(log.add("p", { message: "x is not defined", line: 3 }), true);
    assert.equal(log.add("p", "nope"), false);
    assert.equal(log.add("p", { line: 1 }), false);
    log.add("q", { message: "other" });
    const taken = log.take("p");
    assert.equal(taken.length, 1);
    assert.equal(log.take("p").length, 0);
    assert.match(formatRuntimeErrors(taken), /^1\. x is not defined \(document line 3\)\n   at f/);
    log.clear("q");
    assert.equal(log.take("q").length, 0);
  });
});

// ---- create_panel ----

describe("create_panel", () => {
  it("is refused until get_panel_authoring_guide was called once, and says to call it", async () => {
    const { tools, authoring, manager } = setup();
    const refused = await tools.execute(create("counter", good()));
    assert.equal(refused.isError, true);
    assert.match(text(refused), /Call get_panel_authoring_guide first/);
    assert.equal(fs.existsSync(genDir), false);
    assert.equal(manager.get("counter"), undefined);
    assert.equal(authoring.guideWasRead, false);

    const guide = await tools.execute(guideCall);
    assert.equal(guide.isError, false);
    assert.match(text(guide), /Panel authoring guide/);
    assert.equal(authoring.guideWasRead, true);
    assert.equal((await tools.execute(create("counter", good()))).isError, false);
    // the gate stays open for the session
    assert.equal((await tools.execute(create("counter-two", good("counter-two")))).isError, false);
  });

  it("creates a panel: file on disk without the reporter, loaded with it, catalog + load-mup sent, tools appear", async () => {
    const { tools, manager, bridge, activated } = setup();
    await tools.execute(guideCall);
    const r = await tools.execute(create("counter", good()));
    assert.equal(r.isError, false, text(r));
    assert.equal(r.mupId, "counter");
    assert.match(text(r), /Panel "counter" \(計數器\) created and loaded/);
    assert.match(text(r), /counter__getCount\(\) - Return the current counter value\./);
    assert.match(text(r), /counter__setCount\(value: integer\)/);
    assert.match(text(r), /demonstrate the panel/);

    const file = path.join(genDir, "counter.html");
    assert.equal(fs.readFileSync(file, "utf8"), good());
    assert.ok(!fs.readdirSync(genDir).some((f) => f.endsWith(".tmp")));
    const loaded = manager.get("counter")!;
    assert.ok(loaded.html.includes(REPORTER_ATTR));
    assert.equal(stripReporter(loaded.html), good());
    assert.deepEqual(bridge.sent.map((m) => [m.type, m.mupId]), [["mup-catalog", undefined], ["load-mup", "counter"]]);
    assert.deepEqual(activated, ["counter"]);
    assert.ok(tools.buildTools().some((t) => t.name === "counter__setCount"));
    assert.deepEqual(tools.buildTools().slice(0, 4).map((t) => t.name), ["open_panel", GUIDE_TOOL, CREATE_PANEL_TOOL, READ_SOURCE_TOOL]);
  });

  it("returns every static failure as a tool error without side effects", async () => {
    const { tools, manager, bridge } = setup();
    await tools.execute(guideCall);
    const r = await tools.execute(create("counter", mutate(good(), "registerFunction('getCount'", "registerFunction('getCnt'")));
    assert.equal(r.isError, true);
    assert.match(text(r), /rejected the HTML \(2 problems\); nothing was saved or loaded/);
    assert.match(text(r), /1\. Declared in the manifest but never registered: getCount/);
    assert.match(text(r), /2\. Registered with mup\.registerFunction but not declared in the manifest: getCnt/);
    assert.equal(fs.existsSync(genDir), false);
    assert.equal(manager.get("counter"), undefined);
    assert.equal(bridge.sent.length, 0);
    // argument problems
    assert.match(text(await tools.execute(create("Bad Id", good()))), /Invalid id "Bad Id"/);
    assert.match(text(await tools.execute(create("counter", ""))), /requires "html"/);
    assert.match(text(await tools.execute(create(undefined, good()))), /requires "id"/);
  });

  it("accepts HTML wrapped in a markdown fence and stores it without the fence", async () => {
    const { tools } = setup();
    await tools.execute(guideCall);
    const r = await tools.execute(create("counter", "```html\n" + good() + "```"));
    assert.equal(r.isError, false, text(r));
    assert.equal(fs.readFileSync(path.join(genDir, "counter.html"), "utf8"), good());
  });

  it("refuses to overwrite a built-in panel, a system panel, or a panel loaded from elsewhere", async () => {
    const { tools, manager } = setup();
    await tools.execute(guideCall);
    const builtinBefore = manager.getCatalog().find((e) => e.manifest.id === "mup-timer")!.html;
    for (const id of ["mup-timer", "mup-chat"]) {
      const r = await tools.execute(create(id, good(id)));
      assert.equal(r.isError, true);
      assert.match(text(r), new RegExp(`"${id}" is a built-in panel.*cannot be overwritten`));
    }
    assert.equal(manager.getCatalog().find((e) => e.manifest.id === "mup-timer")!.html, builtinBefore);
    assert.equal(fs.existsSync(path.join(genDir, "mup-timer.html")), false);
    assert.equal(fs.existsSync(genDir), false);
  });

  it("replaces a generated panel in place and keeps the old one when the new HTML is invalid", async () => {
    const { tools, manager, bridge } = setup();
    await tools.execute(guideCall);
    await tools.execute(create("counter", good()));
    const v2 = mutate(good(), 'class="value">0</div>', 'class="value">Total</div>');
    const r = await tools.execute(create("counter", v2));
    assert.equal(r.isError, false, text(r));
    assert.match(text(r), /Panel "counter" \(計數器\) updated with this new version .* and loaded/);
    assert.equal(fs.readFileSync(path.join(genDir, "counter.html"), "utf8"), v2);
    assert.ok(stripReporter(manager.get("counter")!.html).includes("Total</div>"));
    assert.equal(manager.getCatalog().filter((e) => e.manifest.id === "counter").length, 1);
    assert.equal(bridge.sent.filter((m) => m.type === "load-mup").length, 2);

    const bad = await tools.execute(create("counter", mutate(v2, "registerFunction('getCount'", "registerFunction('nope'")));
    assert.equal(bad.isError, true);
    assert.equal(fs.readFileSync(path.join(genDir, "counter.html"), "utf8"), v2, "a rejected submission does not clobber the working file");
    assert.ok(stripReporter(manager.get("counter")!.html).includes("Total</div>"));
  });

  it("treats a panel scanned from the generated folder as generated (replaceable) after a restart", async () => {
    fs.mkdirSync(genDir, { recursive: true });
    fs.writeFileSync(path.join(genDir, "counter.html"), good());
    const { tools, manager } = setup();
    manager.scanFile(path.join(genDir, "counter.html"));
    assert.equal(adoptGeneratedPanels(manager, genDir), 1);
    assert.ok(manager.getCatalog().find((e) => e.manifest.id === "counter")!.html.includes(REPORTER_ATTR));
    assert.ok(!manager.getCatalog().find((e) => e.manifest.id === "mup-timer")!.html.includes(REPORTER_ATTR));
    await tools.execute(guideCall);
    const r = await tools.execute(create("counter", good()));
    assert.equal(r.isError, false, text(r));
    assert.match(text(r), /updated with this new version/);
  });

  it("returns runtime errors seen during the settle period as a tool error that contains the error text", async () => {
    let authoringRef: PanelAuthoring | undefined;
    const ctx = setup({
      onSend: (m) => {
        if (m.type === "load-mup") authoringRef!.recordPanelEvent("counter", RUNTIME_ERROR_EVENT, { kind: "error", message: "ReferenceError: initStorage is not defined", line: 49, column: 3, stack: "ReferenceError: initStorage is not defined\n    at (panel):49:3" });
      },
    });
    authoringRef = ctx.authoring;
    await ctx.tools.execute(guideCall);
    const r = await ctx.tools.execute(create("counter", good()));
    assert.equal(r.isError, true);
    assert.match(text(r), /raised 1 runtime error while starting/);
    assert.match(text(r), /1\. ReferenceError: initStorage is not defined \(document line 49, column 3\)/);
    assert.match(text(r), /call create_panel again with the same id "counter"/);
    // the panel is still loaded and its functions are still offered, and the file holds the latest submission
    assert.ok(ctx.tools.buildTools().some((t) => t.name === "counter__getCount"));
    assert.equal(fs.readFileSync(path.join(genDir, "counter.html"), "utf8"), good());
    // errors are consumed once
    assert.equal(ctx.authoring.errors.take("counter").length, 0);
  });

  it("forces a lazily loaded (off-screen) panel to load with a probe call, then still checks for runtime errors", async () => {
    let authoringRef: PanelAuthoring | undefined;
    let probed = false;
    const ctx = setup({
      onCall: (mupId, fn) => {
        if (fn === LOAD_PROBE_FUNCTION) { probed = true; authoringRef!.recordPanelEvent(mupId, RUNTIME_ERROR_EVENT, { message: "late load error", line: 12 }); }
      },
    }, { loadTimeoutMs: 60, forcedLoadTimeoutMs: 60 });
    authoringRef = ctx.authoring;
    // like the real bridge: nothing is "loaded" until some call makes the dashboard create the iframe
    (ctx.bridge as { waitForMupLoaded: (id: string, ms: number) => Promise<void> }).waitForMupLoaded = (_id, ms) => (probed ? Promise.resolve() : new Promise((r) => setTimeout(r, ms)));
    await ctx.tools.execute(guideCall);
    const r = await ctx.tools.execute(create("counter", good()));
    assert.equal(probed, true);
    assert.deepEqual(ctx.bridge.calls.map((c) => [c.mupId, c.fn]), [["counter", LOAD_PROBE_FUNCTION]]);
    assert.equal(r.isError, true, "the runtime error seen after the forced load is returned");
    assert.match(text(r), /late load error/);
    assert.doesNotMatch(text(r), /has not confirmed/);
  });

  it("reports an unconfirmed load instead of claiming success when even the probe does not help", async () => {
    const ctx = setup({}, { loadTimeoutMs: 40, forcedLoadTimeoutMs: 40 });
    (ctx.bridge as { waitForMupLoaded: (id: string, ms: number) => Promise<void> }).waitForMupLoaded = (_id, ms) => new Promise((r) => setTimeout(r, ms));
    await ctx.tools.execute(guideCall);
    const r = await ctx.tools.execute(create("counter", good()));
    assert.equal(r.isError, false);
    assert.match(text(r), /has not confirmed that it loaded.*appended to the result of your next call/);
  });

  it("says so when the browser is not connected, instead of claiming a runtime check", async () => {
    const { tools } = setup({ connected: false });
    await tools.execute(guideCall);
    const r = await tools.execute(create("counter", good()));
    assert.equal(r.isError, false);
    assert.match(text(r), /browser is not connected.*runtime errors could not be checked/);
  });

  it("appends runtime errors raised during a later function call to that call's result", async () => {
    let authoringRef: PanelAuthoring | undefined;
    const ctx = setup({
      onCall: (mupId) => { authoringRef!.recordPanelEvent(mupId, RUNTIME_ERROR_EVENT, { message: "TypeError: Cannot read properties of null (reading 'x')", line: 60 }); },
    });
    authoringRef = ctx.authoring;
    await ctx.tools.execute(guideCall);
    await ctx.tools.execute(create("counter", good()));
    const r = await ctx.tools.execute({ id: "x", name: "counter__getCount", args: {} });
    assert.equal(r.isError, false);
    assert.match(text(r), /ok:getCount/);
    assert.match(text(r), /Runtime errors reported by panel "counter".*\n1\. TypeError: Cannot read properties of null.*\(document line 60\)/s);
    // built-in panels never get this treatment
    ctx.manager.activate("mup-timer");
    const t = await ctx.tools.execute({ id: "y", name: "mup-timer__start", args: {} });
    assert.doesNotMatch(text(t), /Runtime errors/);
  });

  it("ToolHost consumes only runtime-error events", () => {
    const { tools, authoring } = setup();
    assert.equal(tools.handlePanelEvent("counter", "some-other-event", { message: "x" }), false);
    assert.equal(tools.handlePanelEvent("counter", RUNTIME_ERROR_EVENT, { message: "boom" }), true);
    assert.equal(authoring.errors.take("counter").length, 1);
    assert.equal(new ToolHost({ manager: new MupManager(), bridge: makeBridge() as never }).handlePanelEvent("a", RUNTIME_ERROR_EVENT, {}), false);
  });
});

// ---- read_panel_source ----

describe("read_panel_source", () => {
  it("returns a generated panel's clean source and a built-in panel's source (read-only)", async () => {
    const { tools } = setup();
    await tools.execute(guideCall);
    await tools.execute(create("counter", good()));
    const mine = await tools.execute({ id: "r", name: READ_SOURCE_TOOL, args: { panelId: "counter" } });
    assert.equal(mine.isError, false);
    assert.equal(text(mine), good(), "the injected reporter is not shown");
    const builtin = await tools.execute({ id: "r2", name: READ_SOURCE_TOOL, args: { panelId: "mup-timer" } });
    assert.equal(text(builtin), builtinHtml("mup-timer"));
  });

  it("truncates long sources with a visible marker and continues from an offset", async () => {
    const { tools } = setup({}, { maxSourceChars: 1000 });
    await tools.execute(guideCall);
    await tools.execute(create("counter", good()));
    const total = good().length;
    assert.ok(total > 2000);
    const first = text(await tools.execute({ id: "1", name: READ_SOURCE_TOOL, args: { panelId: "counter" } }));
    assert.ok(first.startsWith(good().slice(0, 1000)));
    assert.match(first, new RegExp(`\\[truncated: showing characters 0-1000 of ${total}\\. Call read_panel_source again with offset=1000`));
    const parts = [first.slice(0, 1000)];
    let offset = 1000;
    while (offset < total) {
      const part = text(await tools.execute({ id: "n", name: READ_SOURCE_TOOL, args: { panelId: "counter", offset } }));
      parts.push(part.slice(0, Math.min(1000, total - offset)));
      offset += 1000;
    }
    assert.equal(parts.join(""), good());
    const last = text(await tools.execute({ id: "l", name: READ_SOURCE_TOOL, args: { panelId: "counter", offset: Math.floor(total / 1000) * 1000 } }));
    assert.match(last, /\[end of source: this part is characters \d+-\d+ of \d+\]$/);
  });

  it("explains unknown panels, the system panel and bad arguments", async () => {
    const { tools } = setup();
    const unknown = await tools.execute({ id: "1", name: READ_SOURCE_TOOL, args: { panelId: "nope" } });
    assert.equal(unknown.isError, true);
    assert.match(text(unknown), /not found.*mup-timer/);
    assert.match(text(await tools.execute({ id: "2", name: READ_SOURCE_TOOL, args: { panelId: "mup-chat" } })), /built-in system panel without HTML source/);
    assert.match(text(await tools.execute({ id: "3", name: READ_SOURCE_TOOL, args: {} })), /requires "panelId"/);
    assert.match(text(await tools.execute({ id: "4", name: READ_SOURCE_TOOL, args: { panelId: "mup-timer", offset: 99999 } })), /beyond the end/);
  });
});

// ---- Prompt ----

describe("system prompt", () => {
  it("describes panel building only when the authoring tools are offered", () => {
    const { manager } = setup();
    assert.doesNotMatch(buildSystemPrompt(manager), /get_panel_authoring_guide/);
    const p = buildSystemPrompt(manager, { authoring: true });
    for (const needle of ["no existing panel fits", "get_panel_authoring_guide", "create_panel", "Demonstrate", "fix exactly those", "read_panel_source"]) {
      assert.ok(p.includes(needle), `prompt misses: ${needle}`);
    }
  });

  it("tells the model to call panels MUP in Chinese, as the dashboard does", () => {
    const { manager } = setup();
    assert.match(buildSystemPrompt(manager), /In Chinese, call a panel a "MUP".*never 面板/);
  });
});

// ---- Whole flows through the agent loop (offline, stubs) ----

describe("/gen flows through the agent loop", () => {
  function flow() {
    let authoringRef: PanelAuthoring | undefined;
    const ctx = setup({
      // like the real browser reporter would for the /genbroken panel: report the error once the panel is loaded
      onSend: (m) => {
        if (m.type !== "load-mup") return;
        const html = ctx.manager.get(m.mupId!)?.html ?? "";
        if (html.includes("initStorage();")) authoringRef!.recordPanelEvent(m.mupId!, RUNTIME_ERROR_EVENT, { kind: "error", message: "initStorage is not defined", line: 66 });
      },
    });
    authoringRef = ctx.authoring;
    const provider = new FakeProvider();
    const agent = new Agent({ provider, tools: ctx.tools, manager: ctx.manager, systemPrompt: () => buildSystemPrompt(ctx.manager, { authoring: true }) });
    const texts: string[] = [];
    const activity: ToolActivity[] = [];
    agent.hooks = { onText: (t) => { texts.push(t); }, onToolActivity: (a) => { activity.push(a); } };
    const say = (t: string): TurnInput => ({ text: t, source: "chat" });
    return { ...ctx, provider, agent, texts, activity, say };
  }
  const toolNames = (history: Message[]) => history.flatMap((m) => (m.role === "assistant" ? m.toolCalls.map((c) => c.name) : []));
  const toolResults = (history: Message[]) => history.flatMap((m) => (m.role === "tool" ? m.results : []));

  it("/gen: guide, create_panel, then a call to the new panel's function, then a reply", async () => {
    const { agent, say, bridge, provider, texts, manager } = flow();
    const outcome = await agent.submit(say("/gen a counter"));
    assert.equal(outcome.hitCap, false);
    assert.deepEqual(toolNames(agent.history), [GUIDE_TOOL, CREATE_PANEL_TOOL, "gen-counter__setCount"]);
    assert.ok(toolResults(agent.history).every((r) => !r.isError));
    assert.deepEqual(bridge.calls.map((c) => [c.mupId, c.fn, c.args]), [["gen-counter", "setCount", { value: 7 }]]);
    assert.equal(texts.length, 1);
    assert.match(texts[0], /built panel gen-counter and called setCount\. Result: ok:setCount/);
    assert.equal(manager.isActive("gen-counter"), true);
    assert.ok(fs.existsSync(path.join(genDir, "gen-counter.html")));
    // the new function is offered from the model call after create_panel, not before
    const names = provider.requests.map((r) => r.tools.map((t) => t.name));
    assert.ok(names.every((n) => n.includes(CREATE_PANEL_TOOL)));
    assert.ok(!names[1].includes("gen-counter__setCount"));
    assert.ok(names[2].includes("gen-counter__setCount"));
    // the system prompt tells the model it can build panels
    assert.match(provider.requests[0].system, /Building new panels/);
  });

  it("/genbad: the first create_panel fails precisely, the corrected retry succeeds", async () => {
    const { agent, say, texts } = flow();
    await agent.submit(say("/genbad make a counter"));
    assert.deepEqual(toolNames(agent.history), [GUIDE_TOOL, CREATE_PANEL_TOOL, CREATE_PANEL_TOOL, "gen-counter__setCount"]);
    const results = toolResults(agent.history);
    assert.equal(results[1].isError, true);
    assert.match(text(results[1]), /Declared in the manifest but never registered: getCount/);
    assert.equal(results[2].isError, false);
    assert.match(texts[0], /after 2 attempts/);
    assert.ok(fs.existsSync(path.join(genDir, "gen-counter.html")));
  });

  it("/genbroken: a load-time runtime error is returned in the create_panel result, then fixed", async () => {
    const { agent, say, texts } = flow();
    await agent.submit(say("/genbroken"));
    assert.deepEqual(toolNames(agent.history), [GUIDE_TOOL, CREATE_PANEL_TOOL, CREATE_PANEL_TOOL, "gen-counter__setCount"]);
    const results = toolResults(agent.history);
    assert.equal(results[1].isError, true);
    assert.match(text(results[1]), /initStorage is not defined/);
    assert.equal(results[2].isError, false);
    assert.match(texts[0], /after 2 attempts/);
    assert.equal(fs.readFileSync(path.join(genDir, "gen-counter.html"), "utf8"), minimalExample("gen-counter"));
  });

  it("does not use the generation path for other messages, even ones that merely contain /gen", async () => {
    const { agent, say, bridge } = flow();
    await agent.submit(say("please /gen something"));
    assert.ok(!toolNames(agent.history).includes(GUIDE_TOOL));
    assert.ok(!toolNames(agent.history).includes(CREATE_PANEL_TOOL));
    assert.equal(bridge.calls.some((c) => c.mupId === "gen-counter"), false);
  });

  it("emits start and end activity for every tool call, with panel and function where known", async () => {
    const { agent, say, activity } = flow();
    await agent.submit(say("/gen"));
    assert.deepEqual(activity.map((a) => `${a.phase}:${a.tool}`), [
      `start:${GUIDE_TOOL}`, `end:${GUIDE_TOOL}`,
      `start:${CREATE_PANEL_TOOL}`, `end:${CREATE_PANEL_TOOL}`,
      "start:gen-counter__setCount", "end:gen-counter__setCount",
    ]);
    const end = activity.filter((a) => a.phase === "end");
    assert.ok(end.every((a) => a.ok === true && typeof a.ms === "number" && a.ms >= 0));
    assert.ok(activity.filter((a) => a.phase === "start").every((a) => a.ok === undefined && a.ms === undefined));
    assert.deepEqual(activity.find((a) => a.tool === CREATE_PANEL_TOOL)!.mupId, "gen-counter");
    const fn = activity.find((a) => a.tool === "gen-counter__setCount")!;
    assert.deepEqual([fn.mupId, fn.fn, fn.callId.startsWith("fake_call_")], ["gen-counter", "setCount", true]);
    assert.equal(activity.find((a) => a.tool === GUIDE_TOOL)!.mupId, undefined);
  });

  it("reports ok:false in the end event of a failing tool call, and survives a throwing hook", async () => {
    const { agent, say, activity } = flow();
    agent.hooks.onToolActivity = (a) => { activity.push(a); throw new Error("hook bug"); };
    await agent.submit(say("/genbad"));
    const ends = activity.filter((a) => a.phase === "end" && a.tool === CREATE_PANEL_TOOL);
    assert.deepEqual(ends.map((a) => a.ok), [false, true]);
    assert.equal(agent.history.at(-1)?.role, "assistant");
  });
});
