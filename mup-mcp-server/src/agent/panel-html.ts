// Pure helpers for panels written by the model: static validation of the HTML, and the runtime-error
// reporter the host injects into generated panels. Nothing here touches the file system or the network,
// and model-written code is only ever compiled (vm.Script), never executed.

import * as vm from "node:vm";
import { validateManifest } from "../validation.js";

// ---- Constants ----

/** Name of the SDK event (mup.emitEvent) the injected reporter uses. The host consumes it; the model never sees it as an interaction. */
export const RUNTIME_ERROR_EVENT = "mup-host:runtime-error";
export const REPORTER_ATTR = "data-mup-host-reporter";
export const MAX_PANEL_HTML_CHARS = 400_000;
/** Strict slug: also the file name (<id>.html) and the part of the tool names before "__". */
export const PANEL_ID_RE = /^[a-z][a-z0-9-]{1,39}$/;
const WINDOWS_DEVICE_NAME_RE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

/** Returns an error message for an unusable panel id, or null. */
export function checkPanelId(id: unknown): string | null {
  if (typeof id !== "string" || !id) return 'create_panel requires "id" (string): a short slug such as "pomodoro-timer".';
  if (!PANEL_ID_RE.test(id)) return `Invalid id "${id.slice(0, 60)}": use 2-40 characters, lowercase letters, digits and hyphens, starting with a letter (for example "pomodoro-timer").`;
  if (WINDOWS_DEVICE_NAME_RE.test(id)) return `Invalid id "${id}": it is a reserved file name on Windows. Choose another.`;
  return null;
}

// ---- Small text helpers ----

/** 1-based line number of a character index. */
export function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = text.indexOf("\n"); i !== -1 && i < index; i = text.indexOf("\n", i + 1)) line++;
  return line;
}

function lineText(text: string, line: number, max = 120): string {
  const t = (text.split("\n")[line - 1] ?? "").trim();
  return t.length > max ? t.slice(0, max - 3) + "..." : t;
}

/** Replace every character except newlines by a space (keeps indexes and line numbers stable). */
function blank(s: string): string {
  return s.replace(/[^\n]/g, " ");
}

// ---- Validation ----

export interface PanelValidation {
  errors: string[];
  warnings: string[];
  /** The parsed manifest (only when it parsed as JSON). */
  manifest?: Record<string, any>;
  /** Function names found as registerFunction("name", ...) in the inline scripts. */
  registered: string[];
}

const MANIFEST_RE = /<script\b[^>]*\btype=["']application\/mup-manifest["'][^>]*>([\s\S]*?)<\/script>/di;
const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const JS_TYPE_RE = /^(?:(?:text|application)\/(?:x-)?(?:javascript|ecmascript)|)$/i;

function attr(attrs: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : undefined;
}

function describeJsonError(text: string, startLine: number, err: Error): string {
  const m = /position (\d+)/.exec(err.message);
  let where = "";
  if (m) {
    const pos = Math.min(Number(m[1]), text.length);
    const before = text.slice(0, pos);
    const line = before.split("\n").length;
    const col = pos - (before.lastIndexOf("\n") + 1) + 1;
    const near = text.slice(Math.max(0, pos - 30), pos + 30).replace(/\s+/g, " ").trim();
    where = ` (document line ${startLine + line - 1}, column ${col}, near: "${near}")`;
  }
  return `The manifest is not valid JSON: ${err.message.replace(/ *\(line \d+ column \d+\)/, "")}${where}. The manifest must be strict JSON: double-quoted keys and strings, no comments, no trailing commas, no single quotes.`;
}

const isObj = (v: unknown): v is Record<string, any> => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

/** Checks that validateManifest does not do but spec/schema/manifest.schema.json requires. */
function checkManifestFields(m: Record<string, any>, id: string, errors: string[], warnings: string[]): void {
  if (m.id === undefined) errors.push(`manifest.id is missing: add "id": "${id}" (it must equal the id you pass to create_panel).`);
  else if (typeof m.id === "string" && m.id !== id) errors.push(`manifest.id is "${m.id}" but the create_panel id is "${id}". They must be identical.`);
  if (!nonEmpty(m.description)) errors.push("manifest.description is required: write what the panel does and when to use it (the model reads this to decide).");
  if (typeof m.name === "string" && m.name.length > 100) errors.push("manifest.name must be at most 100 characters.");
  if (m.protocol !== undefined && typeof m.protocol === "string" && !/^mup\/\d{4}-\d{2}-\d{2}$/.test(m.protocol)) {
    errors.push(`manifest.protocol "${m.protocol}" is invalid: use "mup/2026-03-17" or omit it.`);
  }
  if (m.grid !== undefined) {
    if (!isObj(m.grid)) errors.push("manifest.grid must be an object such as {\"minWidth\": 1, \"minHeight\": 1}.");
    else {
      for (const k of ["minWidth", "minHeight"]) {
        if (m.grid[k] === undefined) errors.push(`manifest.grid.${k} is required when "grid" is present (integer >= 0).`);
        else if (!Number.isInteger(m.grid[k]) || m.grid[k] < 0) errors.push(`manifest.grid.${k} must be an integer >= 0.`);
      }
      for (const k of ["maxWidth", "maxHeight", "preferredWidth", "preferredHeight"]) {
        if (m.grid[k] !== undefined && (!Number.isInteger(m.grid[k]) || m.grid[k] < 1)) errors.push(`manifest.grid.${k} must be an integer >= 1.`);
      }
      if (m.grid.resizable !== undefined && typeof m.grid.resizable !== "boolean") errors.push("manifest.grid.resizable must be a boolean.");
    }
  }
  if (isObj(m.notifications) && m.notifications.immediate !== undefined) {
    const list = m.notifications.immediate;
    if (!Array.isArray(list) || list.length === 0 || !list.every(nonEmpty)) {
      errors.push('manifest.notifications.immediate must be a non-empty array of interaction action names (strings), for example ["answer-correct", "answer-wrong"]; or leave it out.');
    }
  }
  if (Array.isArray(m.functions)) {
    const undescribed: string[] = [];
    m.functions.forEach((fn: unknown, i: number) => {
      if (!isObj(fn)) return; // validateManifest reports this
      const label = `functions[${i}]${typeof fn.name === "string" ? ` ("${fn.name}")` : ""}`;
      if (!nonEmpty(fn.description)) errors.push(`manifest.${label}.description is required: say what the function does and when to call it.`);
      if (fn.inputSchema === undefined) errors.push(`manifest.${label}.inputSchema is required (use {"type":"object","properties":{}} for no arguments).`);
      else if (isObj(fn.inputSchema) && fn.inputSchema.type !== undefined && fn.inputSchema.type !== "object") {
        errors.push(`manifest.${label}.inputSchema.type must be "object", got ${JSON.stringify(fn.inputSchema.type)}.`);
      } else if (isObj(fn.inputSchema) && isObj(fn.inputSchema.properties)) {
        for (const [k, v] of Object.entries(fn.inputSchema.properties)) if (isObj(v) && !nonEmpty(v.description)) undescribed.push(`${fn.name}.${k}`);
      }
    });
    if (undescribed.length > 0) warnings.push(`These arguments have no "description" in their schema (the calling model reads it): ${undescribed.slice(0, 8).join(", ")}${undescribed.length > 8 ? ", ..." : ""}.`);
    if (m.functions.length === 0) warnings.push("The manifest declares no functions, so the model cannot operate this panel.");
  } else if (m.functions === undefined) {
    warnings.push("The manifest declares no functions, so the model cannot operate this panel.");
  }
}

const REGISTER_RE = /\bregisterFunction\s*\(\s*(["'`])([A-Za-z][A-Za-z0-9_]*)\1/g;

function checkScripts(html: string, errors: string[]): { registered: string[]; scripts: Array<{ code: string; line: number }> } {
  const registered: string[] = [];
  const scripts: Array<{ code: string; line: number }> = [];
  let n = 0;
  const headEnd = html.indexOf("</head>"); // the browser injects the SDK just before the first one
  for (const m of html.matchAll(SCRIPT_RE)) {
    const attrs = m[1];
    const code = m[2];
    const type = (attr(attrs, "type") ?? "").trim();
    if (/^application\/mup-manifest$/i.test(type)) continue;
    const line = lineAt(html, (m.index ?? 0) + m[0].indexOf(">") + 1);
    if (/^module$/i.test(type)) {
      errors.push(`<script type="module"> at document line ${line} is not supported: use a classic <script> (no import/export).`);
      continue;
    }
    if (attr(attrs, "src") !== undefined) continue; // reported by the external-reference check
    if (!JS_TYPE_RE.test(type) || !code.trim()) continue;
    n++;
    scripts.push({ code, line });
    if (headEnd !== -1 && (m.index ?? 0) < headEnd && /\bmup\s*\.\s*[A-Za-z]+\s*\(/.test(code)) {
      errors.push(`Inline script #${n} (document line ${line}) is inside <head> but uses "mup". The host injects mup just before </head>, so this script runs too early and fails with "mup is not defined". Move it to the end of <body>.`);
    }
    for (const r of code.matchAll(REGISTER_RE)) registered.push(r[2]); // even if it does not compile, so one error does not cascade
    try {
      new vm.Script(code, { filename: "panel-script", lineOffset: line - 1 }); // compile only
    } catch (err) {
      const e = err as Error;
      const at = /^panel-script:(\d+)/m.exec(e.stack ?? "");
      const docLine = at ? Number(at[1]) : line;
      errors.push(`Inline script #${n} has a syntax error at document line ${docLine}: ${e.name}: ${e.message}${lineText(html, docLine) ? ` (line reads: ${lineText(html, docLine)})` : ""}.`);
    }
  }
  return { registered: [...new Set(registered)], scripts };
}

const NAV_HREF_TAGS = new Set(["a", "area"]);
const ALLOWED_URL_RE = /^(?:data:|blob:|#|about:blank$)/i;

function checkExternalReferences(html: string, scripts: Array<{ code: string; line: number }>, errors: string[]): void {
  // markup = html with script bodies and comments blanked (indexes and lines preserved)
  const markup = html
    .replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi, (_all, open: string, body: string, close: string) => open + blank(body) + close)
    .replace(/<!--[\s\S]*?-->/g, (c) => blank(c));
  const found = new Set<string>();
  const add = (index: number, message: string) => { const key = `${index}:${message}`; if (!found.has(key)) { found.add(key); errors.push(message); } };
  const where = (index: number) => `document line ${lineAt(html, index)}`;

  const tagRe = /<([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  for (const t of markup.matchAll(tagRe)) {
    const tag = t[1].toLowerCase();
    const attrs = t[2];
    const index = t.index ?? 0;
    const src = attr(attrs, "src");
    if (tag === "script" && src !== undefined) {
      if (/mup-sdk(?:\.min)?\.js/i.test(src)) add(index, `Remove the <script src="${src}"> tag (${where(index)}): the host injects the global "mup" object itself.`);
      else add(index, `<script src="${src}"> at ${where(index)}: a panel is one self-contained file. Inline the script, and use no external or relative script files.`);
      continue;
    }
    const refs: Array<[string, string]> = [];
    if (src !== undefined) refs.push(["src", src]);
    const poster = attr(attrs, "poster"); if (poster !== undefined) refs.push(["poster", poster]);
    const data = tag === "object" ? attr(attrs, "data") : undefined; if (data !== undefined) refs.push(["data", data]);
    const href = attr(attrs, "href") ?? attr(attrs, "xlink:href");
    if (href !== undefined && !NAV_HREF_TAGS.has(tag)) refs.push(["href", href]);
    const srcset = attr(attrs, "srcset");
    if (srcset !== undefined) for (const part of srcset.split(",")) { const u = part.trim().split(/\s+/)[0]; if (u) refs.push(["srcset", u]); }
    for (const [name, value] of refs) {
      if (ALLOWED_URL_RE.test(value.trim())) continue;
      add(index, `<${tag} ${name}="${value.slice(0, 80)}"> at ${where(index)} loads an external or separate file. Panels must work offline as one file: inline it (inline <style>, inline <svg>, or a data: URI).`);
    }
  }
  const cssRe = /url\(\s*(["']?)([^"')]*)\1\s*\)|@import\s+(?:url\(\s*)?["']?([^"');\s]+)/gi;
  for (const c of markup.matchAll(cssRe)) {
    const value = (c[2] ?? c[3] ?? "").trim();
    if (!value || ALLOWED_URL_RE.test(value)) continue;
    add(c.index ?? 0, `CSS reference "${value.slice(0, 80)}" at ${where(c.index ?? 0)} points to an external or separate file. Use inline SVG, a data: URI or CSS only.`);
  }

  const netRe = /\b(fetch|WebSocket|EventSource|sendBeacon|importScripts)\s*\(\s*(["'`])\s*((?:https?:|wss?:)?\/\/[^"'`\s)]*)/g;
  for (const s of scripts) {
    for (const m of s.code.matchAll(netRe)) {
      const line = s.line + (s.code.slice(0, m.index).split("\n").length - 1);
      const key = `net:${line}:${m[1]}`;
      if (found.has(key)) continue;
      found.add(key);
      errors.push(`${m[1]}("${m[3].slice(0, 60)}") at document line ${line} reaches the network. Panels must work offline: keep the data inside the panel.`);
    }
  }
}

/** Run every static stage. No side effects; collects all independent problems so one retry can fix them. */
export function validatePanelHtml(html: string, id: string): PanelValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const result: PanelValidation = { errors, warnings, registered: [] };

  if (typeof html !== "string" || !html.trim()) { errors.push('create_panel requires "html" (string): the complete HTML document of the panel.'); return result; }
  if (html.length > MAX_PANEL_HTML_CHARS) { errors.push(`The HTML is ${html.length} characters; the limit is ${MAX_PANEL_HTML_CHARS}. Make the panel smaller.`); return result; }
  html = stripReporter(html);

  // 1. manifest present and strict JSON
  const found = MANIFEST_RE.exec(html);
  let manifest: Record<string, any> | undefined;
  if (!found) {
    errors.push('No manifest found. Add <script type="application/mup-manifest"> with a JSON object (name, description, functions) in the <head>.');
  } else {
    const text = found[1];
    const startLine = lineAt(html, found.indices![1][0]);
    try {
      const parsed: unknown = JSON.parse(text);
      // 2. validateManifest, then the fields the JSON schema requires that validateManifest does not
      try {
        validateManifest(parsed);
        manifest = parsed as Record<string, any>;
      } catch (err) {
        errors.push(`The manifest was rejected: ${(err as Error).message.replace(/^Invalid MUP manifest: /, "")}.`);
        if (isObj(parsed)) manifest = parsed;
      }
      if (manifest) checkManifestFields(manifest, id, errors, warnings);
    } catch (err) {
      errors.push(describeJsonError(text, startLine, err as Error));
    }
  }
  result.manifest = manifest;

  // 3. inline scripts compile
  const { registered, scripts } = checkScripts(html, errors);
  result.registered = registered;

  // 4. declared <-> registered
  if (manifest && Array.isArray(manifest.functions)) {
    const declared = manifest.functions.filter(isObj).map((f: Record<string, any>) => f.name).filter((n: unknown): n is string => typeof n === "string");
    const missing = declared.filter((n: string) => !registered.includes(n));
    const extra = registered.filter((n) => !declared.includes(n));
    // Built-in panels register in a loop (registerFunction(name, ...)); a name computed like that cannot be verified statically.
    const computed = scripts.some((s) => /\bregisterFunction\s*\(\s*[^\s"'`)]/.test(s.code));
    if (missing.length > 0 && computed) {
      warnings.push(`These declared functions have no literal mup.registerFunction("name", ...) call: ${missing.join(", ")}. The panel also registers names computed at runtime, so the host cannot verify them; make sure each one is registered or calls to it will fail.`);
    } else if (missing.length > 0) {
      errors.push(`Declared in the manifest but never registered: ${missing.join(", ")}. Add mup.registerFunction("${missing[0]}", async (args) => {...}) at the top level of a script (literal name string).`);
    }
    if (extra.length > 0) errors.push(`Registered with mup.registerFunction but not declared in the manifest: ${extra.join(", ")}. Declare each (name, description, inputSchema) in manifest.functions, or remove the registration; undeclared functions cannot be called.`);
  }

  // 5. no external references, no mup-sdk tag
  checkExternalReferences(html, scripts, errors);

  // Non-blocking advice
  if (/\blocalStorage\b/.test(html) && !scripts.some((s) => s.code.includes(id))) {
    warnings.push(`The panel uses localStorage but the id "${id}" never appears in the code: prefix every key with the panel id ("${id}:...") because panels share one origin.`);
  }
  if (/addEventListener|\bon(?:click|input|change|keydown|pointerdown)\s*=/.test(html) && !/notifyInteraction/.test(html)) {
    warnings.push("The UI handles user input but never calls mup.notifyInteraction(...), so the model will not learn what the user did.");
  }
  const immediate: string[] = manifest && isObj(manifest.notifications) && Array.isArray(manifest.notifications.immediate) ? manifest.notifications.immediate.filter(nonEmpty) : [];
  if (immediate.length > 0) {
    const body = html.replace(MANIFEST_RE, "");
    const unused = immediate.filter((a) => !body.includes(`"${a}"`) && !body.includes(`'${a}'`));
    if (unused.length > 0) warnings.push(`notifications.immediate lists action names that mup.notifyInteraction never uses: ${unused.join(", ")}. The action string in the manifest must be exactly the one the code passes to notifyInteraction.`);
  }
  if (manifest && manifest.darkMode !== true && /body\.dark\b/.test(html)) {
    warnings.push('The CSS defines body.dark but the manifest lacks "darkMode": true, so the host never sends theme changes.');
  }
  return result;
}

// ---- Runtime error reporter ----

/** The page-side reporter. No comments and no "</script": it is collapsed onto one line so no line numbers shift. */
function reporterSource(sdkLine: number): string {
  return `
(function(){
var H=${sdkLine},MAX=10,n=0,seen={},q=[],busy=false;
function shift(){var s=document.scripts,i;for(i=0;i<s.length;i++){if(s[i].text&&s[i].text.indexOf('class Mup'+'SDK')>=0)return s[i].text.split('\\n').length;}return 0;}
function fix(l){return typeof l==='number'&&l>H?Math.max(1,l-shift()):l;}
function ready(){try{return typeof mup!=='undefined'&&(!('_port' in mup)||!!mup._port);}catch(e){return false;}}
function flush(){if(!q.length)return true;if(!ready())return false;while(q.length){try{mup.emitEvent('${RUNTIME_ERROR_EVENT}',q.shift());}catch(e){}}return true;}
function kick(){if(busy)return;busy=true;var t=0;var iv=setInterval(function(){t+=50;if(flush()||t>60000){clearInterval(iv);busy=false;}},50);}
function clean(s){return String(s||'').replace(/\\(?blob:[^\\s)]*\\)?/g,'(panel)').split('\\n').slice(0,6).join('\\n').slice(0,600);}
function report(kind,message,line,col,stack){var key=kind+'|'+message+'|'+line;if(seen[key]||n>=MAX)return;seen[key]=1;n++;q.push({kind:kind,message:String(message).slice(0,500),line:fix(line),column:col,stack:clean(stack)});if(!flush())kick();}
window.addEventListener('error',function(e){report('error',e.message||'Script error',e.lineno,e.colno,e.error&&e.error.stack);});
window.addEventListener('unhandledrejection',function(e){var r=e.reason;report('unhandledrejection',r&&r.message?r.message:String(r),undefined,undefined,r&&r.stack);});
})();`.replace(/\s*\n\s*/g, "");
}

const REPORTER_RE = new RegExp(`<script ${REPORTER_ATTR}>[\\s\\S]*?<\\/script>`, "g");

export function stripReporter(html: string): string {
  return html.replace(REPORTER_RE, "");
}

/**
 * Line (1-based) after which the browser's SDK injection shifts the document. Mirrors setupMupIframe in
 * ui/app.js: the SDK goes before the first "</head>", else after the <body> tag, else before everything.
 */
export function sdkInsertLine(html: string): number {
  const head = html.indexOf("</head>");
  if (head !== -1) return lineAt(html, head);
  const body = /<body([^>]*)>/.exec(html);
  if (body) return lineAt(html, body.index);
  return 0;
}

/** Idempotent. Inserts on the same line as the <head> tag (no newline), so the source's line numbers do not move. */
export function injectReporter(html: string): string {
  const clean = stripReporter(html);
  const tag = `<script ${REPORTER_ATTR}>${reporterSource(sdkInsertLine(clean))}</script>`;
  for (const re of [/<head\b[^>]*>/i, /<html\b[^>]*>/i, /<!doctype[^>]*>/i]) {
    const m = re.exec(clean);
    if (m) { const at = m.index + m[0].length; return clean.slice(0, at) + tag + clean.slice(at); }
  }
  return tag + clean;
}
