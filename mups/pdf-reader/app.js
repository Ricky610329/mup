// ---- PDF Reader MUP ----
'use strict';

const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
if (typeof pdfjsLib !== 'undefined') {
  // A same-origin blob wrapper lets the real worker thread load the CDN script (keeps rendering off the UI thread).
  try { pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([`importScripts(${JSON.stringify(PDFJS_WORKER)});`], { type: 'text/javascript' })); }
  catch { pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; }
}

// ---- Constants ----
const STORE_KEY = 'mup-pdf-data';
const MAX_PDF_BYTES = 5 * 1024 * 1024;          // host limit for readFileBase64
const DATA_BUDGET = 7400;                        // hosts may drop data items whose JSON exceeds ~8000 chars
const PAGE_PAD = 16;
const MIN_ZOOM = 0.4, MAX_ZOOM = 3;
const CJK = /[　-〿぀-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/;

// ---- State ----
let store = { _v: 4, lastOpened: null };
let workspacePath = null;
let files = [];                // PDF paths known in the workspace (+ opened ones)
let pdfDoc = null, docToken = 0;
let pdfName = null, currentPath = null, inMemoryOnly = false;
let pdfOutline = [];
let totalPages = 0, currentPage = 1;
let pages = [];                // { num, w, h, wrapper, canvas, textLayer, overlay, renderedKey, pendingKey, task }
let zoomFactor = 1, fitZoom = 1, zoom = 1;
let selection = null;          // { page, x, y, w, h } in PDF points, origin top-left
let finds = [];                // [{ page, rect }] search highlights
let selectMode = false;
let selectedText = null;       // { page, text }
let lockPage = null;           // page requested programmatically; cleared by real user scrolling
let lastNotifiedPage = 1;
const textCache = new Map();

// ---- Helpers ----
const $ = (id) => document.getElementById(id);
/* ICONS:BEGIN (Lucide, from docs/icons/icons.json) */
const IC = {
  "upload": "<path d=\"M12 3v12\"/><path d=\"m17 8-5-5-5 5\"/><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/>",
  "panel-left": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M9 3v18\"/>",
  "square-dashed-mouse-pointer": "<path d=\"M12.034 12.681a.498.498 0 0 1 .647-.647l9 3.5a.5.5 0 0 1-.033.943l-3.444 1.068a1 1 0 0 0-.66.66l-1.067 3.443a.5.5 0 0 1-.943.033z\"/><path d=\"M5 3a2 2 0 0 0-2 2\"/><path d=\"M19 3a2 2 0 0 1 2 2\"/><path d=\"M5 21a2 2 0 0 1-2-2\"/><path d=\"M9 3h1\"/><path d=\"M9 21h2\"/><path d=\"M14 3h1\"/><path d=\"M3 9v1\"/><path d=\"M21 9v2\"/><path d=\"M3 14v1\"/>",
  "chevron-left": "<path d=\"m15 18-6-6 6-6\"/>",
  "chevron-right": "<path d=\"m9 18 6-6-6-6\"/>",
  "zoom-in": "<circle cx=\"11\" cy=\"11\" r=\"8\"/><line x1=\"21\" x2=\"16.65\" y1=\"21\" y2=\"16.65\"/><line x1=\"11\" x2=\"11\" y1=\"8\" y2=\"14\"/><line x1=\"8\" x2=\"14\" y1=\"11\" y2=\"11\"/>",
  "zoom-out": "<circle cx=\"11\" cy=\"11\" r=\"8\"/><line x1=\"21\" x2=\"16.65\" y1=\"21\" y2=\"16.65\"/><line x1=\"8\" x2=\"14\" y1=\"11\" y2=\"11\"/>",
  "ellipsis": "<circle cx=\"12\" cy=\"12\" r=\"1\"/><circle cx=\"19\" cy=\"12\" r=\"1\"/><circle cx=\"5\" cy=\"12\" r=\"1\"/>",
  "folder-open": "<path d=\"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2\"/>",
  "list": "<path d=\"M3 5h.01\"/><path d=\"M3 12h.01\"/><path d=\"M3 19h.01\"/><path d=\"M8 5h13\"/><path d=\"M8 12h13\"/><path d=\"M8 19h13\"/>",
  "book-open": "<path d=\"M12 7v14\"/><path d=\"M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z\"/>",
  "file-text": "<path d=\"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z\"/><path d=\"M14 2v5a1 1 0 0 0 1 1h5\"/><path d=\"M10 9H8\"/><path d=\"M16 13H8\"/><path d=\"M16 17H8\"/>",
  "trash-2": "<path d=\"M10 11v6\"/><path d=\"M14 11v6\"/><path d=\"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6\"/><path d=\"M3 6h18\"/><path d=\"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2\"/>",
  "layers": "<path d=\"M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z\"/><path d=\"M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12\"/><path d=\"M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17\"/>",
  "search": "<path d=\"m21 21-4.34-4.34\"/><circle cx=\"11\" cy=\"11\" r=\"8\"/>",
  "type": "<path d=\"M12 4v16\"/><path d=\"M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2\"/><path d=\"M9 20h6\"/>",
  "fullscreen": "<path d=\"M3 7V5a2 2 0 0 1 2-2h2\"/><path d=\"M17 3h2a2 2 0 0 1 2 2v2\"/><path d=\"M21 17v2a2 2 0 0 1-2 2h-2\"/><path d=\"M7 21H5a2 2 0 0 1-2-2v-2\"/><rect width=\"10\" height=\"8\" x=\"7\" y=\"8\" rx=\"1\"/>"
};
const ic = (n, extra) => '<svg class="ic' + (extra ? ' ' + extra : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + IC[n] + '</svg>';
function hydrateIcons(root) { (root || document).querySelectorAll('svg[data-i]').forEach((s) => { const n = s.getAttribute('data-i'); if (IC[n]) { s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.classList.add('ic'); s.innerHTML = IC[n]; s.removeAttribute('data-i'); } }); }
/* ICONS:END */
hydrateIcons();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const base = (p) => String(p || '').split(/[\\/]/).pop();
const isAbs = (p) => /^([a-zA-Z]:[\\/]|\/|\\\\)/.test(p);
const round1 = (n) => Math.round(n * 10) / 10;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Focusing without a user gesture is blocked (and logged) by the browser; only focus after real input.
function safeFocus(el) { try { if (!navigator.userActivation || navigator.userActivation.isActive) el.focus(); } catch {} }
function ok(text, data) { const c = [{ type: 'text', text: String(text).slice(0, 1900) }]; if (data !== undefined) c.push({ type: 'data', data }); return { content: c, isError: false }; }
function bad(text) { return { content: [{ type: 'text', text: String(text).slice(0, 1900) }], isError: true }; }
function toNum(v) { if (typeof v === 'number') return Number.isFinite(v) ? v : NaN; if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v); return NaN; }
function toInt(v) { const n = toNum(v); return Number.isFinite(n) ? Math.floor(n) : NaN; }

function reg(name, fn) {
  mup.registerFunction(name, async (p, source) => {
    try { return await fn(p && typeof p === 'object' ? p : {}, source); }
    catch (e) { console.warn('[pdf-reader] ' + name + ' failed', e); return bad(`${name} could not be completed. Call getContext to check the reader's state, then try again.`); }
  });
}

// ---- Persistence ----
function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch {} }
function loadStore() { try { const d = JSON.parse(localStorage.getItem(STORE_KEY)); if (d && d._v === 4) store = d; } catch {} }

// ---- Status line and the AI's mark ----
let noteTimer = null, findQuery = '';
function nums(str) { return String(str).replace(/(\d+(?:[.,]\d+)?(?:×\d+)?)/g, '<span class="n">$1</span>'); }
const stItem = (icon, html) => '<span class="st">' + ic(icon) + html + '</span>';
function renderStatus() {
  const el = $('statusMain');
  const parts = [];
  if (!pdfDoc) parts.push(stItem('file-text', '<span>尚未開啟</span>'));
  else {
    parts.push(`<span class="st st-file" title="${esc(pdfName)}">${ic('file-text')}<span class="st-name">${esc(pdfName)}</span></span>`);
    parts.push(stItem('layers', nums(`<span>${currentPage}/${totalPages} 頁</span>`)));
    parts.push(stItem('zoom-in', nums(`<span>${Math.round(zoomFactor * 100)}%</span>`)));
    if (selectMode && !selection) parts.push(stItem('square-dashed-mouse-pointer', '<span>拖曳標記</span>'));
    if (selection) parts.push(stItem('square-dashed-mouse-pointer', nums(`<span>第 ${selection.page} 頁 · ${Math.round(selection.w)}×${Math.round(selection.h)} pt</span>`)));
    if (finds.length) parts.push(stItem('search', nums(`<span>「${esc(findQuery.slice(0, 20))}」 ${finds.length}</span>`)));
    if (selectedText) parts.push(stItem('type', nums(`<span>已選取 · 第 ${selectedText.page} 頁</span>`)));
  }
  el.innerHTML = parts.join('');
}
// A short note about the last action. Model actions get the mark square; the person's own errors get a red one.
function showNote(text, kind) {
  const n = $('statusNote');
  n.textContent = text;
  n.className = kind === 'bad' ? 'bad' : '';
  n.style.display = '';
  $('statusMain').style.display = 'none';
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { n.style.display = 'none'; $('statusMain').style.display = ''; }, kind === 'bad' ? 6000 : 4000);
}
function zhReadError(msg) {
  const m = String(msg || '');
  if (/not found/i.test(m)) return '找不到這個檔案，請確認檔名。';
  if (/larger than|5 MB/i.test(m)) return '檔案超過 5 MB，無法開啟。';
  if (/password|encrypt/i.test(m)) return '這個 PDF 有密碼保護，無法開啟。';
  if (/not a PDF|could not be parsed|damaged/i.test(m)) return '這不是有效的 PDF 檔案，請換一個檔案。';
  if (/pdf\.js|offline/i.test(m)) return '無法載入 PDF 引擎，請連上網路後重新整理。';
  if (/outside the folders/i.test(m)) return '這個檔案不在可讀取的資料夾內。';
  if (/rate-limit/i.test(m)) return '檔案存取太頻繁，請稍候再試。';
  return '無法開啟這個檔案，請確認檔名。';
}
function clearAiHere() { document.querySelectorAll('.page-wrapper.ai-here').forEach((e) => e.classList.remove('ai-here')); }
function flashPage(n) {
  const pc = pages[n - 1]; if (!pc) return;
  clearAiHere();
  const w = pc.wrapper;
  w.classList.remove('ai-sweep'); void w.offsetWidth; w.classList.add('ai-here', 'ai-sweep');
  setTimeout(() => w.classList.remove('ai-sweep'), 2800);
}
function aiFeedback(source, text, page) {
  if (source === 'user') return;
  showNote(text);
  if (page) flashPage(page);
}

// ---- State broadcasting ----
let broadcastTimer = null;
function selectionData() { return selection ? { page: selection.page, x: round1(selection.x), y: round1(selection.y), w: round1(selection.w), h: round1(selection.h) } : null; }
function pageSizeOf(n) { const pc = pages[n - 1]; return pc ? { width: round1(pc.w), height: round1(pc.h) } : null; }
function broadcastState() {
  clearTimeout(broadcastTimer);
  broadcastTimer = setTimeout(() => {
    const parts = [];
    if (pdfDoc) parts.push(`"${pdfName}" page ${currentPage} of ${totalPages}`);
    else parts.push('no PDF open');
    if (selection) parts.push(`region selected on page ${selection.page} (${Math.round(selection.w)}x${Math.round(selection.h)} pt)`);
    if (selectedText) parts.push(`text selected on page ${selectedText.page}: "${selectedText.text.slice(0, 80)}"`);
    mup.updateState('PDF Reader: ' + parts.join('; ') + '.', {
      pdf: pdfName, page: currentPage, totalPages, selection: selectionData(),
      selectedText: selectedText ? selectedText.text.slice(0, 500) : null,
    });
  }, 250);
}
function notify(action, summary, data) { try { mup.notifyInteraction(action, summary, data); } catch {} }

// ==== LAYOUT & RENDERING ====

const scroller = $('pdfScroller');
const container = $('pdfContainer');

function updateBreakpoints() {
  const w = document.documentElement.clientWidth;
  const narrow = w < 560;
  document.body.classList.toggle('compact', w < 700);
  document.body.classList.toggle('tiny', w < 480);
  if (narrow !== document.body.classList.contains('narrow')) {
    document.body.classList.toggle('narrow', narrow);
    setSidebar(!narrow && !sidebarUserHidden);
  }
}

function computeFit() {
  if (!pages.length) return;
  const avail = Math.max(120, scroller.clientWidth - PAGE_PAD * 2 - 4);
  const maxW = Math.max(...pages.map((p) => p.w));
  fitZoom = clamp(avail / maxW, 0.15, 2.2);
}

function outputRatio(cssW, cssH) {
  let r = Math.max(window.devicePixelRatio || 1, 1.5);
  r = Math.min(r, 4, Math.sqrt(16e6 / Math.max(1, cssW * cssH)));
  return Math.max(1, r);
}
const renderKey = () => zoom.toFixed(4) + '@' + (window.devicePixelRatio || 1);

function layoutPages(keepPosition) {
  if (!pages.length) return;
  let anchor = null;
  if (keepPosition) {
    const pc = pages[currentPage - 1];
    if (pc) anchor = { page: currentPage, frac: (scroller.scrollTop - pc.wrapper.offsetTop) / Math.max(1, pc.wrapper.offsetHeight) };
  }
  computeFit();
  zoom = fitZoom * zoomFactor;
  for (const pc of pages) { pc.wrapper.style.width = (pc.w * zoom) + 'px'; pc.wrapper.style.height = (pc.h * zoom) + 'px'; }
  if (anchor) { const pc = pages[anchor.page - 1]; scroller.scrollTop = pc.wrapper.offsetTop + anchor.frac * pc.wrapper.offsetHeight; }
  $('zoomLevel').textContent = Math.round(zoomFactor * 100) + '%';
  drawOverlays();
  renderVisible();
}

function renderVisible() {
  if (!pages.length) return;
  const st = scroller.scrollTop, vh = scroller.clientHeight;
  const near = vh, far = vh * 3;
  for (const pc of pages) {
    const top = pc.wrapper.offsetTop, bot = top + pc.wrapper.offsetHeight;
    if (bot >= st - near && top <= st + vh + near) renderPage(pc);
    else if ((bot < st - far || top > st + vh + far) && pc.renderedKey) releasePage(pc);
  }
}

function releasePage(pc) {
  if (pc.task) { try { pc.task.cancel(); } catch {} pc.task = null; }
  const blank = document.createElement('canvas'); blank.width = 1; blank.height = 1;
  pc.wrapper.replaceChild(blank, pc.canvas); pc.canvas = blank;
  pc.textLayer.replaceChildren();
  pc.renderedKey = null; pc.pendingKey = null;
}

async function renderPage(pc) {
  const key = renderKey();
  if (pc.renderedKey === key || pc.pendingKey === key) return;
  pc.pendingKey = key;
  const token = docToken, doc = pdfDoc;
  if (pc.task) { try { pc.task.cancel(); } catch {} pc.task = null; }
  try {
    const page = await doc.getPage(pc.num);
    if (token !== docToken || pc.pendingKey !== key) return;
    const cssW = pc.w * zoom, cssH = pc.h * zoom;
    const ratio = outputRatio(cssW, cssH);
    const vp = page.getViewport({ scale: zoom * ratio });
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.floor(vp.width)); cv.height = Math.max(1, Math.floor(vp.height));
    const task = page.render({ canvasContext: cv.getContext('2d'), viewport: vp });
    pc.task = task;
    await task.promise;
    if (token !== docToken || pc.pendingKey !== key) return;
    pc.wrapper.replaceChild(cv, pc.canvas); pc.canvas = cv;
    pc.renderedKey = key; pc.task = null;
    renderTextLayerFor(pc, page);
  } catch (e) {
    if (e && e.name === 'RenderingCancelledException') return;
    if (pc.pendingKey === key) pc.pendingKey = null;
    console.warn('[pdf-reader] page render failed', e);
  }
}

async function renderTextLayerFor(pc, page) {
  try {
    if (typeof pdfjsLib.renderTextLayer !== 'function') return;
    const textContent = await page.getTextContent();
    const vp = page.getViewport({ scale: zoom });
    pc.textLayer.replaceChildren();
    pc.textLayer.style.setProperty('--scale-factor', String(zoom));
    await pdfjsLib.renderTextLayer({ textContentSource: textContent, container: pc.textLayer, viewport: vp, textDivs: [] }).promise;
  } catch (e) { /* text layer is optional */ }
}

function detectPage() {
  const st = scroller.scrollTop, vh = scroller.clientHeight;
  if (st <= 2) return 1;
  if (st + vh >= scroller.scrollHeight - 2) return pages.length;
  let best = 1, bestV = -1;
  for (const pc of pages) {
    const top = pc.wrapper.offsetTop, bot = top + pc.wrapper.offsetHeight;
    const v = Math.min(bot, st + vh) - Math.max(top, st);
    if (v > bestV) { bestV = v; best = pc.num; }
  }
  return best;
}

let scrollRaf = 0, pageNotifyTimer = null;
scroller.addEventListener('scroll', () => {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    renderVisible();
    if (lockPage !== null) return;
    const n = detectPage();
    if (n !== currentPage) { currentPage = n; updatePageUI(); broadcastState(); schedulePageNotify(); }
  });
});
for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) scroller.addEventListener(ev, () => { lockPage = null; clearAiHere(); }, { passive: true });

function schedulePageNotify() {
  clearTimeout(pageNotifyTimer);
  pageNotifyTimer = setTimeout(() => {
    if (currentPage === lastNotifiedPage || !pdfDoc) return;
    lastNotifiedPage = currentPage;
    notify('page-changed', `User moved to page ${currentPage} of ${totalPages} in "${pdfName}".`, { page: currentPage, totalPages });
  }, 900);
}

function updatePageUI() {
  const input = $('pageInput');
  if (document.activeElement !== input) input.value = currentPage;
  input.max = totalPages;
  $('pageTotal').textContent = '/ ' + totalPages;
  $('prevPage').disabled = currentPage <= 1;
  $('nextPage').disabled = currentPage >= totalPages;
  renderStatus();
}

function goTo(n, opts = {}) {
  const pc = pages[n - 1]; if (!pc) return;
  lockPage = n; currentPage = n;
  const top = Math.max(0, pc.wrapper.offsetTop - 8);
  scroller.scrollTo({ top, behavior: opts.smooth ? 'smooth' : 'auto' });
  updatePageUI(); renderVisible(); broadcastState();
  if (opts.user) { clearTimeout(pageNotifyTimer); pageNotifyTimer = setTimeout(schedulePageNotify, 0); }
  else lastNotifiedPage = n;
}

function scrollToRect(pageNum, rect) {
  const pc = pages[pageNum - 1]; if (!pc) return;
  lockPage = pageNum; currentPage = pageNum;
  const y = pc.wrapper.offsetTop + rect.y * zoom;
  scroller.scrollTo({ top: Math.max(0, y - scroller.clientHeight * 0.3), behavior: 'auto' });
  lastNotifiedPage = pageNum;
  updatePageUI(); renderVisible(); broadcastState();
}

// ---- Navigation controls ----
$('prevPage').addEventListener('click', () => { if (currentPage > 1) goTo(currentPage - 1, { smooth: true, user: true }); });
$('nextPage').addEventListener('click', () => { if (currentPage < totalPages) goTo(currentPage + 1, { smooth: true, user: true }); });
function submitPageInput() {
  const p = toInt($('pageInput').value);
  if (p >= 1 && p <= totalPages) goTo(p, { smooth: true, user: true }); else $('pageInput').value = currentPage;
}
$('pageInput').addEventListener('change', submitPageInput);
$('pageInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { submitPageInput(); e.target.blur(); } e.stopPropagation(); });
document.addEventListener('keydown', (e) => {
  if (!pdfDoc || e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'ArrowRight' && currentPage < totalPages) goTo(currentPage + 1, { smooth: true, user: true });
  else if (e.key === 'ArrowLeft' && currentPage > 1) goTo(currentPage - 1, { smooth: true, user: true });
});

// ---- Zoom ----
function setZoom(f) { zoomFactor = clamp(f, MIN_ZOOM, MAX_ZOOM); layoutPages(true); }
$('zoomIn').addEventListener('click', () => setZoom(zoomFactor * 1.2));
$('zoomOut').addEventListener('click', () => setZoom(zoomFactor / 1.2));
$('zoomLevel').addEventListener('click', () => setZoom(1));
scroller.addEventListener('wheel', (e) => {
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(zoomFactor * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); }
}, { passive: false });

let resizeTimer = null;
new ResizeObserver(() => {
  updateBreakpoints();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (pdfDoc) layoutPages(true); }, 120);
}).observe(document.documentElement);

// ==== TEXT EXTRACTION ====

async function pageData(n) {
  if (textCache.has(n)) return textCache.get(n);
  const doc = pdfDoc;
  const page = await doc.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  let text = '';
  const spans = [];
  let prev = null;
  for (const it of tc.items) {
    if (typeof it.str !== 'string') continue;
    if (it.str === '') { if (it.hasEOL && prev) prev.eol = true; continue; }
    const tx = pdfjsLib.Util.transform(vp.transform, it.transform);
    const fh = Math.hypot(tx[2], tx[3]) || it.height || 10;
    const x = tx[4], y = tx[5], w = it.width || 0;
    if (prev) {
      const dy = y - prev.y;
      const sameLine = Math.abs(dy) < Math.max(2, Math.min(fh, prev.fh) * 0.5);
      if (!sameLine || prev.eol) {
        text += (!sameLine && dy > Math.max(fh, prev.fh) * 1.9 ? '\n\n' : '\n');
      } else {
        const gap = x - prev.xEnd;
        const a = text.slice(-1), b = it.str[0];
        if (gap > Math.min(fh, prev.fh) * 0.18 && !/\s/.test(a) && !/\s/.test(b) && !(CJK.test(a) && CJK.test(b))) text += ' ';
      }
    }
    const start = text.length;
    text += it.str;
    spans.push({ start, end: text.length, x, y: y - fh * 0.85, w, h: fh * 1.05, str: it.str, fh, ff: (tc.styles && tc.styles[it.fontName] && tc.styles[it.fontName].fontFamily) || 'sans-serif' });
    prev = { y, fh, xEnd: x + w, eol: !!it.hasEOL };
  }
  const data = { text, spans, w: vp.width, h: vp.height };
  if (doc === pdfDoc) textCache.set(n, data);
  return data;
}

let measureCtx = null;
function measureText(family, size) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx.font = `${Math.max(1, size)}px ${family}`;
  return (str) => measureCtx.measureText(str).width;
}

function spanRect(spans, idx, len) {
  let lo = 0, hi = spans.length - 1, found = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (spans[mid].start <= idx) { found = mid; lo = mid + 1; } else hi = mid - 1; }
  if (found < 0) return null;
  const s = spans[found];
  if (idx >= s.end) return { x: round1(s.x), y: round1(s.y), w: round1(s.w), h: round1(s.h) };
  const slen = Math.max(1, s.end - s.start);
  const i0 = idx - s.start, i1 = Math.min(slen, i0 + len);
  let f0 = i0 / slen, f1 = i1 / slen;
  if (!CJK.test(s.str)) { // proportional fonts: weigh characters by their measured width
    const m = measureText(s.ff, s.fh);
    const total = m(s.str);
    if (total > 0) { f0 = m(s.str.slice(0, i0)) / total; f1 = m(s.str.slice(0, i1)) / total; }
  }
  return { x: round1(s.x + s.w * f0), y: round1(s.y), w: round1(Math.max(2, s.w * (f1 - f0))), h: round1(s.h) };
}

// ==== SELECTION (REGION) ====

function drawOverlays() { drawOverlaysInner(); renderStatus(); }
function drawOverlaysInner() {
  document.querySelectorAll('.selection-box, .find-box').forEach((el) => el.remove());
  for (const f of finds) {
    const pc = pages[f.page - 1]; if (!pc) continue;
    const b = document.createElement('div');
    b.className = 'find-box' + (f === finds[0] ? ' first' : '');
    b.style.cssText = `left:${f.rect.x * zoom}px;top:${f.rect.y * zoom}px;width:${f.rect.w * zoom}px;height:${f.rect.h * zoom}px`;
    pc.overlay.appendChild(b);
  }
  if (!selection) return;
  const pc = pages[selection.page - 1]; if (!pc) return;
  const box = document.createElement('div');
  const age = selection.ai && selection.aiAt ? Date.now() - selection.aiAt : Infinity;
  box.className = 'selection-box' + (selection.y * zoom < 26 ? ' near-top' : '') + (selection.ai ? ' ai' : '') + (age < 2800 ? ' fresh' : '');
  if (age < 2800) box.style.setProperty('--age', Math.round(age) + 'ms');
  box.style.cssText = `left:${selection.x * zoom}px;top:${selection.y * zoom}px;width:${selection.w * zoom}px;height:${selection.h * zoom}px`;
  box.innerHTML = `<span class="sel-label">${nums(`第 ${selection.page} 頁　${Math.round(selection.w)}×${Math.round(selection.h)} pt`)}</span>` +
    ['nw', 'ne', 'sw', 'se'].map((c) => `<div class="resize-handle ${c}" data-handle="${c}"></div>`).join('');
  pc.overlay.appendChild(box);
}

function setSelectMode(on) {
  selectMode = !!on;
  document.body.classList.toggle('selecting', selectMode);
  $('selectToggle').classList.toggle('active', selectMode);
  $('selectToggle').setAttribute('aria-pressed', String(selectMode));
  updateHint();
}
function updateHint() { renderStatus(); }
$('selectToggle').addEventListener('click', () => {
  setSelectMode(!selectMode);
  if (!selectMode && selection) { selection = null; drawOverlays(); broadcastState(); }
});

let drag = null;
container.addEventListener('pointerdown', (e) => {
  if (!selectMode || e.button !== 0) return;
  const overlay = e.target.closest('.page-overlay'); if (!overlay) return;
  const wrapper = overlay.parentElement;
  const pageNum = Number(wrapper.dataset.page), pc = pages[pageNum - 1];
  const rect = wrapper.getBoundingClientRect();
  const pt = (ev) => ({ x: clamp((ev.clientX - rect.left) / zoom, 0, pc.w), y: clamp((ev.clientY - rect.top) / zoom, 0, pc.h) });
  const m = pt(e);
  const handle = e.target.dataset && e.target.dataset.handle;
  if (handle && selection && selection.page === pageNum) {
    const ax = handle.includes('w') ? selection.x + selection.w : selection.x;
    const ay = handle.includes('n') ? selection.y + selection.h : selection.y;
    drag = { mode: 'resize', pageNum, pc, rect, anchor: { x: ax, y: ay } };
  } else if (e.target.closest('.selection-box') && selection && selection.page === pageNum) {
    drag = { mode: 'move', pageNum, pc, rect, off: { x: m.x - selection.x, y: m.y - selection.y } };
  } else {
    selection = { page: pageNum, x: m.x, y: m.y, w: 0, h: 0 };
    drag = { mode: 'create', pageNum, pc, rect, anchor: m };
  }
  drag.pt = pt;
  e.preventDefault();
});
document.addEventListener('pointermove', (e) => {
  if (!drag || !selection) return;
  const m = drag.pt(e);
  if (drag.mode === 'move') {
    selection.x = clamp(m.x - drag.off.x, 0, drag.pc.w - selection.w);
    selection.y = clamp(m.y - drag.off.y, 0, drag.pc.h - selection.h);
  } else {
    selection.x = Math.min(drag.anchor.x, m.x); selection.y = Math.min(drag.anchor.y, m.y);
    selection.w = Math.abs(m.x - drag.anchor.x); selection.h = Math.abs(m.y - drag.anchor.y);
  }
  selection.ai = false;
  drawOverlays();
});
document.addEventListener('pointerup', () => {
  if (!drag) return;
  drag = null;
  if (selection && (selection.w < 4 || selection.h < 4)) selection = null;
  if (selection) { selection.x = round1(selection.x); selection.y = round1(selection.y); selection.w = round1(selection.w); selection.h = round1(selection.h); }
  drawOverlays(); updateHint(); broadcastState();
  if (selection) notify('region-selected', `User just marked a region on page ${selection.page} of "${pdfName}": x=${selection.x}, y=${selection.y}, w=${selection.w}, h=${selection.h} (PDF points from the page's top-left). Look at it with captureSelection and respond to what they marked.`, { page: selection.page, rect: selectionData() });
});

// ---- Text selection by the user ----
let selTimer = null;
document.addEventListener('selectionchange', () => {
  clearTimeout(selTimer);
  selTimer = setTimeout(() => {
    const sel = window.getSelection();
    const text = sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, ' ').trim() : '';
    const node = sel && sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    const wrapper = node && node.closest ? node.closest('.page-wrapper') : null;
    if (!text || !wrapper) {
      if (selectedText && !text) { selectedText = null; broadcastState(); renderStatus(); }
      return;
    }
    if (selectedText && selectedText.text === text) return;
    selectedText = { page: Number(wrapper.dataset.page), text };
    broadcastState(); renderStatus();
    notify('text-selected', `User selected text on page ${selectedText.page} of "${pdfName}": "${text.slice(0, 300)}"${text.length > 300 ? '...' : ''}`, { page: selectedText.page, text: text.slice(0, 1000) });
  }, 450);
});

// ==== OPENING DOCUMENTS ====

function describeReadError(msg, shown) {
  const m = String(msg || '');
  if (/ENOENT|no such file|not found/i.test(m)) return `File not found: "${shown}".`;
  if (/Access denied/i.test(m)) return `"${shown}" is outside the folders this panel may read. Use a file name from the workspace folder or a path inside the host's working directory.`;
  if (/too large/i.test(m)) return `"${shown}" is larger than the 5 MB limit for opening PDFs.`;
  if (/Rate limit/i.test(m)) return 'The host is rate-limiting file access. Wait a second and try again.';
  if (/EISDIR|illegal operation on a directory/i.test(m)) return `"${shown}" is a folder, not a PDF file.`;
  return `"${shown}" could not be read.`;
}

function pathCandidates(input) {
  let p = String(input).trim().replace(/^["']+|["']+$/g, '');
  if (!p) return [];
  if (isAbs(p)) return [p];
  p = p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\.?mup\/mup-pdf-reader\//, '').replace(/^\.mup\/mup-pdf-reader\//, '');
  const cands = [];
  const lower = p.toLowerCase();
  const known = files.find((f) => base(f).toLowerCase() === lower) || files.find((f) => base(f).toLowerCase() === lower + '.pdf');
  if (known) cands.push(known);
  if (workspacePath && !p.includes('/')) cands.push(workspacePath + p, workspacePath + p + '.pdf');
  cands.push(p);
  return [...new Set(cands)];
}

async function readPdfBytes(input) {
  const cands = pathCandidates(input);
  if (!cands.length) return { error: 'path is empty. Example: {"path":"paper.pdf"}' };
  let lastErr = null, chosen = cands[0];
  for (const c of cands) {
    try {
      const b64 = await mup.readFileBase64(c);
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return { bytes, path: c };
    } catch (e) {
      lastErr = e; chosen = c;
      if (!/ENOENT|no such file|not found/i.test(String(e && e.message))) break;
    }
  }
  const msg = describeReadError(lastErr && lastErr.message, base(String(input)));
  const list = files.length ? ` PDFs in the workspace: ${files.map(base).slice(0, 15).join(', ')}.` : ' The workspace has no PDFs yet: ask the user to upload one or put it in the workspace folder, then call importFolder.';
  return { error: msg + (/not found/i.test(msg) ? list : '') };
}

async function openBytes(bytes, name, path, startPage) {
  if (typeof pdfjsLib === 'undefined') return { error: 'The PDF engine (pdf.js) could not be loaded, probably because the network is offline. Reload the panel when online.' };
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (!head.includes('%PDF')) return { error: `"${name}" is not a PDF file (it does not start with %PDF).` };
  let doc;
  try { doc = await pdfjsLib.getDocument({ data: bytes }).promise; }
  catch (e) {
    if (e && e.name === 'PasswordException') return { error: `"${name}" is password-protected; encrypted PDFs cannot be opened.` };
    return { error: `"${name}" could not be parsed as a PDF (it may be damaged).` };
  }
  const token = ++docToken;
  if (pdfDoc) { try { pdfDoc.destroy(); } catch {} }
  pdfDoc = doc; pdfName = name; currentPath = path; totalPages = doc.numPages;
  textCache.clear(); selection = null; finds = []; selectedText = null; pdfOutline = [];
  currentPage = 1; lastNotifiedPage = 1; lockPage = null;

  const sizes = new Array(totalPages);
  try {
    for (let i = 0; i < totalPages; i += 24) {
      const batch = [];
      for (let n = i; n < Math.min(totalPages, i + 24); n++) batch.push(doc.getPage(n + 1).then((pg) => { const vp = pg.getViewport({ scale: 1 }); sizes[n] = { w: vp.width, h: vp.height }; }));
      await Promise.all(batch);
    }
  } catch { return { error: `"${name}" has pages that could not be read.` }; }
  if (token !== docToken) return { error: 'Another PDF was opened meanwhile.' };

  container.replaceChildren(); pages = [];
  for (let i = 0; i < totalPages; i++) {
    const wrapper = document.createElement('div');
    wrapper.className = 'page-wrapper'; wrapper.dataset.page = String(i + 1);
    const canvas = document.createElement('canvas'); canvas.width = 1; canvas.height = 1;
    const textLayer = document.createElement('div'); textLayer.className = 'textLayer';
    const overlay = document.createElement('div'); overlay.className = 'page-overlay';
    wrapper.append(canvas, textLayer, overlay);
    container.appendChild(wrapper);
    pages.push({ num: i + 1, w: sizes[i].w, h: sizes[i].h, wrapper, canvas, textLayer, overlay, renderedKey: null, pendingKey: null, task: null });
  }
  $('pageControls').style.display = '';
  $('emptyState').style.display = 'none';
  scroller.style.display = '';
  zoomFactor = 1; scroller.scrollTop = 0;
  layoutPages(false);
  const sp = clamp(toInt(startPage) || 1, 1, totalPages);
  currentPage = sp; updatePageUI();
  if (sp > 1) goTo(sp, {}); else broadcastState();
  updateHint();
  if (path && !inMemoryOnly && !files.includes(path)) { files.push(path); files.sort(); }
  renderFileList();
  await loadOutline(doc, token);
  return { ok: true };
}

async function loadOutline(doc, token) {
  const out = [];
  try {
    const raw = await doc.getOutline();
    const walk = async (items, level) => {
      for (const it of items || []) {
        if (out.length >= 40 || level > 3) return;
        let page = null;
        try {
          let dest = it.dest;
          if (typeof dest === 'string') dest = await doc.getDestination(dest);
          if (Array.isArray(dest) && dest[0] != null) page = (typeof dest[0] === 'object' ? await doc.getPageIndex(dest[0]) : Number(dest[0])) + 1;
        } catch {}
        out.push({ title: String(it.title || '').slice(0, 90), page, level });
        await walk(it.items, level + 1);
      }
    };
    await walk(raw, 1);
  } catch {}
  if (token !== docToken) return;
  pdfOutline = out;
  renderOutline();
}

async function openPath(input, startPage) {
  const r = await readPdfBytes(input);
  if (r.error) return { error: r.error };
  const name = base(r.path);
  inMemoryOnly = false;
  const res = await openBytes(r.bytes, name, r.path, startPage);
  if (res.error) return res;
  store.lastOpened = { path: r.path }; save();
  return { ok: true };
}

function docSummary() {
  return {
    pdf: pdfName, page: currentPage, totalPages, pageSize: pageSizeOf(currentPage),
    outline: pdfOutline.length ? pdfOutline.slice(0, 40) : undefined,
  };
}

// ==== SIDEBAR ====

let sidebarUserHidden = false;
function setSidebar(open) { $('sidebar').classList.toggle('collapsed', !open); $('sidebarToggle').setAttribute('aria-pressed', String(!!open)); }
$('sidebarToggle').addEventListener('click', () => {
  const open = $('sidebar').classList.contains('collapsed');
  setSidebar(open);
  if (!document.body.classList.contains('narrow')) sidebarUserHidden = !open;
});
$('scrim').addEventListener('click', () => setSidebar(false));

const resizer = $('sidebarResizer');
let resizing = false;
resizer.addEventListener('mousedown', (e) => { e.preventDefault(); resizing = true; resizer.classList.add('active'); document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none'; });
document.addEventListener('mousemove', (e) => { if (resizing) $('sidebar').style.width = clamp(e.clientX - $('mainLayout').getBoundingClientRect().left, 140, 400) + 'px'; });
document.addEventListener('mouseup', () => { if (!resizing) return; resizing = false; resizer.classList.remove('active'); document.body.style.cursor = ''; document.body.style.userSelect = ''; });

function renderFileList() {
  const tree = $('fileTree');
  $('fileCount').textContent = String(files.length);
  if (!files.length) {
    tree.innerHTML = '<div class="side-empty">' + ic('folder-open') + '<span>還沒有 PDF</span></div>';
    return;
  }
  tree.innerHTML = [...files].sort().map((f) =>
    `<div class="file-item${currentPath === f ? ' active' : ''}" data-path="${esc(f)}" title="${esc(base(f))}">${ic('file-text')}<span class="file-name">${esc(base(f))}</span><button class="file-delete" data-del="${esc(f)}" title="刪除檔案" aria-label="刪除 ${esc(base(f))}">${ic('trash-2')}</button></div>`
  ).join('');
}
function renderOutline() {
  const wrap = $('outlineWrap');
  wrap.style.display = pdfOutline.length ? '' : 'none';
  $('outlineCount').textContent = String(pdfOutline.length);
  $('outlineTree').innerHTML = pdfOutline.map((o) =>
    `<div class="outline-item" data-page="${o.page || ''}" style="padding-left:${8 + (o.level - 1) * 12}px"><span class="o-title" title="${esc(o.title)}">${esc(o.title)}</span><span class="o-page">${o.page || ''}</span></div>`
  ).join('');
}
$('outlineTree').addEventListener('click', (e) => {
  const it = e.target.closest('.outline-item'); const n = toInt(it && it.dataset.page);
  if (n >= 1 && n <= totalPages) { goTo(n, { smooth: true, user: true }); if (document.body.classList.contains('narrow')) setSidebar(false); }
});

$('fileTree').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-del]');
  if (del) { e.stopPropagation(); confirmDelete(del.dataset.del); return; }
  const item = e.target.closest('.file-item');
  if (!item || !item.dataset.path) return;
  if (document.body.classList.contains('narrow')) setSidebar(false);
  if (item.dataset.path === currentPath) return;
  const r = await openPath(item.dataset.path);
  if (r.error) showNote(zhReadError(r.error), 'bad');
  else notify('pdf-opened', `User opened "${pdfName}" (${totalPages} pages) from the file list.`, { path: currentPath, pages: totalPages });
});

// ---- More menu: the zoom controls when the tool row is too narrow for them ----
const pop = (function wirePop() {
  const menu = $('popMenu'), btn = $('moreBtn');
  const close = () => { menu.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); };
  function open() {
    if (menu.classList.contains('open')) { close(); return; }
    const rows = [
      { icon: 'zoom-out', label: '縮小', run: () => $('zoomOut').click() },
      { icon: 'zoom-in', label: '放大', run: () => $('zoomIn').click() },
      { icon: 'fullscreen', label: '符合寬度', value: Math.round(zoomFactor * 100) + '%', run: () => $('zoomLevel').click() },
    ];
    menu.innerHTML = rows.map((r, i) => '<button class="pop-row" role="menuitem" data-i="' + i + '">' + ic(r.icon) + '<span>' + r.label + '</span>' + (r.value ? '<span class="val">' + r.value + '</span>' : '') + '</button>').join('');
    menu.classList.add('open'); btn.setAttribute('aria-expanded', 'true');
    const b = btn.getBoundingClientRect(), w = menu.offsetWidth;
    menu.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, b.right - w)) + 'px';
    menu.style.top = (b.bottom + 4) + 'px';
    menu.onclick = (e) => { const row = e.target.closest('.pop-row'); if (!row) return; close(); rows[Number(row.dataset.i)].run(); };
    safeFocus(menu.querySelector('.pop-row'));
  }
  btn.addEventListener('click', (e) => { e.stopPropagation(); open(); });
  menu.addEventListener('keydown', (e) => {
    const rowsEl = [...menu.querySelectorAll('.pop-row')], i = rowsEl.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); rowsEl[(i + 1) % rowsEl.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); rowsEl[(i - 1 + rowsEl.length) % rowsEl.length].focus(); }
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#popMenu') && !e.target.closest('#moreBtn')) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.classList.contains('open')) { close(); btn.focus(); } });
  window.addEventListener('resize', close);
  return { close };
})();

// Upload
$('uploadBtn').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let name = file.name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'upload.pdf';
  if (!/\.pdf$/i.test(name)) name += '.pdf';
  const bytes = new Uint8Array(await file.arrayBuffer());
  let path = null;
  if (workspacePath && bytes.length <= MAX_PDF_BYTES) {
    try {
      let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      await mup.writeFileBase64(workspacePath + name, btoa(bin));
      path = workspacePath + name;
    } catch { path = null; }
  }
  inMemoryOnly = !path;
  const res = await openBytes(bytes, name, path, 1);
  if (res.error) { showNote(zhReadError(res.error), 'bad'); return; }
  if (path) { store.lastOpened = { path }; save(); }
  else showNote(bytes.length > MAX_PDF_BYTES ? '已開啟檔案供檢視；超過 5 MB 的檔案無法存入工作區，AI 無法用檔名開啟。' : '已開啟檔案供檢視；檔案無法存入工作區。', 'bad');
  notify('pdf-uploaded', `User uploaded "${name}" (${totalPages} pages) and opened it${path ? '' : ' (view only, not in the workspace)'}.`, { name, path, pages: totalPages });
});

// Delete
let pendingDel = null;
function confirmDelete(p) { pendingDel = p; $('deleteFileName').textContent = base(p); $('deleteModal').style.display = 'block'; safeFocus($('deleteCancel')); }
function closeDelete() { pendingDel = null; $('deleteModal').style.display = 'none'; }
$('deleteConfirm').addEventListener('click', async () => {
  const p = pendingDel; closeDelete();
  if (!p) return;
  try { await mup.deleteFile(p); } catch {}
  files = files.filter((f) => f !== p);
  if (currentPath === p) { closeDocument(); }
  renderFileList(); broadcastState();
  notify('pdf-deleted', `User deleted "${base(p)}" from the workspace.`, { path: p });
});
$('deleteCancel').addEventListener('click', closeDelete);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pendingDel) closeDelete(); });

function closeDocument() {
  if (pdfDoc) { try { pdfDoc.destroy(); } catch {} }
  docToken++; pdfDoc = null; pdfName = null; currentPath = null; pages = []; totalPages = 0; currentPage = 1;
  selection = null; finds = []; selectedText = null; pdfOutline = []; textCache.clear();
  container.replaceChildren(); scroller.style.display = 'none';
  $('emptyState').style.display = ''; $('pageControls').style.display = 'none';
  renderOutline(); updateHint();
}

// ==== WORKSPACE ====

async function scanWorkspace() {
  try {
    const ws = await mup.registerWorkspace({ fileTypes: ['.pdf'], dedicated: true });
    workspacePath = ws.workspacePath;
    const found = (ws.files || []).filter((f) => /\.pdf$/i.test(f));
    const extra = files.filter((f) => !found.includes(f) && f === currentPath);
    files = [...new Set([...found, ...extra])].sort();
    renderFileList();
    return true;
  } catch (e) { return false; }
}

// ==== MUP FUNCTIONS ====

function pageArg(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return { page: fallback };
  if (typeof raw === 'string') {
    const k = raw.trim().toLowerCase();
    if (k === 'next') return { page: Math.min(totalPages, currentPage + 1) };
    if (k === 'prev' || k === 'previous') return { page: Math.max(1, currentPage - 1) };
    if (k === 'first') return { page: 1 };
    if (k === 'last') return { page: totalPages };
  }
  const n = toInt(raw);
  if (!Number.isFinite(n)) return { error: `page must be a whole number from 1 to ${totalPages}, got ${JSON.stringify(raw)}. Example: {"page":2}` };
  if (n < 1 || n > totalPages) return { error: `Page ${n} is out of range: "${pdfName}" has ${totalPages} page${totalPages === 1 ? '' : 's'} (valid 1-${totalPages}). Example: {"page":${Math.min(2, totalPages)}}` };
  return { page: n };
}
const NO_DOC = 'No PDF is open. Call importFolder to list the PDFs in the workspace, then loadPDF. Example: {"path":"paper.pdf"}';

reg('loadPDF', async (p, source) => {
  const raw = p.path ?? p.file ?? p.filename ?? p.name;
  if (typeof raw !== 'string' || !raw.trim()) return bad('path is required: the PDF file name in the workspace or a path inside the working directory. Example: {"path":"paper.pdf"}');
  let start = 1;
  if (p.page !== undefined && p.page !== null) { const n = toInt(p.page); if (!Number.isFinite(n) || n < 1) return bad(`page must be a whole number >= 1, got ${JSON.stringify(p.page)}. Example: {"path":"paper.pdf","page":2}`); start = n; }
  if (!workspacePath) await scanWorkspace();
  const r = await openPath(raw, start);
  if (r.error) return bad(r.error);
  aiFeedback(source, `開啟了「${pdfName}」`, currentPage);
  const note = start > totalPages ? ` (page ${start} does not exist, opened on page ${currentPage})` : '';
  return ok(`Opened "${pdfName}": ${totalPages} page${totalPages === 1 ? '' : 's'}, now on page ${currentPage}${note}. Page size ${pageSizeOf(currentPage).width}x${pageSizeOf(currentPage).height} pt. ${pdfOutline.length ? 'Bookmarks listed in the data.' : 'The PDF has no bookmarks.'} Next: getPageText {"page":1}.`, docSummary());
});

reg('goToPage', async (p, source) => {
  if (!pdfDoc) return bad(NO_DOC);
  const r = pageArg(p.page ?? p.pageNumber, undefined);
  if (r.page === undefined && !r.error) return bad(`page is required. Example: {"page":3} (this PDF has ${totalPages} pages).`);
  if (r.error) return bad(r.error);
  goTo(r.page, {});
  aiFeedback(source, `前往第 ${r.page} 頁，共 ${totalPages} 頁`, r.page);
  return ok(`Now on page ${r.page} of ${totalPages} in "${pdfName}". Page size ${pageSizeOf(r.page).width}x${pageSizeOf(r.page).height} pt.`, { page: r.page, totalPages, pageSize: pageSizeOf(r.page) });
});

// Validate and normalise a region (points) for a page. Returns { rect, clipped } or { error }.
function parseRegion(p, pageNum) {
  const pc = pages[pageNum - 1];
  const vals = {};
  for (const k of ['x', 'y', 'w', 'h']) {
    const n = toNum(p[k]);
    if (!Number.isFinite(n)) return { error: `${k} must be a number, got ${p[k] === undefined ? 'nothing' : JSON.stringify(p[k])}. Example: {"page":${pageNum},"x":60,"y":100,"w":300,"h":120} (page ${pageNum} is ${round1(pc.w)}x${round1(pc.h)} pt).` };
    vals[k] = n;
  }
  const fraction = String(p.unit || 'pt').toLowerCase().startsWith('frac');
  if (fraction) { vals.x *= pc.w; vals.w *= pc.w; vals.y *= pc.h; vals.h *= pc.h; }
  if (vals.w < 0) { vals.x += vals.w; vals.w = -vals.w; }
  if (vals.h < 0) { vals.y += vals.h; vals.h = -vals.h; }
  if (vals.w === 0 || vals.h === 0) return { error: `w and h must be greater than 0 (got w=${vals.w}, h=${vals.h}). Page ${pageNum} is ${round1(pc.w)}x${round1(pc.h)} pt. Example: {"x":60,"y":100,"w":300,"h":120}` };
  const x0 = clamp(vals.x, 0, pc.w), y0 = clamp(vals.y, 0, pc.h);
  const x1 = clamp(vals.x + vals.w, 0, pc.w), y1 = clamp(vals.y + vals.h, 0, pc.h);
  if (x1 - x0 < 1 || y1 - y0 < 1) return { error: `The region lies outside page ${pageNum}, which is ${round1(pc.w)}x${round1(pc.h)} pt (origin top-left, y grows downwards). Got x=${round1(vals.x)}, y=${round1(vals.y)}, w=${round1(vals.w)}, h=${round1(vals.h)}.${fraction ? '' : ' To use 0-1 fractions add "unit":"fraction".'}` };
  const clipped = Math.abs(x0 - vals.x) > 0.5 || Math.abs(y0 - vals.y) > 0.5 || Math.abs(x1 - (vals.x + vals.w)) > 0.5 || Math.abs(y1 - (vals.y + vals.h)) > 0.5;
  return { rect: { x: round1(x0), y: round1(y0), w: round1(x1 - x0), h: round1(y1 - y0) }, clipped };
}

function applySelection(pageNum, rect, source) {
  const byAi = source !== 'user';
  selection = { page: pageNum, ...rect, ai: byAi, aiAt: byAi ? Date.now() : 0 };
  setSelectMode(true);
  finds = [];
  drawOverlays(); updateHint();
  if (byAi) setTimeout(drawOverlays, 2850);
  scrollToRect(pageNum, rect);
  aiFeedback(source, `標記了第 ${pageNum} 頁的區域`, null);
  broadcastState();
}

reg('setSelection', async (p, source) => {
  if (!pdfDoc) return bad(NO_DOC);
  const pg = pageArg(p.page, currentPage);
  if (pg.error) return bad(pg.error);
  const r = parseRegion(p, pg.page);
  if (r.error) return bad(r.error);
  applySelection(pg.page, r.rect, source);
  return ok(`Region marked on page ${pg.page}: x=${r.rect.x}, y=${r.rect.y}, w=${r.rect.w}, h=${r.rect.h} pt${r.clipped ? ' (clipped to the page)' : ''}. Call captureSelection to see it.`, { page: pg.page, rect: r.rect, clipped: r.clipped, pageSize: pageSizeOf(pg.page) });
});

reg('clearSelection', async (p, source) => {
  const had = !!selection || finds.length > 0;
  selection = null; finds = [];
  drawOverlays(); updateHint(); broadcastState();
  if (had) aiFeedback(source, '清除了標記', null);
  return ok(had ? 'Region selection cleared.' : 'There was no selection to clear.');
});

async function renderRegionPng(pageNum, rect, scaleIn) {
  const page = await pdfDoc.getPage(pageNum);
  let scale = clamp(Number.isFinite(scaleIn) ? scaleIn : 2, 0.5, 4);
  scale = Math.min(scale, 2000 / Math.max(rect.w, rect.h));
  const w = Math.max(1, Math.round(rect.w * scale)), h = Math.max(1, Math.round(rect.h * scale));
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  const vp = page.getViewport({ scale, offsetX: -rect.x * scale, offsetY: -rect.y * scale });
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return { base64: cv.toDataURL('image/png').split(',')[1], w, h, scale };
}

reg('captureSelection', async (p, source) => {
  if (!pdfDoc) return bad(NO_DOC);
  const keys = ['x', 'y', 'w', 'h'];
  const given = keys.filter((k) => p[k] !== undefined && p[k] !== null);
  let pageNum, rect, whole = false;
  if (given.length && given.length < 4) return bad(`x, y, w and h must be given together (missing: ${keys.filter((k) => !given.includes(k)).join(', ')}). Example: {"page":2,"x":60,"y":100,"w":300,"h":120}`);
  if (given.length === 4) {
    const pg = pageArg(p.page, currentPage); if (pg.error) return bad(pg.error);
    const r = parseRegion(p, pg.page); if (r.error) return bad(r.error);
    pageNum = pg.page; rect = r.rect;
    applySelection(pageNum, rect, source);
  } else if (p.page !== undefined && p.page !== null && p.page !== '') {
    const pg = pageArg(p.page, currentPage); if (pg.error) return bad(pg.error);
    pageNum = pg.page; rect = { x: 0, y: 0, w: round1(pages[pageNum - 1].w), h: round1(pages[pageNum - 1].h) }; whole = true;
    goTo(pageNum, {}); aiFeedback(source, `擷取了第 ${pageNum} 頁`, pageNum);
  } else if (selection) {
    pageNum = selection.page; rect = { x: selection.x, y: selection.y, w: selection.w, h: selection.h };
  } else return bad('No region is selected. Draw one with setSelection {"page":1,"x":60,"y":100,"w":300,"h":120}, or pass the region here, or pass {"page":N} to capture a whole page.');
  const sc = p.scale === undefined || p.scale === null ? 2 : toNum(p.scale);
  if (!Number.isFinite(sc) || sc <= 0) return bad(`scale must be a number between 0.5 and 4, got ${JSON.stringify(p.scale)}. Example: {"scale":2}`);
  let img;
  try { img = await renderRegionPng(pageNum, rect, sc); } catch (e) { console.warn('[pdf-reader] capture failed', e); return bad(`Could not render page ${pageNum}. Try again, or call goToPage {"page":${pageNum}} first.`); }
  let savedNote = '', savedAs;
  if (p.saveTo !== undefined && p.saveTo !== null && String(p.saveTo).trim() !== '') {
    let name = base(String(p.saveTo).trim()).replace(/[:*?"<>|]/g, '_');
    if (!name || name === '.' || name === '..') return bad('saveTo must be a file name such as "figure1.png" (it is saved in the workspace folder).');
    if (!/\.png$/i.test(name)) name += '.png';
    if (!workspacePath && !(await scanWorkspace())) return bad('The workspace folder is not available, so the PNG cannot be saved. Capture without saveTo.');
    try { await mup.writeFileBase64(workspacePath + name, img.base64); savedAs = workspacePath + name; savedNote = ` Saved as "${name}" in the workspace (embed it in a Markdown note with ![](../mup-pdf-reader/${name})).`; }
    catch (e) { return bad(`The image was rendered but could not be saved as "${name}": ${/Access denied/.test(String(e && e.message)) ? 'access denied by the host' : 'the host refused the write'}. Use a plain file name such as "figure1.png".`); }
  }
  return {
    content: [
      { type: 'image', data: img.base64, mimeType: 'image/png' },
      { type: 'text', text: `${whole ? 'Whole page' : 'Region'} ${pageNum} of "${pdfName}": x=${rect.x}, y=${rect.y}, w=${rect.w}, h=${rect.h} pt, rendered ${img.w}x${img.h} px at ${Math.round(img.scale * 100) / 100}x.${savedNote}` },
      ...(savedAs ? [{ type: 'data', data: { saved: savedAs, page: pageNum, rect } }] : []),
    ],
    isError: false,
  };
});

reg('getPageText', async (p) => {
  if (!pdfDoc) return bad(NO_DOC);
  const pg = pageArg(p.page ?? p.pageNumber, currentPage); if (pg.error) return bad(pg.error);
  let offset = 0;
  if (p.offset !== undefined && p.offset !== null) { offset = toInt(p.offset); if (!Number.isFinite(offset) || offset < 0) return bad(`offset must be a whole number >= 0, got ${JSON.stringify(p.offset)}. Example: {"page":${pg.page},"offset":3500}`); }
  let maxChars = 3500;
  if (p.maxChars !== undefined && p.maxChars !== null) { const m = toInt(p.maxChars); if (!Number.isFinite(m) || m < 1) return bad(`maxChars must be a whole number (200-6000), got ${JSON.stringify(p.maxChars)}. Example: {"page":${pg.page},"maxChars":2000}`); maxChars = clamp(m, 200, 6000); }
  const d = await pageData(pg.page);
  const total = d.text.length;
  if (total === 0) return ok(`Page ${pg.page} of ${totalPages} has no extractable text (it may be a scanned image or a figure). Use captureSelection {"page":${pg.page}} to see it.`, { page: pg.page, totalPages, text: '', totalChars: 0, offset: 0, returned: 0, hasMore: false });
  if (offset >= total) return bad(`offset ${offset} is past the end of page ${pg.page}'s text (${total} characters). Example: {"page":${pg.page},"offset":0}`);
  let len = Math.min(maxChars, total - offset), data;
  for (;;) {
    const chunk = d.text.slice(offset, offset + len);
    data = { page: pg.page, totalPages, text: chunk, totalChars: total, offset, returned: chunk.length, hasMore: offset + chunk.length < total, nextOffset: offset + chunk.length < total ? offset + chunk.length : null };
    if (JSON.stringify(data).length <= DATA_BUDGET || len <= 200) break;
    len = Math.floor(len * 0.85);
  }
  return ok(`Page ${pg.page}/${totalPages}: characters ${offset}-${offset + data.returned} of ${total}.${data.hasMore ? ` More remains: call getPageText again with {"page":${pg.page},"offset":${data.nextOffset}}.` : ' End of page.'}`, data);
});

reg('searchPDF', async (p, source) => {
  if (!pdfDoc) return bad(NO_DOC);
  const raw = p.query ?? p.text ?? p.q;
  if (typeof raw !== 'string' || !raw.trim()) return bad('query is required: the text to look for. Example: {"query":"attention"}');
  const q = raw.trim().replace(/\s+/g, ' ').toLowerCase();
  let maxResults = 10;
  if (p.maxResults !== undefined && p.maxResults !== null) { const m = toInt(p.maxResults); if (!Number.isFinite(m) || m < 1) return bad(`maxResults must be a whole number from 1 to 50, got ${JSON.stringify(p.maxResults)}. Example: {"query":"${q}","maxResults":5}`); maxResults = clamp(m, 1, 50); }
  const show = p.show !== false && p.show !== 'false';
  const found = [];
  let totalMatches = 0, noText = 0;
  const pagesHit = new Set();
  for (let n = 1; n <= totalPages && totalMatches < 500; n++) {
    const d = await pageData(n);
    if (!d.text) { noText++; continue; }
    const flat = d.text.replace(/\s/g, ' ').toLowerCase();
    let i = flat.indexOf(q);
    while (i !== -1 && totalMatches < 500) {
      totalMatches++; pagesHit.add(n);
      const rect = spanRect(d.spans, i, q.length);
      const s0 = Math.max(0, i - 40), s1 = Math.min(d.text.length, i + q.length + 60);
      found.push({ page: n, snippet: (s0 > 0 ? '…' : '') + d.text.slice(s0, s1).replace(/\s+/g, ' ') + (s1 < d.text.length ? '…' : ''), rect });
      i = flat.indexOf(q, i + Math.max(1, q.length));
    }
  }
  const results = [];
  for (const m of found) { if (results.length >= maxResults) break; results.push(m); if (JSON.stringify(results).length > DATA_BUDGET - 600) { results.pop(); break; } }
  const summary = `${totalMatches}${totalMatches >= 500 ? '+' : ''} match${totalMatches === 1 ? '' : 'es'} for "${raw.trim()}" on page${pagesHit.size === 1 ? '' : 's'} ${[...pagesHit].slice(0, 20).join(', ') || '-'}`;
  if (show && found.length) {
    findQuery = raw.trim();
    finds = found.slice(0, 200).filter((m) => m.rect).map((m) => ({ page: m.page, rect: m.rect }));
    selection = null; drawOverlays(); updateHint();
    const first = found[0];
    if (first.rect) scrollToRect(first.page, first.rect); else goTo(first.page, {});
    aiFeedback(source, `搜尋「${raw.trim().slice(0, 30)}」，找到 ${totalMatches} 處`, first.page);
  }
  const hint = totalMatches === 0 ? (noText === totalPages ? ' This PDF has no text layer (scanned); use captureSelection {"page":N} to look at pages.' : ' Try a shorter or differently spelled query.') : (results.length < totalMatches ? ` Showing the first ${results.length}; narrow the query (or raise maxResults, max 50) to see others.` : '');
  return ok(summary + '.' + hint, { query: raw.trim(), totalMatches, shown: results.length, matches: results });
});

function contextData() {
  return {
    pdf: pdfName, page: pdfDoc ? currentPage : null, totalPages, pageSize: pdfDoc ? pageSizeOf(currentPage) : null,
    zoomPercent: Math.round(zoomFactor * 100), selectToolOn: selectMode, selection: selectionData(),
    selectedText: selectedText ? { page: selectedText.page, text: selectedText.text.slice(0, 600) } : null,
    outline: pdfOutline.length ? pdfOutline.slice(0, 25) : undefined,
    files: files.map(base).slice(0, 40),
  };
}
reg('getContext', async () => {
  const parts = [pdfDoc ? `"${pdfName}" page ${currentPage} of ${totalPages}` : 'no PDF open'];
  if (selection) parts.push(`region on page ${selection.page}: x=${round1(selection.x)}, y=${round1(selection.y)}, w=${round1(selection.w)}, h=${round1(selection.h)} pt`);
  if (selectedText) parts.push(`user selected text on page ${selectedText.page}: "${selectedText.text.slice(0, 120)}"`);
  parts.push(`${files.length} PDF${files.length === 1 ? '' : 's'} in the workspace`);
  return ok(parts.join('; ') + '.', contextData());
});

reg('importFolder', async () => {
  const okScan = await scanWorkspace();
  if (!okScan) return bad('The workspace folder could not be scanned. Try again in a moment.');
  const names = files.map(base);
  return ok(names.length ? `${names.length} PDF${names.length === 1 ? '' : 's'} in the workspace: ${names.slice(0, 30).join(', ')}. Open one with loadPDF {"path":"${names[0]}"}.` : 'The workspace has no PDFs. Ask the user to upload one (Upload button) or copy one into the workspace folder, then call importFolder again.', { files: names.slice(0, 60), workspacePath });
});

// ==== INIT ====

mup.onReady(async (params) => {
  if (params && params.theme === 'dark') document.body.classList.add('dark');
  loadStore();
  updateBreakpoints();
  setSidebar(!document.body.classList.contains('narrow'));
  renderFileList();
  await scanWorkspace();
  if (!pdfDoc && store.lastOpened && store.lastOpened.path && files.includes(store.lastOpened.path)) {
    const r = await openPath(store.lastOpened.path, 1);
    if (r.error) { store.lastOpened = null; save(); }
  }
  broadcastState();
});
mup.onThemeChange((theme) => document.body.classList.toggle('dark', theme === 'dark'));
updateBreakpoints();
renderStatus();
