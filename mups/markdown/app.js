// ---- Markdown MUP ----
'use strict';

// ---- Constants ----
const STORE_KEY = 'mup-kb-data';
const MAX_DOC_BYTES = 1000000;            // the host refuses to read files over 1 MiB
const DATA_BUDGET = 7400;                  // hosts may drop data items whose JSON exceeds ~8000 chars
const EXTS = /\.(md|markdown|mdx|txt)$/i;
const TYPES = ['highlight', 'note', 'todo', 'question', 'important'];
const TYPE_LABEL = { highlight: 'Highlight', note: 'Note', todo: 'TODO', question: 'Question', important: 'Important' };   // read by the model
const TYPE_ZH = { highlight: '標示', note: '註記', todo: '待辦', question: '疑問', important: '重要' };                 // shown to the person

// ---- State ----
let store = { _v: 4, annotations: [] };
let nextAnnId = 1;
let workspacePath = null;
let files = [];                   // full paths of documents in the workspace
let currentFile = null;           // { path, name, content }  (content = last saved/loaded text)
let viewMode = 'split';           // the user's choice: edit | split | preview
let dirty = false;
let selection = null;             // { text, lineStart, lineEnd }
let recentFiles = [];             // names, newest first
const docCache = new Map();       // path -> text (for search; refreshed on read/write/rescan)
let lastSavedText = '';

// ---- Helpers ----
const $ = (id) => document.getElementById(id);
/* ICONS:BEGIN (Lucide, from docs/icons/icons.json) */
const IC = {
  "plus": "<path d=\"M5 12h14\"/><path d=\"M12 5v14\"/>",
  "panel-left": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M9 3v18\"/>",
  "file-text": "<path d=\"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z\"/><path d=\"M14 2v5a1 1 0 0 0 1 1h5\"/><path d=\"M10 9H8\"/><path d=\"M16 13H8\"/><path d=\"M16 17H8\"/>",
  "square-pen": "<path d=\"M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7\"/><path d=\"M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z\"/>",
  "columns-2": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M12 3v18\"/>",
  "eye": "<path d=\"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>",
  "save": "<path d=\"M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z\"/><path d=\"M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7\"/><path d=\"M7 3v4a1 1 0 0 0 1 1h7\"/>",
  "upload": "<path d=\"M12 3v12\"/><path d=\"m17 8-5-5-5 5\"/><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/>",
  "folder-open": "<path d=\"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2\"/>",
  "list": "<path d=\"M3 5h.01\"/><path d=\"M3 12h.01\"/><path d=\"M3 19h.01\"/><path d=\"M8 5h13\"/><path d=\"M8 12h13\"/><path d=\"M8 19h13\"/>",
  "message-square": "<path d=\"M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z\"/>",
  "highlighter": "<path d=\"m9 11-6 6v3h9l3-3\"/><path d=\"m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4\"/>",
  "list-checks": "<path d=\"M13 5h8\"/><path d=\"M13 12h8\"/><path d=\"M13 19h8\"/><path d=\"m3 17 2 2 4-4\"/><path d=\"m3 7 2 2 4-4\"/>",
  "info": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 16v-4\"/><path d=\"M12 8h.01\"/>",
  "flag": "<path d=\"M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528\"/>",
  "check": "<path d=\"M20 6 9 17l-5-5\"/>",
  "x": "<path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/>",
  "trash-2": "<path d=\"M10 11v6\"/><path d=\"M14 11v6\"/><path d=\"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6\"/><path d=\"M3 6h18\"/><path d=\"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2\"/>",
  "rotate-ccw": "<path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\"/><path d=\"M3 3v5h5\"/>",
  "hash": "<line x1=\"4\" x2=\"20\" y1=\"9\" y2=\"9\"/><line x1=\"4\" x2=\"20\" y1=\"15\" y2=\"15\"/><line x1=\"10\" x2=\"8\" y1=\"3\" y2=\"21\"/><line x1=\"16\" x2=\"14\" y1=\"3\" y2=\"21\"/>",
  "circle-alert": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><line x1=\"12\" x2=\"12\" y1=\"8\" y2=\"12\"/><line x1=\"12\" x2=\"12.01\" y1=\"16\" y2=\"16\"/>",
  "circle-dot": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><circle cx=\"12\" cy=\"12\" r=\"1\"/>",
  "circle-check": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"m9 12 2 2 4-4\"/>",
  "notebook-pen": "<path d=\"M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4\"/><path d=\"M2 6h4\"/><path d=\"M2 10h4\"/><path d=\"M2 14h4\"/><path d=\"M2 18h4\"/><path d=\"M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z\"/>",
  "type": "<path d=\"M12 4v16\"/><path d=\"M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2\"/><path d=\"M9 20h6\"/>"
};
const ic = (n, extra) => '<svg class="ic' + (extra ? ' ' + extra : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + IC[n] + '</svg>';
function hydrateIcons(root) { (root || document).querySelectorAll('svg[data-i]').forEach((s) => { const n = s.getAttribute('data-i'); if (IC[n]) { s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.classList.add('ic'); s.innerHTML = IC[n]; s.removeAttribute('data-i'); } }); }
/* ICONS:END */
hydrateIcons();
const TYPE_ICON = { highlight: 'highlighter', note: 'message-square', todo: 'list-checks', question: 'info', important: 'flag' };
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const base = (p) => String(p || '').split(/[\\/]/).pop();
const isAbs = (p) => /^([a-zA-Z]:[\\/]|\/|\\\\)/.test(p);
const samePath = (a, b) => String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const norm = (s) => String(s).replace(/\r\n?/g, '\n');
const countLines = (s) => { if (s === '') return 1; const n = s.split('\n').length; return s.endsWith('\n') ? Math.max(1, n - 1) : n; };
const nLines = (n) => `${n} line${n === 1 ? '' : 's'}`;
const byteLen = (s) => new TextEncoder().encode(s).length;
// Focusing without a user gesture is blocked (and logged) by the browser; only focus after real input.
function safeFocus(el) { try { if (!navigator.userActivation || navigator.userActivation.isActive) el.focus(); } catch {} }
function ok(text, data) { const c = [{ type: 'text', text: String(text).slice(0, 1900) }]; if (data !== undefined) c.push({ type: 'data', data }); return { content: c, isError: false }; }
function bad(text) { return { content: [{ type: 'text', text: String(text).slice(0, 1900) }], isError: true }; }
function toNum(v) { if (typeof v === 'number') return Number.isFinite(v) ? v : NaN; if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v); return NaN; }
function toInt(v) { const n = toNum(v); return Number.isFinite(n) ? Math.floor(n) : NaN; }
const fromModel = (source) => source !== 'user';

function reg(name, fn) {
  mup.registerFunction(name, async (p, source) => {
    try { return await fn(p && typeof p === 'object' ? p : {}, source); }
    catch (e) { console.warn('[markdown] ' + name + ' failed', e); return bad(`${name} could not be completed. Call getContext to check the panel's state, then try again.`); }
  });
}

// Serialise functions that read-modify-write files so concurrent calls cannot lose data.
let queue = Promise.resolve();
function serial(fn) { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; }

// ---- Persistence ----
function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch {} }
function loadStore() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE_KEY));
    if (d && d._v === 4 && Array.isArray(d.annotations)) store = d;
    else if (d && d._v === 3 && Array.isArray(d.annotations)) {
      store = { _v: 4, annotations: d.annotations.map((a) => ({ ...a, file: base(a.filePath || a.file || '') })).filter((a) => a.file) };
      save();
    }
  } catch {}
  nextAnnId = store.annotations.reduce((m, a) => Math.max(m, parseInt(String(a.id || '').replace('ann_', ''), 10) || 0), 0) + 1;
}

// ---- Feedback: one note in the status line (the AI's mark is a small yellow square) ----
let noteTimer = null;
function zhError(t) {
  t = String(t); let m;
  if ((m = /^"(.+)" was not found\.$/.exec(t))) return `找不到「${m[1]}」，請確認檔名。`;
  if (/^Access to/.test(t)) return '沒有權限存取這個檔案，檔案必須放在工作區資料夾內。';
  if (/larger than the 1 MB limit|larger than 1 MB|would be larger than 1 MB/.test(t)) return '檔案超過 1 MB，請拆成較小的檔案。';
  if (/rate-limiting/.test(t)) return '檔案存取太頻繁，請稍候一秒再試。';
  if (/Subdirectories|workspace is flat/.test(t)) return '工作區不能有子資料夾，請使用單純的檔名。';
  if ((m = /^"(.+)" could not be written\.$/.exec(t))) return `無法寫入「${m[1]}」，請稍後再試。`;
  if ((m = /^"(.+)" could not be accessed\.$/.exec(t))) return `無法讀取「${m[1]}」，請稍後再試。`;
  return t;
}
function showToast(text, kind) {
  const el = $('statusNote'), info = $('statusInfo');
  el.replaceChildren();
  el.className = kind === 'error' ? 'error' : '';
  if (kind !== 'error') { const m = document.createElement('i'); m.className = 'mk'; el.appendChild(m); }
  if (kind === 'error') el.insertAdjacentHTML('beforeend', ic('circle-alert'));
  el.appendChild(document.createTextNode(kind === 'error' ? zhError(text) : text));
  el.style.display = ''; info.style.display = 'none';
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { el.style.display = 'none'; info.style.display = ''; }, kind === 'error' ? 5000 : 4000);
}
function notify(action, summary, data) { try { mup.notifyInteraction(action, summary, data); } catch {} }

// ---- State broadcasting ----
let broadcastTimer = null;
function openAnnotations(name) { return store.annotations.filter((a) => a.file === name && !a.resolved); }
function annCompact(a) { return { id: a.id, file: a.file, type: a.type, lineStart: a.lineStart, lineEnd: a.lineEnd, text: (a.selectedText || '').slice(0, 80), note: a.note || '', resolved: !!a.resolved }; }
function broadcastState() {
  clearTimeout(broadcastTimer);
  broadcastTimer = setTimeout(() => {
    const parts = [];
    let data = { currentFile: null, files: files.length };
    if (currentFile) {
      const text = currentText();
      const hs = parseHeadings(text);
      const open = openAnnotations(currentFile.name);
      const todos = open.filter((a) => a.type === 'todo').length;
      parts.push(`"${currentFile.name}" open (${countLines(text)} lines, ${hs.length} headings${dirty ? ', unsaved edits' : ''})`);
      if (open.length) parts.push(`${open.length} open annotation${open.length === 1 ? '' : 's'}${todos ? ` (${todos} TODO)` : ''}`);
      if (selection) parts.push(`selected lines ${selection.lineStart}-${selection.lineEnd}: "${selection.text.slice(0, 60)}"`);
      const vr = visibleRange();
      data = { currentFile: currentFile.name, lines: countLines(text), headings: hs.length, unsaved: dirty, selection, visibleRange: vr, openAnnotations: open.length, todos, files: files.length };
    } else parts.push('no file open');
    parts.push(`${files.length} file${files.length === 1 ? '' : 's'} in the workspace`);
    mup.updateState('Markdown: ' + parts.join('; ') + '.', data);
  }, 300);
}

// ==== PARSING ====

function stripInline(t) { return t.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]/g, '').trim(); }

function parseHeadings(content) {
  const lines = content.split('\n'), total = countLines(content), h = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const f = ln.match(/^ {0,3}(`{3,}|~{3,})/);
    if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; continue; }
    if (fence) continue;
    const m = ln.match(/^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/);
    if (m && m[2].trim()) h.push({ level: m[1].length, text: stripInline(m[2]) || m[2].trim(), line: i + 1 });
  }
  for (let i = 0; i < h.length; i++) {
    let end = total;
    for (let j = i + 1; j < h.length; j++) if (h[j].level <= h[i].level) { end = h[j].line - 1; break; }
    h[i].endLine = Math.max(h[i].line, end);
    h[i].ownEnd = i + 1 < h.length ? Math.max(h[i].line, h[i + 1].line - 1) : total;
  }
  return h;
}

function slugify(t) { return t.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-') || 'section'; }

// ==== SANITISER ====
// Rendered markdown comes from users and models, so the HTML marked produces is never trusted:
// it is parsed into an inert document, filtered by an allow-list of tags/attributes/URL schemes,
// and the surviving nodes are adopted into the page (no re-serialisation).
const ALLOWED_TAGS = new Set('a abbr b blockquote br caption code col colgroup dd del details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img input kbd li mark ol p pre s small span strong sub summary sup table tbody td tfoot th thead tr u ul'.split(' '));
const DROP_TAGS = new Set('script style iframe object embed frame frameset form svg math link meta base template noscript textarea select button audio video source track canvas applet title head'.split(' '));
const ATTRS = { a: ['href', 'title'], img: ['src', 'alt', 'title', 'width', 'height'], input: ['type', 'checked', 'disabled'], td: ['colspan', 'rowspan', 'align'], th: ['colspan', 'rowspan', 'align'], ol: ['start'], li: [], code: ['class'], abbr: ['title'], details: ['open'] };
function safeUrl(v, kind) {
  const u = String(v).replace(/[\u0000- \u007f-\u009f]/g, '');
  if (kind === 'src' && /^[a-z]:[\\/]/i.test(u)) return true; // Windows path to a workspace image; resolved through the host
  const m = u.match(/^([a-z][a-z0-9+.-]*):/i);
  if (!m) return !u.startsWith('//');
  const scheme = m[1].toLowerCase();
  if (scheme === 'http' || scheme === 'https') return true;
  if (kind === 'href') return scheme === 'mailto';
  return scheme === 'data' && /^data:image\/(png|jpe?g|gif|webp);/i.test(u);
}
function cleanAttrs(el) {
  const tag = el.localName, allow = ATTRS[tag] || [];
  for (const a of [...el.attributes]) {
    const n = a.name.toLowerCase();
    let keep = allow.includes(n);
    // marked percent-encodes backslashes: turn "C:%5Cdir%5Cimg.png" back into a Windows path before judging it
    if (keep && tag === 'img' && n === 'src' && /^[a-z]:(%5C|%2F)/i.test(a.value)) { try { el.setAttribute('src', decodeURIComponent(a.value)); } catch {} }
    if (keep && (n === 'href' || n === 'src') && !safeUrl(el.getAttribute(n), n)) keep = false;
    if (keep && tag === 'code' && n === 'class' && !/^language-[\w-]+$/.test(a.value)) keep = false;
    if (keep && tag === 'input' && n === 'type' && a.value.toLowerCase() !== 'checkbox') keep = false;
    if (!keep) el.removeAttribute(a.name);
  }
  if (tag === 'input') { el.setAttribute('type', 'checkbox'); el.setAttribute('disabled', ''); }
}
function cleanNode(node) {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === 3) continue;
    if (child.nodeType !== 1) { child.remove(); continue; }
    const tag = child.localName;
    if (DROP_TAGS.has(tag)) { child.remove(); continue; }
    cleanNode(child);
    if (!ALLOWED_TAGS.has(tag)) { child.replaceWith(...child.childNodes); continue; }
    cleanAttrs(child);
  }
}
function sanitizeInto(parent, html) {
  const doc = new DOMParser().parseFromString('<!doctype html><html><body>' + html + '</body></html>', 'text/html');
  cleanNode(doc.body);
  while (doc.body.firstChild) parent.appendChild(document.adoptNode(doc.body.firstChild));
}

// ==== RENDERING ====

const viewer = $('viewer');
const emptyTemplate = $('emptyState').cloneNode(true);
let markedReady = false;

function currentText() { return currentFile ? (dirty ? $('editor').value : currentFile.content) : ''; }

function renderBlocks(root, src) {
  if (!markedReady) { marked.setOptions({ gfm: true, breaks: true }); markedReady = true; }
  const tokens = marked.lexer(src), links = tokens.links;
  let line = 1;
  for (const tok of tokens) {
    const raw = tok.raw || '';
    const lead = raw.match(/^\n*/)[0].length;
    const body = raw.replace(/^\n+/, '').replace(/\n+$/, '');
    const l1 = line + lead, l2 = l1 + (body.match(/\n/g) || []).length;
    line += (raw.match(/\n/g) || []).length;
    if (tok.type === 'space') continue;
    const arr = [tok]; arr.links = links;
    const wrap = document.createElement('div');
    wrap.className = 'md-block'; wrap.dataset.l1 = String(l1); wrap.dataset.l2 = String(l2);
    sanitizeInto(wrap, marked.parser(arr));
    root.appendChild(wrap);
  }
}

function postProcess(root) {
  const used = new Map();
  for (const h of root.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    let s = slugify(h.textContent), n = used.get(s) || 0;
    used.set(s, n + 1);
    h.id = n ? `${s}-${n}` : s;
  }
  for (const t of root.querySelectorAll('table')) {
    const w = document.createElement('div'); w.className = 'md-table-wrap';
    t.replaceWith(w); w.appendChild(t);
  }
  for (const a of root.querySelectorAll('a[href]')) {
    if (/^https?:/i.test(a.getAttribute('href'))) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  }
  if (currentFile) {
    const dir = currentFile.path.substring(0, Math.max(currentFile.path.lastIndexOf('/'), currentFile.path.lastIndexOf('\\')) + 1).replace(/\\/g, '/');
    for (const img of root.querySelectorAll('img[src]')) {
      const src = img.getAttribute('src');
      if (src && !/^(https?:|data:)/i.test(src)) {
        const fwd = src.replace(/\\/g, '/');
        try { img.src = mup.resolveAssetUrl(fwd, /^[a-z]:\//i.test(fwd) ? '' : dir); } catch {}
      }
    }
  }
}

function renderViewer() {
  const top = viewer.scrollTop;
  viewer.replaceChildren();
  document.body.classList.toggle('no-file', !currentFile);
  if (!currentFile) { viewer.appendChild(emptyTemplate.cloneNode(true)); return; }
  const doc = document.createElement('div'); doc.className = 'md-doc';
  let done = false;
  if (typeof marked !== 'undefined') { try { renderBlocks(doc, currentText()); postProcess(doc); done = true; } catch (e) { console.warn('[markdown] render failed', e); doc.replaceChildren(); } }
  if (!done) {
    const n = document.createElement('div'); n.className = 'notice';
    n.textContent = typeof marked === 'undefined' ? '無法載入 Markdown 排版引擎（可能沒有網路），先顯示原始文字。' : '這份文件無法排版，先顯示原始文字。';
    const pre = document.createElement('pre'); pre.className = 'raw-fallback'; pre.textContent = currentText();
    doc.append(n, pre);
  }
  viewer.appendChild(doc);
  applyAnnotations(doc);
  viewer.scrollTop = top;
}

let previewTimer = null;
function schedulePreview() { clearTimeout(previewTimer); previewTimer = setTimeout(() => { if (effectiveMode() !== 'edit') renderViewer(); }, 140); }

// ---- Annotations in the preview ----
function textNodesOf(block) {
  const out = [], w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement && n.parentElement.closest('.ann-badge') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  let n; while ((n = w.nextNode())) out.push(n);
  return out;
}
function markText(blocks, a) {
  const needle = String(a.selectedText).replace(/\s+/g, ' ').trim();
  if (!needle) return [];
  const cands = a.lineStart ? blocks.filter((b) => +b.dataset.l1 <= (a.lineEnd || a.lineStart) && +b.dataset.l2 >= a.lineStart) : blocks;
  for (const block of (cands.length ? cands : blocks)) {
    const nodes = textNodesOf(block);
    let collapsed = '';
    const map = [];
    nodes.forEach((n, ni) => {
      const t = n.nodeValue;
      for (let i = 0; i < t.length; i++) {
        const ws = /\s/.test(t[i]);
        if (ws) { if (collapsed.endsWith(' ')) continue; collapsed += ' '; } else collapsed += t[i];
        map.push([ni, i]);
      }
    });
    const idx = collapsed.indexOf(needle);
    if (idx < 0) continue;
    const first = map[idx], last = map[idx + needle.length - 1];
    const marks = [];
    for (let ni = first[0]; ni <= last[0]; ni++) {
      const node = nodes[ni];
      const s = ni === first[0] ? first[1] : 0;
      const e = ni === last[0] ? last[1] + 1 : node.nodeValue.length;
      if (e <= s || !node.nodeValue.slice(s, e).trim()) continue;
      const r = document.createRange(); r.setStart(node, s); r.setEnd(node, e);
      const m = document.createElement('span');
      m.className = 'annotation-mark'; m.dataset.type = a.type; m.dataset.ann = a.id; m.title = a.note ? `${TYPE_ZH[a.type]}：${a.note}` : TYPE_ZH[a.type];
      try { r.surroundContents(m); marks.push(m); } catch {}
    }
    if (marks.length) return marks;
  }
  return [];
}
function applyAnnotations(root) {
  if (!currentFile) return;
  const blocks = [...root.querySelectorAll('.md-block')];
  for (const a of openAnnotations(currentFile.name)) {
    let marks = a.selectedText ? markText(blocks, a) : [];
    let anchor = marks.length ? marks[marks.length - 1] : null;
    if (!marks.length && a.lineStart) {
      const hit = blocks.filter((b) => +b.dataset.l1 <= (a.lineEnd || a.lineStart) && +b.dataset.l2 >= a.lineStart);
      for (const b of hit) { b.classList.add('ann-block'); b.dataset.annType = a.type; b.dataset.annIds = ((b.dataset.annIds || '') + ' ' + a.id).trim(); }
      if (hit.length) anchor = hit[0].lastElementChild || hit[0];
    }
    const label = a.note ? 'note' : (a.type === 'highlight' || a.type === 'note' ? '' : a.type);
    if (anchor && label) {
      const badge = document.createElement('span');
      badge.className = 'ann-badge'; badge.dataset.type = a.type; badge.dataset.annRef = a.id; badge.innerHTML = ic(TYPE_ICON[a.type] || 'message-square') + (a.note ? '<span>' + esc(a.note.slice(0, 40)) + (a.note.length > 40 ? '…' : '') + '</span>' : ''); badge.title = a.note ? `${TYPE_ZH[a.type]}：${a.note}` : TYPE_ZH[a.type];
      if (anchor.classList && anchor.classList.contains('annotation-mark')) anchor.after(badge); else anchor.appendChild(badge);
    }
  }
}
function annElements(id) { return [...viewer.querySelectorAll('[data-ann]')].filter((e) => e.dataset.ann === id).concat([...viewer.querySelectorAll('.ann-block')].filter((e) => (e.dataset.annIds || '').split(' ').includes(id))); }
function scrollViewerTo(el, frac = 0.18) {
  const vr = viewer.getBoundingClientRect(), er = el.getBoundingClientRect();
  viewer.scrollTop += er.top - vr.top - viewer.clientHeight * frac;
}
// The person's own navigation: a brief ink outline.
function flashEls(els) { for (const e of els) { e.classList.remove('nav-flash'); void e.offsetWidth; e.classList.add('nav-flash'); setTimeout(() => e.classList.remove('nav-flash'), 1500); } }
// The AI's mark. 'write': highlighter stroke that sweeps in and fades (2.8s). 'point': static outline until the next action.
let aiTimer = null;
function dropAiWrite() { document.querySelectorAll('.ai-write').forEach((e) => { if (e.classList.contains('editor-band')) e.remove(); else e.classList.remove('ai-write'); }); }
function aiClear(onlyPoint) {
  document.querySelectorAll(onlyPoint ? '.ai-point' : '.ai-point,.ai-write').forEach((e) => { if (e.classList.contains('editor-band')) e.remove(); else e.classList.remove('ai-point', 'ai-write'); });
  if (!onlyPoint) clearTimeout(aiTimer);
}
function aiTimeout() { clearTimeout(aiTimer); aiTimer = setTimeout(dropAiWrite, 2800); }
function aiMark(els, mode, keep) {
  if (!keep) aiClear();
  for (const e of els) { e.classList.remove('ai-write', 'ai-point'); void e.offsetWidth; e.classList.add(mode === 'point' ? 'ai-point' : 'ai-write'); }
  if (mode === 'write') aiTimeout();
}
for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => aiClear(true), true);
function flashAnnotation(id, ai) {
  const els = annElements(id);
  if (ai) aiClear();
  if (els.length && effectiveMode() !== 'edit') { scrollViewerTo(els[0], 0.35); if (ai) aiMark(els, 'write', true); else flashEls(els); }
  const li = document.querySelector(`.ann-item[data-id="${id}"]`);
  if (li) { li.scrollIntoView({ block: 'nearest' }); if (ai) aiMark([li], 'write', true); else flashEls([li]); }
  const a = store.annotations.find((x) => x.id === id);
  if (a && a.lineStart) editorBand(a.lineStart, a.lineEnd || a.lineStart, true, ai ? 'write' : null);
}

// ---- Mark a line range (preview blocks + editor band) ----
function blocksInRange(l1, l2) { return [...viewer.querySelectorAll('.md-block')].filter((b) => +b.dataset.l1 <= l2 && +b.dataset.l2 >= l1); }
function flashRange(l1, l2, mode) {
  if (!currentFile) return;
  l2 = Math.max(l1, l2);
  const bl = blocksInRange(l1, l2);
  aiClear();
  if (bl.length && effectiveMode() !== 'edit') { scrollViewerTo(bl[0]); aiMark(bl.slice(0, 40), mode || 'write', true); }
  editorBand(l1, l2, effectiveMode() === 'edit' || effectiveMode() === 'split', mode || 'write');
}
function editorBand(l1, l2, scroll, mode) {
  const wrap = $('editorWrap'), nums = $('lineNumbers').children;
  if (!nums.length || wrap.offsetParent === null) return;
  const a = nums[clamp(l1 - 1, 0, nums.length - 1)], b = nums[clamp(l2 - 1, 0, nums.length - 1)];
  if (mode) {
    wrap.querySelectorAll('.editor-band').forEach((x) => x.remove());
    const band = document.createElement('div'); band.className = 'editor-band ' + (mode === 'point' ? 'ai-point' : 'ai-write');
    band.style.top = a.offsetTop + 'px'; band.style.height = (b.offsetTop + b.offsetHeight - a.offsetTop) + 'px';
    wrap.appendChild(band);
    if (mode === 'write') aiTimeout();
  }
  if (scroll) wrap.scrollTop = Math.max(0, a.offsetTop - wrap.clientHeight * 0.3);
}

function visibleRange() {
  if (!currentFile) return null;
  if (effectiveMode() !== 'edit') {
    const vr = viewer.getBoundingClientRect();
    let a = Infinity, b = 0;
    for (const bl of viewer.querySelectorAll('.md-block')) {
      const r = bl.getBoundingClientRect();
      if (r.bottom > vr.top + 2 && r.top < vr.bottom - 2) { a = Math.min(a, +bl.dataset.l1); b = Math.max(b, +bl.dataset.l2); }
    }
    return a <= b ? { start: a, end: b } : null;
  }
  const wrap = $('editorWrap'), nums = $('lineNumbers').children;
  let a = 1, b = nums.length;
  for (let i = 0; i < nums.length; i++) { if (nums[i].offsetTop + nums[i].offsetHeight > wrap.scrollTop) { a = i + 1; break; } }
  for (let i = a - 1; i < nums.length; i++) { if (nums[i].offsetTop > wrap.scrollTop + wrap.clientHeight) { b = i; break; } }
  return { start: a, end: Math.max(a, b) };
}
function headingAt(line) { let cur = null; for (const h of parseHeadings(currentText())) { if (h.line <= line) cur = h; else break; } return cur; }

// ==== VIEW MODE ====

let splitOk = true;
function effectiveMode() { return viewMode === 'split' && !splitOk ? 'preview' : viewMode; }
function applyMode() {
  const m = effectiveMode();
  for (const k of ['edit', 'split', 'preview']) document.body.classList.toggle('mode-' + k, k === m);
  document.querySelectorAll('.vt-btn').forEach((b) => { b.classList.toggle('active', b.dataset.mode === m); b.setAttribute('aria-pressed', String(b.dataset.mode === m)); });
  $('viewToggle').style.display = currentFile ? '' : 'none';
  $('saveBtn').style.display = currentFile && m !== 'preview' ? '' : 'none';
}
function setViewMode(mode) {
  viewMode = mode; applyMode();
  if (mode !== 'edit') renderViewer();
  if (mode !== 'preview') { updateLineNumbersNow(); autoResizeEditor(); }
}
$('viewToggle').addEventListener('click', (e) => { const b = e.target.closest('.vt-btn'); if (b) setViewMode(b.dataset.mode); });

function updateBreakpoints() {
  const w = document.documentElement.clientWidth;
  const narrow = w < 560;
  document.body.classList.toggle('compact', w < 760);
  document.body.classList.toggle('tiny', w < 400);
  if (narrow !== document.body.classList.contains('narrow')) { document.body.classList.toggle('narrow', narrow); setSidebar(!narrow && !sidebarUserHidden); }
  const cw = $('content').clientWidth;
  const ok2 = cw >= 640;
  document.body.classList.toggle('no-split', !ok2);
  if (ok2 !== splitOk) { splitOk = ok2; applyMode(); if (currentFile) { renderViewer(); updateLineNumbersNow(); } }
}
new ResizeObserver(() => { updateBreakpoints(); if (currentFile) updateLineNumbers(); }).observe(document.documentElement);

// ==== SIDEBAR ====

let sidebarUserHidden = false;
function setSidebar(open) { $('sidebar').classList.toggle('collapsed', !open); }
$('sidebarToggleTop').addEventListener('click', () => {
  const open = $('sidebar').classList.contains('collapsed');
  setSidebar(open);
  if (open && $('sidebar').offsetWidth === 0) $('sidebar').style.width = '224px';
  if (!document.body.classList.contains('narrow')) sidebarUserHidden = !open;
});
function showSidebar() {
  if (!$('sidebar').classList.contains('collapsed')) return;
  setSidebar(true);
  if ($('sidebar').offsetWidth === 0) $('sidebar').style.width = '224px';
  if (!document.body.classList.contains('narrow')) sidebarUserHidden = false;
}
$('scrim').addEventListener('click', () => setSidebar(false));
const resizer = $('sidebarResizer');
let resizing = false;
resizer.addEventListener('mousedown', (e) => { e.preventDefault(); resizing = true; resizer.classList.add('active'); document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none'; });
document.addEventListener('mousemove', (e) => { if (resizing) { $('sidebar').style.width = clamp(e.clientX - $('mainLayout').getBoundingClientRect().left, 150, 420) + 'px'; $('sidebar').classList.remove('collapsed'); } });
document.addEventListener('mouseup', () => { if (!resizing) return; resizing = false; resizer.classList.remove('active'); document.body.style.cursor = ''; document.body.style.userSelect = ''; });

function sortedFiles() { return [...files].sort((a, b) => base(a).toLowerCase().localeCompare(base(b).toLowerCase())); }
function renderFileList() {
  const tree = $('fileTree');
  $('fileCount').textContent = String(files.length);
  if (!files.length) { tree.innerHTML = '<div class="side-empty">' + ic('notebook-pen') + '<span>還沒有筆記</span></div>'; return; }
  tree.innerHTML = sortedFiles().map((f) =>
    `<div class="file-item${currentFile && samePath(currentFile.path, f) ? ' active' : ''}" data-path="${esc(f)}" title="${esc(base(f))}">${ic('file-text')}<span class="file-name">${esc(base(f))}</span><button class="file-delete" data-del="${esc(f)}" title="刪除檔案" aria-label="刪除 ${esc(base(f))}">${ic('trash-2')}</button></div>`
  ).join('');
}
function renderOutline() {
  const wrap = $('outlineWrap');
  const hs = currentFile ? parseHeadings(currentText()) : [];
  wrap.style.display = hs.length ? '' : 'none';
  $('outlineCount').textContent = String(hs.length);
  $('outlineTree').innerHTML = hs.slice(0, 200).map((h) => `<div class="outline-item l${h.level}" data-line="${h.line}" style="padding-left:${8 + (h.level - 1) * 12}px" title="${esc(h.text)}">${ic('hash')}<span class="o-text">${esc(h.text)}</span></div>`).join('');
}
function renderAnnList() {
  const wrap = $('annWrap');
  const list = currentFile ? store.annotations.filter((a) => a.file === currentFile.name) : [];
  wrap.style.display = list.length ? '' : 'none';
  $('annCount').textContent = String(list.filter((a) => !a.resolved).length);
  $('annList').innerHTML = list.map((a) =>
    `<div class="ann-item${a.resolved ? ' resolved' : ''}" data-id="${esc(a.id)}" data-type="${esc(a.type)}" title="${esc(TYPE_ZH[a.type] || a.type)}">${ic(TYPE_ICON[a.type] || 'message-square')}<div class="ann-body">${a.lineStart ? `<div class="ann-meta">第 <span class="num">${a.lineStart}${a.lineEnd && a.lineEnd !== a.lineStart ? '–' + a.lineEnd : ''}</span> 行</div>` : ''}${a.selectedText ? `<div class="ann-quote">${esc(a.selectedText.slice(0, 80))}</div>` : ''}${a.note ? `<div class="ann-note">${esc(a.note)}</div>` : ''}</div><div class="ann-actions"><button data-act="resolve" title="${a.resolved ? '重新開啟' : '標為完成'}" aria-label="${a.resolved ? '重新開啟' : '標為完成'}">${ic(a.resolved ? 'rotate-ccw' : 'check')}</button><button data-act="delete" title="刪除註解" aria-label="刪除註解">${ic('trash-2')}</button></div></div>`
  ).join('');
}
function renderSidebar() { renderFileList(); renderOutline(); renderAnnList(); }

$('outlineTree').addEventListener('click', (e) => {
  const it = e.target.closest('.outline-item'); if (!it) return;
  const line = parseInt(it.dataset.line, 10);
  const bl = blocksInRange(line, line);
  if (bl.length && effectiveMode() !== 'edit') { scrollViewerTo(bl[0], 0.08); flashEls([bl[0]]); }
  if (effectiveMode() !== 'preview') editorBand(line, line, true, null);
  if (document.body.classList.contains('narrow')) setSidebar(false);
});
$('annList').addEventListener('click', (e) => {
  const item = e.target.closest('.ann-item'); if (!item) return;
  const id = item.dataset.id;
  const act = e.target.closest('[data-act]');
  const a = store.annotations.find((x) => x.id === id); if (!a) return;
  if (act && act.dataset.act === 'resolve') {
    a.resolved = !a.resolved; a.updatedAt = Date.now(); save(); renderViewer(); renderAnnList(); broadcastState();
    notify('annotation-resolved', `User ${a.resolved ? 'resolved' : 'reopened'} the ${a.type} annotation ${a.id} on "${a.file}"${a.note ? ': ' + a.note.slice(0, 80) : ''}.`, { annotation: annCompact(a) });
  } else if (act && act.dataset.act === 'delete') {
    store.annotations = store.annotations.filter((x) => x.id !== id); save(); renderViewer(); renderAnnList(); broadcastState();
    notify('annotation-deleted', `User deleted the ${a.type} annotation ${a.id} on "${a.file}".`, { annotation: annCompact(a) });
  } else { flashAnnotation(id, false); if (document.body.classList.contains('narrow')) setSidebar(false); }
});

$('fileTree').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-del]');
  if (del) { e.stopPropagation(); confirmDelete(del.dataset.del); return; }
  const item = e.target.closest('.file-item');
  if (!item || !item.dataset.path) return;
  if (document.body.classList.contains('narrow')) setSidebar(false);
  if (currentFile && samePath(currentFile.path, item.dataset.path)) return;
  const r = await openFile(item.dataset.path, { user: true });
  if (r.error) showToast(r.error, 'error');
});

// ---- New file (inline input: prompt() is unavailable in the sandboxed panel) ----
$('newFileBtn').addEventListener('click', () => {
  const row = $('newFileRow');
  showSidebar();
  row.style.display = row.style.display === 'none' ? '' : 'none';
  if (row.style.display !== 'none') { $('newFileInput').value = ''; safeFocus($('newFileInput')); }
});
$('newFileInput').addEventListener('keydown', async (e) => {
  if (e.key === 'Escape') { $('newFileRow').style.display = 'none'; return; }
  if (e.key !== 'Enter') return;
  const name = $('newFileInput').value.trim();
  if (!name) return;
  $('newFileRow').style.display = 'none';
  if (document.body.classList.contains('narrow')) setSidebar(false);
  await createNewDoc(name);
});
async function createNewDoc(name) {
  const fname = cleanFileName(name);
  if (!fname) { showToast('檔名不合法，請換一個名稱。', 'error'); return; }
  if (!workspacePath) { showToast('工作區還沒準備好，請稍候再試。', 'error'); return; }
  const existing = files.find((f) => base(f).toLowerCase() === fname.toLowerCase());
  if (existing) { await openFile(existing, { user: true }); return; }
  await flushSave();
  const path = workspacePath + fname;
  const content = `# ${fname.replace(EXTS, '').replace(/[-_]/g, ' ')}\n\n`;
  const w = await writeText(path, content);
  if (w.error) { showToast(w.error, 'error'); return; }
  await showDoc(path, fname, content);
  setViewMode(viewMode === 'preview' ? 'split' : viewMode === 'edit' ? 'edit' : 'split');
  safeFocus($('editor'));
  notify('doc-created', `User created "${fname}".`, { name: fname });
}

// ---- Upload ----
$('uploadBtn').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (!workspacePath) { showToast('工作區還沒準備好，請稍候再試。', 'error'); return; }
  if (file.size > MAX_DOC_BYTES) { showToast('檔案超過 1 MB，請拆成較小的檔案。', 'error'); return; }
  const fname = cleanFileName(file.name);
  if (!fname) { showToast('檔名不合法，請換一個名稱。', 'error'); return; }
  const content = norm(await file.text());
  await flushSave();
  const w = await writeText(workspacePath + fname, content);
  if (w.error) { showToast(w.error, 'error'); return; }
  await showDoc(workspacePath + fname, fname, content);
  notify('file-uploaded', `User uploaded "${fname}" (${countLines(content)} lines) and opened it.`, { name: fname, lines: countLines(content) });
});

// ---- Delete ----
let pendingDelete = null;
function confirmDelete(p) { pendingDelete = p; $('deleteFileName').textContent = base(p); $('deleteModal').style.display = 'block'; safeFocus($('deleteCancel')); }
function closeDelete() { pendingDelete = null; $('deleteModal').style.display = 'none'; }
$('deleteConfirm').addEventListener('click', async () => {
  const p = pendingDelete; closeDelete();
  if (!p) return;
  try { await mup.deleteFile(p); } catch {}
  files = files.filter((f) => !samePath(f, p)); docCache.delete(p);
  store.annotations = store.annotations.filter((a) => a.file !== base(p)); save();
  if (currentFile && samePath(currentFile.path, p)) { currentFile = null; dirty = false; $('editor').value = ''; applyMode(); renderViewer(); updateStatus(); }
  renderSidebar(); broadcastState();
  notify('file-deleted', `User deleted "${base(p)}" from the workspace.`, { name: base(p) });
});
$('deleteCancel').addEventListener('click', closeDelete);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (pendingDelete) closeDelete(); hideAnnotationUI(); } });

// ==== FILE I/O ====

function cleanFileName(name) {
  let n = base(String(name).trim().replace(/^["']+|["']+$/g, '')).replace(/[:*?"<>|]/g, '_').replace(/^\.+/, '').trim();
  if (!n) return null;
  if (!EXTS.test(n)) n += '.md';
  return n.length > 120 ? null : n;
}
function describeIO(e, name) {
  const m = String(e && e.message || '');
  if (/ENOENT|no such file|not found/i.test(m)) return `"${name}" was not found.`;
  if (/Access denied/i.test(m)) return `Access to "${name}" was denied: files must be in the workspace folder or inside the host's working directory.`;
  if (/too large/i.test(m)) return `"${name}" is larger than the 1 MB limit.`;
  if (/Rate limit/i.test(m)) return 'The host is rate-limiting file access. Wait a second and try again.';
  if (/Subdirectories/i.test(m)) return 'The workspace is flat: subfolders are not allowed. Use a plain file name.';
  return `"${name}" could not be accessed.`;
}
async function readText(path, name) {
  try { const t = norm(await mup.readFile(path)); docCache.set(path, t); return { text: t }; }
  catch (e) { return { error: describeIO(e, name || base(path)) }; }
}
async function writeText(path, content) {
  if (byteLen(content) > MAX_DOC_BYTES) return { error: `The document would be larger than 1 MB (${Math.round(byteLen(content) / 1024)} KB), which is more than this panel can read back. Split it into several files.` };
  try { await mup.writeFile(path, content); docCache.set(path, content); return {}; }
  catch (e) { return { error: describeIO(e, base(path)).replace('could not be accessed', 'could not be written') }; }
}

// Resolve a file reference (name or path) against the known workspace files.
function resolveDoc(input) {
  if (typeof input !== 'string' || !input.trim()) return { missing: true };
  const p = input.trim().replace(/^["']+|["']+$/g, '');
  if (isAbs(p)) {
    const hit = files.find((f) => samePath(f, p));
    return { path: hit || p, name: base(p), known: !!hit };
  }
  const name = base(p.replace(/\\/g, '/'));
  const lower = name.toLowerCase();
  const hit = files.find((f) => base(f).toLowerCase() === lower) || (!EXTS.test(name) ? files.find((f) => base(f).toLowerCase() === lower + '.md') : null);
  if (hit) return { path: hit, name: base(hit), known: true };
  const fname = EXTS.test(name) ? name : name + '.md';
  return { path: workspacePath ? workspacePath + fname : null, name: fname, known: false };
}
function listNames() { const n = sortedFiles().map(base); return n.length ? n.slice(0, 20).join(', ') + (n.length > 20 ? ', ...' : '') : '(none yet)'; }
function notFound(name) { return `There is no document "${name}". Files in the workspace: ${listNames()}. To make a new one use createDoc {"name":"${name.replace(EXTS, '')}","content":"# Title"}.`; }

// Resolve and read a document for a read-style function. Returns { doc, text } or { error }.
async function loadDocFor(input, { allowCurrent, param = 'path' } = {}) {
  let ref = input;
  if ((typeof ref !== 'string' || !ref.trim()) && allowCurrent && currentFile) ref = currentFile.path;
  if (typeof ref !== 'string' || !ref.trim()) return { error: allowCurrent ? `No file is open and no ${param} was given. Pass the file name, for example {"${param}":"notes.md"}; importFolder lists the files.` : 'path is required: a file name such as "notes.md". Example: {"path":"notes.md"}' };
  const doc = resolveDoc(ref);
  if (currentFile && samePath(currentFile.path, doc.path || '')) return { doc: { path: currentFile.path, name: currentFile.name }, text: currentText() };
  if (!doc.known && !doc.path) return { error: notFound(doc.name) };
  const r = await readText(doc.path, doc.name);
  if (r.error) return { error: /not found/.test(r.error) ? notFound(doc.name) : r.error };
  return { doc, text: r.text };
}

// ==== DOCUMENT DISPLAY ====

async function showDoc(path, name, content) {
  currentFile = { path, name, content };
  docCache.set(path, content);
  dirty = false; clearTimeout(saveTimer); lastSavedText = content; setSaveState('');
  $('editor').value = content;
  recentFiles = [name, ...recentFiles.filter((n) => n !== name)].slice(0, 5);
  if (!files.some((f) => samePath(f, path))) files.push(path);
  selection = null; hideAnnotationUI();
  applyMode(); renderViewer(); updateLineNumbersNow(); autoResizeEditor(); renderSidebar(); updateStatus(); broadcastState();
  viewer.scrollTop = 0; $('editorWrap').scrollTop = 0;
  $('topTitle').textContent = name; $('topTitle').title = path;
}
async function openFile(path, opts = {}) {
  await flushSave();
  const name = base(path);
  const r = await readText(path, name);
  if (r.error) return { error: r.error };
  await showDoc(path, name, r.text);
  if (opts.user) notify('file-opened', `User opened "${name}" (${countLines(r.text)} lines, ${parseHeadings(r.text).length} headings).`, { name, lines: countLines(r.text) });
  return { ok: true };
}
function updateStatus() {
  if (!currentFile) { $('statusInfo').innerHTML = '<span class="st">' + ic('file-text') + '<span>尚未開啟</span></span>'; $('topTitle').textContent = ''; $('topTitle').title = ''; return; }
  const text = currentText(), n = store.annotations.filter((a) => a.file === currentFile.name && !a.resolved).length;
  const part = (icon, v, unit) => `<span class="st">${ic(icon)}<span><span class="num">${v}</span>${unit ? ' ' + unit : ''}</span></span>`;
  $('statusInfo').innerHTML = part('list', countLines(text), '行') + part('type', text.length.toLocaleString(), '字') + (n ? part('message-square', n, '') : '');
}

// ==== EDITOR ====

const editorEl = $('editor'), lineNumEl = $('lineNumbers');
let lineNumTimer = null;
function updateLineNumbers() { clearTimeout(lineNumTimer); lineNumTimer = setTimeout(updateLineNumbersNow, 50); }
function updateLineNumbersNow() {
  if ($('editorWrap').offsetParent === null) return;
  const lines = editorEl.value.split('\n');
  if (lines.length > 2500) { lineNumEl.innerHTML = lines.map((_, i) => `<div>${i + 1}</div>`).join(''); return; }
  const mirror = $('editorMirror');
  mirror.style.width = editorEl.clientWidth + 'px';
  mirror.innerHTML = lines.map((l) => `<div>${esc(l) || '&nbsp;'}</div>`).join('');
  const hs = [...mirror.children].map((d) => d.offsetHeight);
  mirror.replaceChildren();
  lineNumEl.innerHTML = hs.map((h, i) => `<div style="height:${h}px">${i + 1}</div>`).join('');
}
function autoResizeEditor() {
  if ($('editorWrap').offsetParent === null) return;
  editorEl.style.height = '0';
  editorEl.style.height = Math.max(editorEl.scrollHeight, $('editorWrap').clientHeight) + 'px';
}

let saveTimer = null;
function setSaveState(s) {
  const el = $('saveState');
  el.className = s;
  el.title = s === 'dirty' ? '尚未儲存' : s === 'saved' ? '已儲存' : s === 'failed' ? '儲存失敗' : '';
  el.innerHTML = s === 'dirty' ? ic('circle-dot') + '未存' : s === 'saved' ? ic('circle-check') + '已存' : s === 'failed' ? ic('circle-alert') + '失敗' : '';
}
function markDirty() {
  dirty = true; setSaveState('dirty');
  clearTimeout(saveTimer); saveTimer = setTimeout(() => saveCurrent(), 900);
  updateLineNumbers(); autoResizeEditor(); updateStatus();
  if (effectiveMode() === 'split') schedulePreview();
}
editorEl.addEventListener('input', markDirty);

async function flushSave() { if (dirty && currentFile) { clearTimeout(saveTimer); await saveCurrent(); } }
async function saveCurrent() {
  clearTimeout(saveTimer);
  if (!currentFile || !dirty) return;
  const text = norm(editorEl.value), file = currentFile;
  const w = await writeText(file.path, text);
  if (w.error) { setSaveState('failed'); showToast(w.error, 'error'); return; }
  if (currentFile !== file) return;
  const prev = lastSavedText;
  currentFile.content = text; lastSavedText = text;
  if (editorEl.value === text || norm(editorEl.value) === text) { dirty = false; setSaveState('saved'); setTimeout(() => { if (!dirty) setSaveState(''); }, 2000); }
  renderOutline(); updateStatus(); broadcastState();
  const a = prev.split('\n'), b = text.split('\n');
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  // Saving happens after every short pause; tell the model only once typing has really stopped.
  editNotice = { name: file.name, lines: countLines(text), first: editNotice && editNotice.name === file.name ? Math.min(editNotice.first, i + 1) : i + 1 };
  clearTimeout(editNoticeTimer);
  editNoticeTimer = setTimeout(() => {
    const n = editNotice; editNotice = null;
    if (n) notify('doc-edited', `User edited "${n.name}" (${n.lines} lines now, first change near line ${n.first}). Use getSection or readDoc to read the current text.`, { name: n.name, lines: n.lines, firstChangedLine: n.first });
  }, 5000);
}
let editNotice = null, editNoticeTimer = null;
$('saveBtn').addEventListener('click', () => { if (currentFile) { dirty = true; saveCurrent(); } });

editorEl.addEventListener('keydown', (e) => {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'Tab') { e.preventDefault(); insertText('  '); return; }
  if (ctrl && e.key === 's') { e.preventDefault(); dirty = true; saveCurrent(); return; }
  if (ctrl && e.key === 'b') { e.preventDefault(); wrapSelection('**', '**'); return; }
  if (ctrl && e.key === 'i') { e.preventDefault(); wrapSelection('*', '*'); return; }
  if (ctrl && e.key === 'k') { e.preventDefault(); wrapSelection('[', '](url)'); return; }
  if (ctrl && e.key === '`') { e.preventDefault(); wrapSelection('`', '`'); return; }
  if (ctrl && e.shiftKey && e.key === 'K') { e.preventDefault(); wrapSelection('\n```\n', '\n```\n'); return; }
});
function insertText(text) {
  const s = editorEl.selectionStart;
  editorEl.value = editorEl.value.substring(0, s) + text + editorEl.value.substring(editorEl.selectionEnd);
  editorEl.selectionStart = editorEl.selectionEnd = s + text.length;
  markDirty();
}
function wrapSelection(before, after) {
  const start = editorEl.selectionStart, end = editorEl.selectionEnd;
  const selected = editorEl.value.substring(start, end) || 'text';
  editorEl.value = editorEl.value.substring(0, start) + before + selected + after + editorEl.value.substring(end);
  editorEl.selectionStart = start + before.length; editorEl.selectionEnd = start + before.length + selected.length;
  markDirty(); safeFocus(editorEl);
}

// Text the user selects in the editor
let editorSelTimer = null;
function onEditorSelect() {
  clearTimeout(editorSelTimer);
  editorSelTimer = setTimeout(() => {
    if (!currentFile) return;
    const s = editorEl.selectionStart, e2 = editorEl.selectionEnd;
    const text = editorEl.value.substring(s, e2);
    if (!text.trim()) { if (selection) { selection = null; broadcastState(); } return; }
    const lineStart = (editorEl.value.substring(0, s).match(/\n/g) || []).length + 1;
    const lineEnd = lineStart + (text.replace(/\n+$/, '').match(/\n/g) || []).length;
    if (selection && selection.text === text.slice(0, 2000) && selection.lineStart === lineStart) return;
    selection = { text: text.slice(0, 2000), lineStart, lineEnd };
    broadcastState();
    notify('text-selected', `User selected text in the editor of "${currentFile.name}" (lines ${lineStart}-${lineEnd}): "${text.slice(0, 120).replace(/\s+/g, ' ')}"`, { name: currentFile.name, lineStart, lineEnd });
  }, 500);
}
editorEl.addEventListener('mouseup', onEditorSelect);
editorEl.addEventListener('keyup', (e) => { if (e.shiftKey) onEditorSelect(); });
for (const el of [viewer, $('editorWrap')]) el.addEventListener('scroll', () => { clearTimeout(scrollTimer); scrollTimer = setTimeout(broadcastState, 600); }, { passive: true });
let scrollTimer = null;

// ==== PREVIEW INTERACTION ====

viewer.addEventListener('click', (e) => {
  const badge = e.target.closest('.ann-badge,.annotation-mark');
  if (badge) {
    const id = badge.dataset.annRef || badge.dataset.ann;
    const li = document.querySelector(`.ann-item[data-id="${id}"]`);
    if (li) { if (!document.body.classList.contains('narrow') && $('sidebar').classList.contains('collapsed')) setSidebar(true); li.scrollIntoView({ block: 'nearest' }); flashEls([li]); }
    return;
  }
  const link = e.target.closest('a');
  if (!link) return;
  const href = link.getAttribute('href');
  if (!href) return;
  e.preventDefault();
  if (/^https?:\/\//i.test(href)) { try { window.top.open(href, '_blank', 'noopener'); } catch { window.open(href, '_blank', 'noopener'); } return; }
  if (href.startsWith('#')) {
    const target = viewer.querySelector('[id="' + CSS.escape(decodeURIComponent(href.slice(1))) + '"]');
    if (target) { scrollViewerTo(target, 0.08); flashEls([target.closest('.md-block') || target]); }
    return;
  }
  if (EXTS.test(href.split('#')[0])) {
    const r = resolveDoc(decodeURIComponent(href.split('#')[0]));
    if (r.known) openFile(r.path, { user: true }).then((x) => { if (x.error) showToast(x.error, 'error'); });
    else showToast(`工作區裡沒有「${r.name}」，請確認檔名。`, 'error');
  }
});

// ---- User annotations ----
function blockLines(node) {
  const el = node && (node.nodeType === 1 ? node : node.parentElement);
  const b = el && el.closest ? el.closest('.md-block') : null;
  return b ? { l1: +b.dataset.l1, l2: +b.dataset.l2 } : null;
}
function hideAnnotationUI() { $('annotationToolbar').style.display = 'none'; $('noteModal').style.display = 'none'; pendingAnnType = null; }
function onViewerSelect() {
  const sel = window.getSelection();
  const text = sel && !sel.isCollapsed ? sel.toString().trim() : '';
  const tb = $('annotationToolbar');
  if (!text || !currentFile || !sel.rangeCount || !viewer.contains(sel.anchorNode)) { tb.style.display = 'none'; if (selection && !text) { selection = null; broadcastState(); } return; }
  const rect = sel.getRangeAt(0).getBoundingClientRect();
  tb.style.display = 'flex';
  const w = tb.offsetWidth || 190;
  tb.style.left = clamp(rect.left + rect.width / 2 - w / 2, 4, window.innerWidth - w - 4) + 'px';
  tb.style.top = (rect.top > 44 ? rect.top - 38 : Math.min(window.innerHeight - 40, rect.bottom + 8)) + 'px';
  const a = blockLines(sel.anchorNode), f = blockLines(sel.focusNode) || a;
  let lineStart = a ? Math.min(a.l1, f.l1) : 1, lineEnd = a ? Math.max(a.l2, f.l2) : 1;
  const lines = currentText().split('\n');
  const first = text.split('\n')[0].trim().slice(0, 24), last = text.split('\n').pop().trim().slice(-24);
  const li = first ? lines.findIndex((l, i) => i + 1 >= lineStart && i + 1 <= lineEnd && l.includes(first)) : -1;
  if (li >= 0) lineStart = li + 1;
  let lj = -1; for (let i = Math.min(lineEnd, lines.length) - 1; i >= lineStart - 1; i--) { if (last && lines[i].includes(last)) { lj = i; break; } }
  if (lj >= 0) lineEnd = Math.max(lineStart, lj + 1);
  selection = { text: text.slice(0, 2000), lineStart, lineEnd };
  broadcastState();
  notify('text-selected', `User selected text in "${currentFile.name}" (lines ${lineStart}-${lineEnd}): "${text.slice(0, 120).replace(/\s+/g, ' ')}"`, { name: currentFile.name, lineStart, lineEnd, text: text.slice(0, 500) });
}
viewer.addEventListener('mouseup', () => setTimeout(onViewerSelect, 0));
viewer.addEventListener('touchend', () => setTimeout(onViewerSelect, 300));

let pendingAnnType = null;
$('annotationToolbar').addEventListener('mousedown', (e) => e.preventDefault());
$('annotationToolbar').addEventListener('click', (e) => {
  const btn = e.target.closest('button'); if (!btn || !selection || !currentFile) return;
  const type = btn.dataset.type;
  if (type === 'highlight') { addAnnotation(type, ''); $('annotationToolbar').style.display = 'none'; return; }
  pendingAnnType = type;
  const tb = $('annotationToolbar'), modal = $('noteModal');
  modal.style.display = 'flex';
  const w = modal.offsetWidth || 380;
  modal.style.left = clamp(parseInt(tb.style.left, 10) || 8, 4, window.innerWidth - w - 4) + 'px';
  modal.style.top = clamp((parseInt(tb.style.top, 10) || 40) - 44, 4, window.innerHeight - 56) + 'px';
  tb.style.display = 'none';
  $('noteInput').value = ''; $('noteInput').placeholder = `寫下${TYPE_ZH[type]}的內容…`; safeFocus($('noteInput'));
});
function saveNote() { if (pendingAnnType && selection) addAnnotation(pendingAnnType, $('noteInput').value.trim()); $('noteModal').style.display = 'none'; pendingAnnType = null; }
$('noteSave').addEventListener('click', saveNote);
$('noteCancel').addEventListener('click', () => { $('noteModal').style.display = 'none'; pendingAnnType = null; });
$('noteInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveNote(); if (e.key === 'Escape') { $('noteModal').style.display = 'none'; pendingAnnType = null; } });

function addAnnotation(type, note) {
  if (!selection || !currentFile) return;
  const ann = { id: `ann_${nextAnnId++}`, file: currentFile.name, type, lineStart: selection.lineStart, lineEnd: selection.lineEnd, selectedText: selection.text.slice(0, 500), note, resolved: false, createdAt: Date.now(), updatedAt: Date.now() };
  store.annotations.push(ann); save();
  window.getSelection().removeAllRanges(); selection = null;
  renderViewer(); renderAnnList(); updateStatus(); broadcastState();
  notify('annotation-created', `User added a ${TYPE_LABEL[type]} annotation (${ann.id}) on "${ann.file}" line${ann.lineEnd !== ann.lineStart ? 's ' + ann.lineStart + '-' + ann.lineEnd : ' ' + ann.lineStart}: "${ann.selectedText.slice(0, 80).replace(/\s+/g, ' ')}"${note ? `, note: "${note.slice(0, 300)}"` : ', no note'}. The user just made this annotation.`, { annotation: annCompact(ann) });
}

// ==== WORKSPACE ====

async function scanWorkspace() {
  try {
    const ws = await mup.registerWorkspace({ fileTypes: ['.md', '.mdx', '.txt', '.markdown'], dedicated: true });
    workspacePath = ws.workspacePath;
    const found = (ws.files || []).filter((f) => EXTS.test(f));
    const keep = files.filter((f) => !found.some((g) => samePath(g, f)) && currentFile && samePath(currentFile.path, f));
    files = [...found, ...keep];
    renderSidebar();
    return true;
  } catch (e) { console.warn('[markdown] workspace scan failed', e); return false; }
}
async function prewarm() {
  let n = 0;
  for (const f of files) {
    if (n >= 14) break;
    if (docCache.has(f)) continue;
    n++; await readText(f); await new Promise((r) => setTimeout(r, 70));
  }
}

// ==== MUP FUNCTIONS ====

function outlineText(hs, max = 14) {
  return hs.slice(0, max).map((h) => `${'#'.repeat(h.level)} ${h.text.slice(0, 50)} (L${h.line})`).join(' | ') + (hs.length > max ? ` | ... +${hs.length - max} more` : '');
}
function docSummary(name, text) {
  const hs = parseHeadings(text);
  return { name, lines: countLines(text), headings: hs.slice(0, 40).map((h) => ({ level: h.level, text: h.text.slice(0, 80), line: h.line })) };
}

// Chunking for readDoc/getSection: returns the result data for text[offset .. offset+maxChars).
function chunkData(text, offset, maxChars, extra, firstLine) {
  const total = text.length;
  let len = Math.min(maxChars, total - offset), data;
  for (;;) {
    const chunk = text.slice(offset, offset + len);
    const pre = text.slice(0, offset);
    const l1 = firstLine + (pre.match(/\n/g) || []).length;
    const l2 = l1 + (chunk.replace(/\n+$/, '').match(/\n/g) || []).length;
    const more = offset + chunk.length < total;
    data = { ...extra, content: chunk, firstLine: l1, lastLine: l2, offset, returned: chunk.length, totalChars: total, hasMore: more, nextOffset: more ? offset + chunk.length : null };
    if (JSON.stringify(data).length <= DATA_BUDGET || len <= 200) break;
    len = Math.floor(len * 0.85);
  }
  return data;
}
function readParams(p) {
  let offset = 0, maxChars = 3500;
  if (p.offset !== undefined && p.offset !== null) { offset = toInt(p.offset); if (!Number.isFinite(offset) || offset < 0) return { error: `offset must be a whole number >= 0, got ${JSON.stringify(p.offset)}. Example: {"offset":3500}` }; }
  if (p.maxChars !== undefined && p.maxChars !== null) { const m = toInt(p.maxChars); if (!Number.isFinite(m) || m < 1) return { error: `maxChars must be a whole number (200-6000), got ${JSON.stringify(p.maxChars)}. Example: {"maxChars":2000}` }; maxChars = clamp(m, 200, 6000); }
  return { offset, maxChars };
}
const pathArg = (p) => p.path ?? p.file ?? p.filePath ?? p.name;

reg('loadFile', async (p, source) => {
  const raw = pathArg(p);
  if (typeof raw !== 'string' || !raw.trim()) return bad('path is required: the file name in the workspace. Example: {"path":"notes.md"} (importFolder lists the files).');
  if (!workspacePath) await scanWorkspace();
  const r = await loadDocFor(raw);
  if (r.error) return bad(r.error);
  if (!(currentFile && samePath(currentFile.path, r.doc.path) && !dirty)) { await openFile(r.doc.path); }
  if (fromModel(source)) showToast(`開啟了 ${r.doc.name}`);
  const t = currentText(), hs = parseHeadings(t);
  return ok(`Opened "${r.doc.name}" (${nLines(countLines(t))}, ${hs.length} heading${hs.length === 1 ? '' : 's'}). ${outlineText(hs, 8)}`, docSummary(r.doc.name, t));
});

reg('getContext', async () => {
  const files_ = sortedFiles().map(base);
  if (!currentFile) return ok(`No file is open. ${files_.length} file${files_.length === 1 ? '' : 's'} in the workspace: ${files_.slice(0, 20).join(', ') || '(none)'}.`, { currentFile: null, files: files_.slice(0, 60), recentFiles, openAnnotations: [] });
  const t = currentText(), vr = visibleRange(), h = vr ? headingAt(vr.start) : null;
  const open = openAnnotations(currentFile.name);
  const data = {
    currentFile: currentFile.name, lines: countLines(t), headings: parseHeadings(t).length, unsaved: dirty, viewMode: effectiveMode(),
    selection: selection ? { ...selection, text: selection.text.slice(0, 600) } : null,
    visibleRange: vr, nearestHeading: h ? { text: h.text, line: h.line } : null,
    openAnnotations: open.slice(0, 12).map(annCompact), openAnnotationCount: open.length,
    recentFiles, files: files_.slice(0, 60),
  };
  const parts = [`"${currentFile.name}" is open (${data.lines} lines${dirty ? ', unsaved edits' : ''}, ${effectiveMode()} view)`];
  if (vr) parts.push(`lines ${vr.start}-${vr.end} visible${h ? ` under "${h.text.slice(0, 40)}"` : ''}`);
  if (selection) parts.push(`user selected lines ${selection.lineStart}-${selection.lineEnd}: "${selection.text.slice(0, 100).replace(/\s+/g, ' ')}"`);
  parts.push(`${open.length} open annotation${open.length === 1 ? '' : 's'}`);
  return ok(parts.join('; ') + '.', data);
});

reg('importFolder', async () => {
  docCache.clear();
  if (!(await scanWorkspace())) return bad('The workspace folder could not be scanned. Try again in a moment.');
  prewarm();
  const names = sortedFiles().map(base);
  return ok(names.length ? `${names.length} file${names.length === 1 ? '' : 's'} in the workspace: ${names.slice(0, 30).join(', ')}.` : 'The workspace has no documents yet. Create one with createDoc {"name":"notes","content":"# Notes"}.', { files: names.slice(0, 80) });
});

reg('search', async (p, source) => {
  const raw = p.query ?? p.text ?? p.q;
  if (typeof raw !== 'string' || !raw.trim()) return bad('query is required: the text to look for. Example: {"query":"attention"}');
  let max = 20;
  if (p.maxResults !== undefined && p.maxResults !== null) { const m = toInt(p.maxResults); if (!Number.isFinite(m) || m < 1) return bad(`maxResults must be a whole number from 1 to 50, got ${JSON.stringify(p.maxResults)}. Example: {"query":"${raw.trim()}","maxResults":10}`); max = clamp(m, 1, 50); }
  if (!workspacePath) await scanWorkspace();
  const q = raw.trim().toLowerCase();
  let scope = sortedFiles();
  if (p.path !== undefined && p.path !== null && p.path !== '') {
    const d = resolveDoc(String(p.path));
    const hit = scope.find((f) => samePath(f, d.path || ''));
    if (!hit) return bad(notFound(d.name));
    scope = [hit];
  }
  const hits = [];
  let total = 0, unread = 0, readCount = 0;
  for (const f of scope) {
    const name = base(f);
    if (!p.path && name.toLowerCase().includes(q)) { total++; hits.push({ type: 'file', file: name }); }
    let text = currentFile && samePath(currentFile.path, f) ? currentText() : docCache.get(f);
    if (text === undefined) {
      if (readCount >= 14) { unread++; continue; }
      readCount++; const r = await readText(f); if (r.error) continue; text = r.text;
      if (readCount % 8 === 0) await new Promise((res) => setTimeout(res, 400));
    }
    const lines = text.split('\n'), hs = parseHeadings(text);
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].toLowerCase().includes(q)) continue;
      total++;
      let heading = null; for (const h of hs) { if (h.line <= i + 1) heading = h.text; else break; }
      hits.push({ type: 'content', file: name, line: i + 1, text: lines[i].trim().slice(0, 140), heading });
      if (total >= 400) break;
    }
  }
  for (const a of store.annotations) {
    if (p.path && !scope.some((f) => base(f) === a.file)) continue;
    if ((a.note || '').toLowerCase().includes(q) || (a.selectedText || '').toLowerCase().includes(q)) { total++; hits.push({ type: 'annotation', file: a.file, id: a.id, line: a.lineStart, text: (a.note || a.selectedText || '').slice(0, 140), annotationType: a.type }); }
  }
  const results = [];
  for (const h of hits) { if (results.length >= max) break; results.push(h); if (JSON.stringify(results).length > DATA_BUDGET - 500) { results.pop(); break; } }
  if (fromModel(source)) showToast(`搜尋了「${raw.trim().slice(0, 24)}」，共 ${total} 筆`);
  const note = (results.length < total ? ` Showing the first ${results.length}; narrow the query or raise maxResults (max 50).` : '') + (unread ? ` ${unread} file(s) were not searched (read limit); call search again with path set to that file.` : '');
  return ok(`${total} hit${total === 1 ? '' : 's'} for "${raw.trim()}"${total ? ' in ' + [...new Set(hits.map((h) => h.file))].slice(0, 8).join(', ') : ''}.${note}${total === 0 ? ' Try a shorter query, or importFolder if files were added outside the panel.' : ''}`, { query: raw.trim(), total, shown: results.length, results });
});

reg('annotate', async (p, source) => {
  const sub = String(p.subAction ?? p.action ?? p.op ?? '').toLowerCase();
  if (!['create', 'update', 'resolve', 'delete', 'list'].includes(sub)) return bad(`subAction must be one of create, update, resolve, delete, list${sub ? ` (got "${sub}")` : ''}. Example: {"subAction":"create","type":"todo","lineStart":12,"note":"check this"}`);
  const normId = (v) => { const s = String(v ?? '').trim(); return /^\d+$/.test(s) ? 'ann_' + s : s; };
  if (sub === 'list') {
    let list = store.annotations;
    const fp = p.filePath ?? p.path ?? p.file;
    if (typeof fp === 'string' && fp.trim()) { const d = resolveDoc(fp); list = list.filter((a) => a.file === d.name); }
    const out = [];
    for (const a of list) { if (out.length >= 60) break; out.push(annCompact(a)); if (JSON.stringify(out).length > DATA_BUDGET - 500) { out.pop(); break; } }
    return ok(`${list.length} annotation${list.length === 1 ? '' : 's'}${list.length > out.length ? ` (showing ${out.length}; pass filePath to narrow)` : ''}.`, { total: list.length, annotations: out });
  }
  if (sub === 'create') {
    return serial(async () => {
      const fp = p.filePath ?? p.path ?? p.file;
      const r = await loadDocFor(typeof fp === 'string' && fp.trim() ? fp : undefined, { allowCurrent: true, param: 'filePath' });
      if (r.error) return bad(r.error);
      const lines = r.text.split('\n'), total = countLines(r.text);
      let type = p.type === undefined || p.type === null || p.type === '' ? (p.note ? 'note' : 'highlight') : String(p.type).toLowerCase();
      if (type === 'todos' || type === 'task') type = 'todo';
      if (!TYPES.includes(type)) return bad(`type must be one of ${TYPES.join(', ')}, got ${JSON.stringify(p.type)}. Example: {"subAction":"create","type":"question","lineStart":4}`);
      let ls = p.lineStart === undefined || p.lineStart === null ? NaN : toInt(p.lineStart), le = p.lineEnd === undefined || p.lineEnd === null ? NaN : toInt(p.lineEnd);
      let text = typeof p.selectedText === 'string' ? p.selectedText.trim() : '';
      if (p.lineStart !== undefined && p.lineStart !== null && !Number.isFinite(ls)) return bad(`lineStart must be a whole number, got ${JSON.stringify(p.lineStart)}. "${r.doc.name}" has ${total} lines. Example: {"subAction":"create","lineStart":3}`);
      if (!Number.isFinite(ls) && !text) return bad(`Say where to annotate: give lineStart (and optionally lineEnd) or selectedText. "${r.doc.name}" has ${total} lines. Example: {"subAction":"create","type":"todo","lineStart":3,"note":"verify"} or {"subAction":"create","selectedText":"exact words from the text"}`);
      if (text) {
        const nt = text.replace(/\s+/g, ' ');
        let hitLine = -1;
        const from = Number.isFinite(ls) ? ls - 1 : 0;
        for (let pass = 0; pass < 2 && hitLine < 0; pass++) {
          for (let i = pass === 0 ? from : 0; i < lines.length; i++) { if (lines[i].replace(/\s+/g, ' ').includes(nt)) { hitLine = i; break; } }
        }
        if (hitLine < 0) {
          const joined = r.text.replace(/\s+/g, ' ');
          if (!joined.includes(nt)) return bad(`selectedText was not found in "${r.doc.name}". Copy the words exactly as they appear in the source (use readDoc or getSection), or use lineStart instead. Example: {"subAction":"create","lineStart":3,"note":"..."}`);
          hitLine = Number.isFinite(ls) ? ls - 1 : 0;
        }
        if (!Number.isFinite(ls)) ls = hitLine + 1;
        if (!Number.isFinite(le)) le = ls + (text.match(/\n/g) || []).length;
      }
      if (ls < 1 || ls > total) return bad(`lineStart ${ls} is outside "${r.doc.name}", which has ${total} lines (valid 1-${total}). Example: {"subAction":"create","lineStart":${Math.min(3, total)}}`);
      if (!Number.isFinite(le)) le = ls;
      if (le < ls) [ls, le] = [le, ls];
      le = Math.min(le, total);
      const ann = { id: `ann_${nextAnnId++}`, file: r.doc.name, type, lineStart: ls, lineEnd: le, selectedText: text.slice(0, 500), note: typeof p.note === 'string' ? p.note.slice(0, 500) : (p.note == null ? '' : String(p.note).slice(0, 500)), resolved: false, createdAt: Date.now(), updatedAt: Date.now() };
      store.annotations.push(ann); save();
      await ensureShown(r.doc, r.text);
      renderViewer(); renderAnnList(); updateStatus(); broadcastState();
      if (fromModel(source)) { showToast(`在第 ${ls} 行加了${TYPE_ZH[type]}註解`); flashAnnotation(ann.id, true); }
      return ok(`Created ${ann.id} (${type}) on "${r.doc.name}" line${le !== ls ? 's ' + ls + '-' + le : ' ' + ls}${ann.note ? ': ' + ann.note.slice(0, 80) : ''}.`, { annotation: annCompact(ann) });
    });
  }
  // update / resolve / delete need an id
  const id = normId(p.id);
  if (!id) return bad(`id is required for ${sub}: an annotation id such as "ann_3" (annotate {"subAction":"list"} shows them). Example: {"subAction":"${sub}","id":"ann_3"}`);
  return serial(async () => {
    const a = store.annotations.find((x) => x.id === id);
    if (!a) { const ids = store.annotations.map((x) => x.id); return bad(`No annotation with id "${id}". ${ids.length ? 'Existing ids: ' + ids.slice(0, 15).join(', ') + '.' : 'There are no annotations yet.'} Example: {"subAction":"list"}`); }
    const doc = resolveDoc(a.file);
    if (sub === 'delete') {
      store.annotations = store.annotations.filter((x) => x.id !== id); save();
      if (currentFile && currentFile.name === a.file) renderViewer();
      renderAnnList(); updateStatus(); broadcastState();
      if (fromModel(source)) showToast(`刪除了註解 ${id}`);
      return ok(`Deleted ${id}.`);
    }
    if (sub === 'resolve') {
      a.resolved = true; a.updatedAt = Date.now(); save();
      if (currentFile && currentFile.name === a.file) renderViewer();
      renderAnnList(); updateStatus(); broadcastState();
      if (fromModel(source)) showToast(`完成了註解 ${id}`);
      return ok(`Resolved ${id} on "${a.file}".`, { annotation: annCompact(a) });
    }
    // update
    if (p.type !== undefined && p.type !== null && p.type !== '') {
      const t = String(p.type).toLowerCase();
      if (!TYPES.includes(t)) return bad(`type must be one of ${TYPES.join(', ')}, got ${JSON.stringify(p.type)}. Example: {"subAction":"update","id":"${id}","type":"important"}`);
      a.type = t;
    }
    if (p.note !== undefined && p.note !== null) a.note = String(p.note).slice(0, 500);
    if (p.type === undefined && p.note === undefined) return bad(`update needs a note and/or type to change. Example: {"subAction":"update","id":"${id}","note":"new comment"}`);
    a.updatedAt = Date.now(); save();
    if (doc.known) { const t = currentFile && currentFile.name === a.file ? currentText() : (docCache.get(doc.path) ?? ''); await ensureShown(doc, t); }
    renderViewer(); renderAnnList(); broadcastState();
    if (fromModel(source)) { showToast(`更新了註解 ${id}`); flashAnnotation(id, true); }
    return ok(`Updated ${id}: ${a.type}${a.note ? ', note "' + a.note.slice(0, 60) + '"' : ''}.`, { annotation: annCompact(a) });
  });
});

// Make sure the given doc is the one on screen (unless the user has unsaved edits elsewhere).
async function ensureShown(doc, text) {
  if (currentFile && samePath(currentFile.path, doc.path)) return true;
  if (dirty) return false;
  if (text === undefined || text === null) { const r = await readText(doc.path, doc.name); if (r.error) return false; text = r.text; }
  await showDoc(doc.path, doc.name, text);
  return true;
}

reg('getOutline', async (p) => {
  const r = await loadDocFor(pathArg(p));
  if (r.error) return bad(r.error);
  const hs = parseHeadings(r.text), total = countLines(r.text);
  const open = openAnnotations(r.doc.name);
  const build = (nh, na) => ({ file: r.doc.name, totalLines: total, headingCount: hs.length, headings: hs.slice(0, nh).map((h) => ({ level: h.level, text: h.text.slice(0, 100), line: h.line, endLine: h.endLine })), annotations: open.slice(0, na).map(annCompact), truncated: nh < hs.length || na < open.length });
  let nh = Math.min(hs.length, 120), na = Math.min(open.length, 20), data = build(nh, na);
  while (JSON.stringify(data).length > DATA_BUDGET && (nh > 5 || na > 0)) { if (na > 0) na = Math.floor(na / 2); else nh = Math.floor(nh * 0.8); data = build(nh, na); }
  const head = hs.length ? outlineText(hs, 20) : 'No headings found (the document has no "# Title" style lines).';
  return ok(`"${r.doc.name}": ${nLines(total)}, ${hs.length} heading${hs.length === 1 ? '' : 's'}, ${open.length} open annotation${open.length === 1 ? '' : 's'}. ${head}`.slice(0, 1800), data);
});

reg('getSection', async (p, source) => {
  const rp = readParams(p); if (rp.error) return bad(rp.error);
  const r = await loadDocFor(pathArg(p), { allowCurrent: true });
  if (r.error) return bad(r.error);
  const lines = r.text.split('\n'), total = countLines(r.text);
  const hs = parseHeadings(r.text);
  let s, e, label = null;
  const headingIn = p.heading ?? p.title ?? p.section;
  if (headingIn !== undefined && headingIn !== null && String(headingIn).trim() !== '') {
    const want = stripInline(String(headingIn).replace(/^#+\s*/, '')).toLowerCase();
    const exact = hs.filter((h) => h.text.toLowerCase() === want);
    const starts = hs.filter((h) => h.text.toLowerCase().startsWith(want));
    const incl = hs.filter((h) => h.text.toLowerCase().includes(want));
    const pick = exact.length ? exact : starts.length ? starts : incl;
    if (!pick.length) return bad(`No heading matching "${headingIn}" in "${r.doc.name}". Headings: ${hs.length ? outlineText(hs, 15) : '(none; use lineStart/lineEnd)'}. Example: {"path":"${r.doc.name}","heading":"${hs[0] ? hs[0].text.slice(0, 30) : 'Summary'}"}`);
    const h = pick[0];
    s = h.line; e = p.includeSubsections === false ? h.ownEnd : h.endLine; label = h.text;
    var alsoMatches = pick.length > 1 ? pick.slice(1, 4).map((x) => `${x.text} (L${x.line})`) : null;
  } else if (p.lineStart !== undefined && p.lineStart !== null) {
    s = toInt(p.lineStart);
    if (!Number.isFinite(s)) return bad(`lineStart must be a whole number, got ${JSON.stringify(p.lineStart)}. Example: {"lineStart":10,"lineEnd":30}`);
    e = p.lineEnd === undefined || p.lineEnd === null ? total : toInt(p.lineEnd);
    if (!Number.isFinite(e)) return bad(`lineEnd must be a whole number, got ${JSON.stringify(p.lineEnd)}. Example: {"lineStart":10,"lineEnd":30}`);
    if (s < 1 || s > total) return bad(`lineStart ${s} is outside "${r.doc.name}", which has ${total} lines (valid 1-${total}). Example: {"lineStart":1,"lineEnd":${Math.min(20, total)}}`);
    if (e < s) [s, e] = [e, s];
    e = Math.min(e, total);
  } else return bad(`Say which part to read: heading (text from getOutline) or lineStart (+ lineEnd). To read the whole file in parts use readDoc. Example: {"path":"${r.doc.name}","heading":"${hs[0] ? hs[0].text.slice(0, 30) : 'Summary'}"} or {"path":"${r.doc.name}","lineStart":1,"lineEnd":40}`);
  const sec = lines.slice(s - 1, e).join('\n');
  if (rp.offset > 0 && rp.offset >= sec.length) return bad(`offset ${rp.offset} is past the end of this section (${sec.length} characters). Example: {"offset":0}`);
  const data = chunkData(sec, rp.offset, rp.maxChars, { file: r.doc.name, heading: label, lineStart: s, lineEnd: e }, s);
  // Show what the model is reading
  if (fromModel(source) && (!dirty || (currentFile && samePath(currentFile.path, r.doc.path)))) {
    await ensureShown(r.doc, r.text);
    showToast(label ? `正在讀「${label.slice(0, 40)}」` : `正在讀第 ${s}–${e} 行`);
    flashRange(s, Math.min(e, s + 12), 'point');
  }
  return ok(`${r.doc.name} ${label ? '"' + label.slice(0, 50) + '" ' : ''}lines ${s}-${e}: showing lines ${data.firstLine}-${data.lastLine} (characters ${data.offset}-${data.offset + data.returned} of ${data.totalChars}).${data.hasMore ? ` More remains: call getSection again with the same arguments plus "offset":${data.nextOffset}.` : ' End of section.'}${alsoMatches ? ' Other matching headings: ' + alsoMatches.join('; ') + '.' : ''}`, data);
});

reg('readDoc', async (p, source) => {
  const rp = readParams(p); if (rp.error) return bad(rp.error);
  const r = await loadDocFor(pathArg(p), { allowCurrent: true });
  if (r.error) return bad(r.error);
  const total = r.text.length;
  if (total === 0) return ok(`"${r.doc.name}" is empty.`, { file: r.doc.name, content: '', totalChars: 0, totalLines: 1, hasMore: false, nextOffset: null });
  if (rp.offset >= total) return bad(`offset ${rp.offset} is past the end of "${r.doc.name}" (${total} characters). Example: {"path":"${r.doc.name}","offset":0}`);
  const data = chunkData(r.text, rp.offset, rp.maxChars, { file: r.doc.name, totalLines: countLines(r.text) }, 1);
  if (fromModel(source) && rp.offset === 0 && (!dirty || (currentFile && samePath(currentFile.path, r.doc.path)))) { await ensureShown(r.doc, r.text); showToast(`正在讀 ${r.doc.name}`); }
  return ok(`${r.doc.name}: lines ${data.firstLine}-${data.lastLine} of ${data.totalLines} (characters ${data.offset}-${data.offset + data.returned} of ${data.totalChars}).${data.hasMore ? ` More remains: call readDoc again with {"path":"${r.doc.name}","offset":${data.nextOffset}}.` : ' End of document.'}`, data);
});

// Normalise text sent by a model: real newlines, and un-escape a doubly escaped single-line payload.
function cleanContent(c) {
  let t = norm(c), fixed = false;
  // A one-line payload that contains literal "\n" sequences is almost always newlines escaped twice.
  if (!t.includes('\n') && /\\n/.test(t) && (t.length > 20 || t.startsWith('#'))) { t = t.replace(/\\n/g, '\n'); fixed = true; }
  return { text: t, fixed };
}
function contentArg(p) { const c = p.content ?? p.text ?? p.markdown ?? p.body; return c; }
const NEED_CONTENT = 'content must be a string of markdown text. Example: {"content":"# Title\\n\\nFirst paragraph."}';

reg('createDoc', async (p, source) => {
  const raw = p.name ?? p.title ?? p.fileName ?? p.filename ?? (typeof p.path === 'string' ? p.path : undefined);
  if (typeof raw !== 'string' || !raw.trim()) return bad('name is required: a file name such as "reading-notes". Example: {"name":"reading-notes","content":"# Reading notes\\n\\n## Summary\\n..."}');
  const fname = cleanFileName(raw);
  if (!fname) return bad(`"${raw.slice(0, 60)}" is not a usable file name (use letters, digits, spaces, - or _, up to 120 characters). Example: {"name":"reading-notes"}`);
  const c = contentArg(p);
  if (c !== undefined && c !== null && typeof c !== 'string') return bad(NEED_CONTENT);
  if (!workspacePath && !(await scanWorkspace())) return bad('The workspace folder is not available yet. Try again in a moment.');
  return serial(async () => {
    const path = workspacePath + fname;
    const exists = files.find((f) => base(f).toLowerCase() === fname.toLowerCase());
    if (exists && p.overwrite === false) return bad(`"${base(exists)}" already exists and overwrite is false. Use appendToDoc {"path":"${base(exists)}","content":"..."} to add to it, updateDoc to replace it, or another name: {"name":"${fname.replace(EXTS, '')}-2"}`);
    const oldText = exists ? (currentFile && samePath(currentFile.path, exists) ? currentText() : docCache.get(exists)) : undefined;
    const cc = cleanContent(c == null || c === '' ? `# ${fname.replace(EXTS, '').replace(/[-_]/g, ' ')}\n\n` : c);
    if (exists) await flushSave();
    const w = await writeText(exists || path, cc.text);
    if (w.error) return bad(w.error);
    const target = exists || path;
    const open = p.open !== false;
    if (!files.some((f) => samePath(f, target))) files.push(target);
    let shown = false;
    if (open) { shown = await ensureShown({ path: target, name: fname }, cc.text); if (currentFile && samePath(currentFile.path, target) && currentFile.content !== cc.text) await showDoc(target, fname, cc.text); }
    renderSidebar(); broadcastState();
    if (open && shown && fromModel(source)) { if (effectiveMode() === 'edit') setViewMode('split'); showToast(`新增了 ${fname}`); flashRange(1, Math.min(countLines(cc.text), 14)); }
    const hs = parseHeadings(cc.text);
    try { mup.emitEvent('doc-created', { path: target }); } catch {}
    return ok(`${exists ? 'Replaced existing' : 'Created'} "${fname}"${exists && oldText !== undefined ? ` (was ${nLines(countLines(oldText))})` : ''} (${nLines(countLines(cc.text))}, ${hs.length} heading${hs.length === 1 ? '' : 's'})${open ? (shown ? ' and opened it for the user' : ' (not shown: the user has unsaved edits in another file)') : ''}.${cc.fixed ? ' Literal \\n sequences in content were converted to real newlines.' : ''} Next: appendToDoc {"path":"${fname}","content":"..."} or getOutline {"path":"${fname}"}.`, docSummary(fname, cc.text));
  });
});

reg('updateDoc', async (p, source) => {
  const raw = pathArg(p);
  if (typeof raw !== 'string' || !raw.trim()) return bad('path is required: the file name. Example: {"path":"notes.md","content":"# Notes\\n..."}');
  const c = contentArg(p);
  if (typeof c !== 'string') return bad(NEED_CONTENT.replace('{"content"', '{"path":"notes.md","content"'));
  if (!workspacePath) await scanWorkspace();
  return serial(async () => {
    const d = resolveDoc(raw);
    if (!d.path) return bad('The workspace folder is not available yet. Try again in a moment.');
    let created = false;
    if (!d.known) { const r = await readText(d.path, d.name); if (r.error) created = true; }
    const prev = created ? '' : currentFile && samePath(currentFile.path, d.path) ? currentText() : (docCache.get(d.path) ?? (await readText(d.path, d.name)).text ?? '');
    const cc = cleanContent(c);
    clearTimeout(saveTimer);
    const w = await writeText(d.path, cc.text);
    if (w.error) return bad(w.error);
    if (!files.some((f) => samePath(f, d.path))) files.push(d.path);
    const wasDirty = dirty && currentFile && samePath(currentFile.path, d.path);
    if (currentFile && samePath(currentFile.path, d.path)) { dirty = false; await showDoc(d.path, d.name, cc.text); }
    else await ensureShown({ path: d.path, name: d.name }, cc.text);
    const a = prev.split('\n'), b = cc.text.split('\n');
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    const first = Math.min(i + 1, countLines(cc.text));
    if (fromModel(source) && currentFile && samePath(currentFile.path, d.path)) { if (effectiveMode() === 'edit') setViewMode('split'); showToast(`更新了 ${d.name}`); flashRange(first, Math.min(countLines(cc.text), first + 10)); }
    broadcastState();
    const hs = parseHeadings(cc.text);
    return ok(`${created ? 'The file did not exist, so it was created: ' : 'Updated '}"${d.name}": now ${nLines(countLines(cc.text))}, ${hs.length} heading${hs.length === 1 ? '' : 's'}; first changed line ${first}.${wasDirty ? ' The user had unsaved edits in this file; they were replaced.' : ''}${cc.fixed ? ' Literal \\n sequences were converted to real newlines.' : ''}`, docSummary(d.name, cc.text));
  });
});

reg('appendToDoc', async (p, source) => {
  const raw = pathArg(p);
  if (typeof raw !== 'string' || !raw.trim()) return bad('path is required: the file name. Example: {"path":"notes.md","content":"## Next steps\\n- item"}');
  const c = contentArg(p);
  if (typeof c !== 'string' || !c.trim()) return bad('content is required and must be non-empty markdown text. Example: {"path":"notes.md","content":"## Next steps\\n- item one\\n- item two"}');
  if (!workspacePath) await scanWorkspace();
  return serial(async () => {
    const d = resolveDoc(raw);
    if (!d.path) return bad('The workspace folder is not available yet. Try again in a moment.');
    let existing, created = false;
    if (currentFile && samePath(currentFile.path, d.path)) existing = currentText();
    else { const r = await readText(d.path, d.name); if (r.error) { existing = ''; created = true; } else existing = r.text; }
    const cc = cleanContent(c);
    let head = existing;
    if (head.trim() !== '') head = head.replace(/\n*$/, '') + '\n\n';
    const next = head + cc.text.replace(/^\n+/, '') + (cc.text.endsWith('\n') ? '' : '\n');
    clearTimeout(saveTimer);
    const w = await writeText(d.path, next);
    if (w.error) return bad(w.error);
    if (!files.some((f) => samePath(f, d.path))) files.push(d.path);
    const first = head === '' ? 1 : (head.match(/\n/g) || []).length + 1;
    const total = countLines(next), endLine = total;
    if (currentFile && samePath(currentFile.path, d.path)) { dirty = false; await showDoc(d.path, d.name, next); }
    else await ensureShown({ path: d.path, name: d.name }, next);
    if (fromModel(source) && currentFile && samePath(currentFile.path, d.path)) { if (effectiveMode() === 'edit') setViewMode('split'); showToast(`在 ${d.name} 後面加了內容`); flashRange(first, endLine); }
    broadcastState();
    return ok(`${created ? 'The file did not exist, so it was created. ' : ''}Appended ${endLine - first + 1} line${endLine - first === 0 ? '' : 's'} to "${d.name}": the new content starts at line ${first}; the document now has ${nLines(total)}.${cc.fixed ? ' Literal \\n sequences were converted to real newlines.' : ''}`, { name: d.name, startLine: first, endLine, totalLines: total });
  });
});

// ==== INIT ====

mup.onReady(async (params) => {
  if (params && params.theme === 'dark') document.body.classList.add('dark');
  loadStore();
  updateBreakpoints();
  setSidebar(!document.body.classList.contains('narrow'));
  applyMode(); renderViewer(); renderSidebar(); updateStatus();
  await scanWorkspace();
  prewarm();
  broadcastState();
});
mup.onThemeChange((theme) => document.body.classList.toggle('dark', theme === 'dark'));
updateBreakpoints();
applyMode();
