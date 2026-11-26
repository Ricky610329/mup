'use strict';
/* MUP Slides panel.
   Layout of this file: 1 constants/themes, 2 text helpers, 3 charts and tables, 4 slide rendering,
   5 editor UI, 6 export, 7 state/library, 8 normalisers, 9 MUP functions, 10 reading mode, 11 init. */

// =====================================================================
// 1. Constants, themes, state
// =====================================================================
const LAYOUTS = ['title', 'section', 'content', 'two-column', 'image', 'image-text', 'embed', 'blank'];
const THEME_NAMES = ['light', 'dark', 'blue', 'green', 'midnight', 'warm'];
const RATIO_NAMES = ['16:9', '4:3', '1:1', '9:16'];
const RATIOS = { '16:9': '16/9', '4:3': '4/3', '1:1': '1/1', '9:16': '9/16' };
// Fixed design sizes: slides always render at this size and are scaled to fit. Text is sized in em from BASE_PX.
const DESIGN_SIZES = { '16:9': [960, 540], '4:3': [800, 600], '1:1': [700, 700], '9:16': [450, 800] };
const BASE_PX = { '16:9': 16, '4:3': 16, '1:1': 15, '9:16': 13 };
const STORAGE_KEY = 'mup-slides-data';
const LIBRARY_KEY = 'mup-slides-library';
const MAX_LIBRARY = 30;

// Deck themes are content design, not interface chrome: each is a deliberate flat palette (no gradients, no blobs).
// label = the name shown to people; the function values stay light / dark / blue / green / midnight / warm.
const themes = {
  light:    { label: '淺色', dark: false, bg: '#fefdfb', bg2: '#f5f2ec', text: '#2b303a', heading: '#12161d', accent: '#b03a2e', accent2: '#2f6b73', muted: '#6b6f78', border: '#e3dfd7', codeBg: '#f1eee7' },
  dark:     { label: '深色', dark: true,  bg: '#1a1c20', bg2: '#23262b', text: '#d3d6db', heading: '#ffffff', accent: '#ee7b66', accent2: '#7cb9ae', muted: '#9096a0', border: '#33363d', codeBg: '#262930' },
  blue:     { label: '深藍', dark: true,  bg: '#0f1d31', bg2: '#172a45', text: '#d1d9e6', heading: '#ffffff', accent: '#db9460', accent2: '#86b6c9', muted: '#8b9cb4', border: '#25395a', codeBg: '#14253d' },
  green:    { label: '淡綠', dark: false, bg: '#f5f6f0', bg2: '#e8ebdf', text: '#2b3a31', heading: '#16301f', accent: '#2f6b4f', accent2: '#a0522d', muted: '#66756a', border: '#d9ddcd', codeBg: '#e9ece0' },
  midnight: { label: '午夜', dark: true,  bg: '#0e0c16', bg2: '#171421', text: '#cfccd8', heading: '#f7f5fa', accent: '#f0907a', accent2: '#7bd5c1', muted: '#8b879b', border: '#2a2639', codeBg: '#171421' },
  warm:     { label: '暖米', dark: false, bg: '#fbf6eb', bg2: '#f3ead7', text: '#43341f', heading: '#27190a', accent: '#b8531a', accent2: '#2f6f68', muted: '#85704f', border: '#e7d9bc', codeBg: '#f1e6cd' },
};
const LAYOUT_ZH = { title: '標題頁', section: '章節頁', content: '內容', 'two-column': '雙欄', image: '圖片', 'image-text': '圖文', embed: '嵌入', blank: '空白' };
const CHART_ZH = { line: '折線圖', bar: '長條圖', pie: '圓餅圖' };
const POS_ZH = { left: '左', right: '右', top: '上', bottom: '下' };
const FIT_ZH = { cover: '填滿裁切', contain: '完整顯示' };

let slides = [];          // [{layout, content:{}, notes?, _chart?, _table?}]
let currentIndex = 0;
let theme = 'light';
let aspectRatio = '16:9';
let presentationTitle = '';
let readingMode = false;
let readingIndex = 0;
let flash = null;         // {index, until} - highlight for model-driven changes; survives re-renders until it expires

// =====================================================================
// 2. Text helpers
// =====================================================================
class UserError extends Error {}
function bad(msg) { throw new UserError(msg); }
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const r1 = (n) => Math.round(n * 10) / 10;

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function clip(s, n) {
  s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s;
}
function plain(s) {
  return String(s == null ? '' : s).replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, ' ').replace(/[*_`#>~]/g, '').replace(/^\s*[-+]\s+/gm, '').replace(/\s+/g, ' ').trim();
}

function hexRgb(h) {
  h = String(h).replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function hexHue(h) {
  const [r, g, b] = hexRgb(h).map((v) => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return -1;
  let hh;
  if (mx === r) hh = ((g - b) / d) % 6; else if (mx === g) hh = (b - r) / d + 2; else hh = (r - g) / d + 4;
  return (hh * 60 + 360) % 360;
}
function lum(h) {
  const [r, g, b] = hexRgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function onColor(h) { return lum(h) > 0.45 ? '#0f172a' : '#ffffff'; }
function seriesColors(th) {
  const base = th.dark
    ? ['#6dbfc7', '#e5a15a', '#9cc27a', '#e58aa1', '#a3adbb', '#d8896b', '#8fb8e0', '#c9b27c']
    : ['#2f6b73', '#b9771f', '#55713c', '#b8566f', '#5e6a7a', '#9a5b34', '#3f6ea0', '#8a7a4a'];
  const ah = hexHue(th.accent);
  const out = [th.accent];
  for (const c of base) {
    const d = Math.abs(hexHue(c) - ah);
    if (Math.min(d, 360 - d) >= 40) out.push(c);
  }
  return out;
}

// ---- Markdown (marked from CDN, with a small offline fallback) ----
function normalizeMd(s) {
  s = String(s == null ? '' : s).replace(/\r\n?/g, '\n');
  if (s.indexOf('\n') === -1 && /\\n/.test(s)) s = s.replace(/\\n/g, '\n');
  return s.replace(/^([ \t]*)[•·▪●○◦‣]\s*/gm, '$1- ');
}
function miniInline(t) {
  t = esc(t);
  return t.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>').replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
}
function miniMd(src) {
  let out = '', para = [];
  const stack = [];
  const flush = () => { if (para.length) { out += '<p>' + miniInline(para.join(' ')) + '</p>'; para = []; } };
  const closeTo = (n) => { while (stack.length > n) out += '</li></' + stack.pop().type + '>'; };
  for (const raw of src.split('\n')) {
    const line = raw.replace(/\s+$/, '');
    let m;
    if (!line.trim()) { flush(); closeTo(0); continue; }
    if ((m = line.match(/^(#{1,6})\s+(.*)$/))) { flush(); closeTo(0); const n = Math.min(m[1].length, 3); out += `<h${n}>${miniInline(m[2])}</h${n}>`; continue; }
    if ((m = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/))) {
      flush();
      const indent = m[1].length, type = /\d/.test(m[2]) ? 'ol' : 'ul';
      while (stack.length && stack[stack.length - 1].indent > indent) out += '</li></' + stack.pop().type + '>';
      const top = stack[stack.length - 1];
      if (!top || top.indent < indent) { out += '<' + type + '><li>'; stack.push({ type, indent }); } else out += '</li><li>';
      out += miniInline(m[3]);
      continue;
    }
    if ((m = line.match(/^>\s?(.*)$/))) { flush(); closeTo(0); out += '<blockquote>' + miniInline(m[1]) + '</blockquote>'; continue; }
    if (stack.length && /^\s+/.test(line)) { out += ' ' + miniInline(line.trim()); continue; }
    closeTo(0); para.push(line.trim());
  }
  flush(); closeTo(0);
  return out;
}
// Remove active content from model-supplied HTML (scripts, inline handlers, javascript: links).
function sanitize(html) {
  const t = document.createElement('template');
  t.innerHTML = String(html == null ? '' : html);
  t.content.querySelectorAll('script,link,meta,object,embed,base').forEach((n) => n.remove());
  t.content.querySelectorAll('*').forEach((el) => {
    for (const a of Array.from(el.attributes)) {
      const n = a.name.toLowerCase();
      if (n.startsWith('on')) el.removeAttribute(a.name);
      else if ((n === 'href' || n === 'src' || n === 'xlink:href' || n === 'action') && /^\s*(javascript|vbscript):/i.test(a.value)) el.removeAttribute(a.name);
    }
  });
  return t.innerHTML;
}
function renderMd(s) {
  s = normalizeMd(s);
  if (!s.trim()) return '';
  let html;
  try { html = (window.marked && marked.parse) ? marked.parse(s, { gfm: true }) : miniMd(s); } catch (e) { html = miniMd(s); }
  if (typeof html !== 'string') html = miniMd(s);
  return sanitize(html);
}
function renderInline(s) {
  s = String(s == null ? '' : s);
  try {
    if (window.marked && marked.parseInline) { const h = marked.parseInline(s); if (typeof h === 'string') return sanitize(h); }
  } catch (e) { /* fall through */ }
  return miniInline(s);
}

// =====================================================================
// 3. Charts and tables (SVG / HTML generated from data, theme aware)
// =====================================================================
const chartCache = new Map();
let chartUid = 0;

function niceStep(range, target) {
  const raw = range / Math.max(1, target);
  const exp = Math.floor(Math.log10(raw));
  const f = raw / Math.pow(10, exp);
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nf * Math.pow(10, exp);
}
function decimalsFor(step) {
  const s = String(Number(step.toPrecision(6)));
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}
function fmtNum(v, dec) {
  const n = Number(Number(v).toFixed(dec));
  return n.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}
function fmtVal(v) {
  const n = Number(Number(v).toFixed(2));
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}
function tw(s, fs) {
  let w = 0;
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    w += c > 0x2E80 ? fs : /[A-Z0-9MW]/.test(ch) ? fs * 0.64 : /[ilj.,:;'|!() ]/.test(ch) ? fs * 0.3 : fs * 0.55;
  }
  return w;
}
function fitText(s, maxW, fs) {
  s = String(s);
  if (tw(s, fs) <= maxW) return s;
  let out = '';
  for (const ch of s) { if (tw(out + ch + '…', fs) > maxW) break; out += ch; }
  return out + '…';
}
function wrapLabel(s, maxW, fs, maxLines) {
  s = String(s);
  if (tw(s, fs) <= maxW) return [s];
  const spaced = /\s/.test(s);
  const cjk = /[⺀-鿿가-힯]/.test(s);
  const toks = spaced ? s.split(/\s+/) : cjk ? Array.from(s) : [s];
  const join = spaced ? ' ' : '';
  const lines = [];
  let cur = '';
  for (const t of toks) {
    const next = cur ? cur + join + t : t;
    if (cur && tw(next, fs) > maxW) { lines.push(cur); cur = t; } else cur = next;
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) { const keep = lines.slice(0, maxLines); keep[maxLines - 1] = fitText(lines.slice(maxLines - 1).join(join), maxW, fs); return keep.map((l) => fitText(l, maxW, fs)); }
  return lines.map((l) => fitText(l, maxW, fs));
}
function svgOpen(W, H, label) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${r1(W)} ${r1(H)}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(label)}" style="display:block;font-family:inherit">`;
}
function chartLabel(chart) {
  const d = chart.data || {};
  return `${chart.type} chart: ${(d.datasets || []).map((s) => s.label).join(', ')} by ${(d.labels || []).slice(0, 8).join(', ')}`;
}

function drawLegend(items, o) {
  // items: [{label, color, dashed}], o: {x, y, maxW, fs, k, th, line, vertical}
  let svg = '';
  const { fs, k, th } = o;
  let x = o.x, y = o.y;
  const labelMax = o.vertical ? o.maxW - 26 * k : Math.max(60, o.maxW * 0.4);
  items.forEach((it) => {
    const label = fitText(it.label, labelMax, fs);
    const w = 24 * k + tw(label, fs) + 18 * k;
    if (!o.vertical && x + w > o.x + o.maxW + 1 && x > o.x) { x = o.x; y += fs * 1.7; }
    if (o.line) svg += `<line x1="${r1(x)}" y1="${r1(y)}" x2="${r1(x + 16 * k)}" y2="${r1(y)}" stroke="${it.color}" stroke-width="${r1(3 * k)}" stroke-linecap="butt"${it.dashed ? ` stroke-dasharray="${r1(5 * k)},${r1(3 * k)}"` : ''}/>`;
    else svg += `<rect x="${r1(x)}" y="${r1(y - 6 * k)}" width="${r1(12 * k)}" height="${r1(12 * k)}" fill="${it.color}"/>`;
    svg += `<text x="${r1(x + (o.line ? 22 : 19) * k)}" y="${r1(y + fs * 0.35)}" fill="${th.text}" font-size="${r1(fs)}">${esc(label)}</text>`;
    if (o.vertical) y += fs * 1.9; else x += w;
  });
  return svg;
}

function drawAnnotations(list, th, W, H) {
  if (!Array.isArray(list)) return '';
  let svg = '';
  list.forEach((a) => {
    if (!isObj(a) || a.text == null || !isFinite(Number(a.x)) || !isFinite(Number(a.y))) return;
    const color = a.color && /^#[0-9a-f]{3,8}$|^[a-z]+$/i.test(a.color) ? a.color : th.accent;
    const x = Number(a.x) * W / 800, y = Number(a.y) * H / 400;
    svg += `<text x="${r1(x)}" y="${r1(y)}" text-anchor="${['start', 'middle', 'end'].includes(a.anchor) ? a.anchor : 'start'}" fill="${color}" font-size="${Number(a.fontSize) || 13}" font-weight="${a.bold ? 700 : 500}">${esc(a.text)}</text>`;
  });
  return svg;
}

function cartesianChart(chart, th, box, isLine) {
  const o = chart.options || {};
  const labels = chart.data.labels, ds = chart.data.datasets;
  const k = Math.max(0.7, box.k);
  const W = box.w, H = box.h;
  const fs = Math.max(11.5, 14 * k);
  const colors = seriesColors(th);
  const stacked = !isLine && !!o.stacked && ds.length > 1;
  const showLegend = o.showLegend != null ? !!o.showLegend : ds.length > 1;
  const legendPos = ['top', 'bottom', 'right'].includes(o.legendPosition) ? o.legendPosition : 'top';

  // value domain
  let vals = [];
  if (stacked) labels.forEach((_, i) => { let pos = 0, neg = 0; ds.forEach((d) => { const v = d.values[i]; if (v == null) return; if (v >= 0) pos += v; else neg += v; }); vals.push(pos, neg); });
  else ds.forEach((d) => d.values.forEach((v) => { if (v != null) vals.push(v); }));
  if (!vals.length) vals = [0, 1];
  let dMin = Math.min(...vals), dMax = Math.max(...vals);
  const pointCount = labels.length * ds.length;
  const showValues = o.showValues != null ? !!o.showValues : (isLine ? pointCount <= 14 : pointCount <= 16 && !stacked);
  let lo, hi;
  if (isLine) {
    const span = dMax - dMin || Math.abs(dMax) * 0.2 || 1;
    lo = dMin - span * 0.12; hi = dMax + span * 0.12 + (showValues ? span * 0.06 : 0);
    if (dMin >= 0 && lo < 0) lo = 0;
  } else {
    lo = Math.min(0, dMin); hi = Math.max(0, dMax);
    if (hi <= lo) hi = lo + 1;
    if (showValues && !stacked) hi += (hi - lo) * 0.08;
  }
  let axisMin, axisMax, step;
  const explicitMin = typeof o.yMin === 'number', explicitMax = typeof o.yMax === 'number';
  if (explicitMin || explicitMax) {
    axisMin = explicitMin ? o.yMin : Math.min(lo, 0);
    axisMax = explicitMax ? o.yMax : hi;
    if (axisMax <= axisMin) axisMax = axisMin + 1;
    step = niceStep(axisMax - axisMin, 5);
    if (!explicitMax) axisMax = axisMin + Math.ceil((axisMax - axisMin) / step - 1e-9) * step;
  } else {
    step = niceStep(hi - lo, 5);
    axisMin = Math.floor(lo / step + 1e-9) * step;
    axisMax = Math.ceil(hi / step - 1e-9) * step;
  }
  const dec = decimalsFor(step);
  const suffix = o.ySuffix == null ? '' : String(o.ySuffix);
  const ticks = [];
  for (let i = 0; i < 40; i++) { const t = axisMin + i * step; if (t > axisMax + step * 1e-6) break; ticks.push(Number(t.toFixed(10))); }

  // geometry
  const tickW = Math.max(...ticks.map((t) => tw(fmtNum(t, dec) + suffix, fs)));
  const legendItems = ds.map((d, i) => ({ label: d.label, color: colors[i % colors.length], dashed: d.style === 'dashed' }));
  const rightLegendW = showLegend && legendPos === 'right' ? Math.min(W * 0.3, Math.max(...legendItems.map((it) => tw(it.label, fs))) + 40 * k) : 0;
  const yTitle = o.yLabel ? String(o.yLabel) : '', xTitle = o.xLabel ? String(o.xLabel) : '';
  const padL = tickW + 16 * k + (yTitle ? fs + 8 : 0);
  const padR = 12 * k + rightLegendW;
  const legendRowsTop = showLegend && legendPos !== 'right' ? 1 : 0;
  let padT = 14 * k + (legendRowsTop && legendPos === 'top' ? fs * 2.1 : 0);
  const x0 = padL, x1 = W - padR;
  const bandW = (x1 - x0) / labels.length;
  const maxLines = bandW > fs * 6 ? 2 : 1;
  const wrapped = labels.map((l) => wrapLabel(l, bandW - 6 * k, fs, maxLines));
  const lineCount = Math.max(...wrapped.map((w) => w.length));
  const skip = bandW < fs * 1.5 ? Math.ceil((fs * 1.6) / bandW) : 1;
  let padB = 10 * k + lineCount * fs * 1.25 + (xTitle ? fs * 1.5 : 0) + (legendRowsTop && legendPos === 'bottom' ? fs * 2.1 : 0);
  const y0 = padT, y1 = H - padB;
  const toY = (v) => y1 - ((Math.min(Math.max(v, axisMin), axisMax) - axisMin) / (axisMax - axisMin)) * (y1 - y0);
  const baseV = Math.min(Math.max(0, axisMin), axisMax);
  const uid = ++chartUid;

  let svg = svgOpen(W, H, chartLabel(chart));
  // grid + y axis
  ticks.forEach((t, i) => {
    const y = toY(t);
    const isBase = Math.abs(t - baseV) < step * 1e-6;
    svg += `<line x1="${r1(x0)}" y1="${r1(y)}" x2="${r1(x1)}" y2="${r1(y)}" stroke="${isBase ? th.muted : th.border}" stroke-width="${isBase ? 1.4 : 1}"${isBase ? ' opacity="0.7"' : ''}/>`;
    svg += `<text x="${r1(x0 - 10 * k)}" y="${r1(y + fs * 0.35)}" text-anchor="end" fill="${th.muted}" font-size="${r1(fs)}">${esc(fmtNum(t, dec) + suffix)}</text>`;
  });
  // x labels
  labels.forEach((_, i) => {
    if (i % skip) return;
    const cx = x0 + (i + 0.5) * bandW;
    wrapped[i].forEach((ln, li) => {
      svg += `<text x="${r1(cx)}" y="${r1(y1 + fs * 1.45 + li * fs * 1.25)}" text-anchor="middle" fill="${th.muted}" font-size="${r1(fs)}">${esc(ln)}</text>`;
    });
  });
  if (xTitle) svg += `<text x="${r1((x0 + x1) / 2)}" y="${r1(y1 + fs * 1.45 + lineCount * fs * 1.25 + fs * 0.8)}" text-anchor="middle" fill="${th.text}" font-size="${r1(fs)}" font-weight="600">${esc(xTitle)}</text>`;
  if (yTitle) svg += `<text transform="translate(${r1(fs)} ${r1((y0 + y1) / 2)}) rotate(-90)" text-anchor="middle" fill="${th.text}" font-size="${r1(fs)}" font-weight="600">${esc(yTitle)}</text>`;

  const valLabel = (v) => esc(fmtVal(v) + suffix);
  if (!isLine) {
    const n = ds.length;
    const groupPad = bandW * 0.24;
    const cluster = bandW - groupPad;
    const gap = n > 1 && !stacked ? 3 * k : 0;
    const barW = Math.min(stacked ? cluster : (cluster - gap * (n - 1)) / n, 84 * k);
    const totalW = stacked ? barW : barW * n + gap * (n - 1);
    labels.forEach((_, gi) => {
      const gx = x0 + gi * bandW + (bandW - totalW) / 2;
      if (stacked) {
        let posTop = baseV, negTop = baseV;
        const segs = [];
        ds.forEach((d, di) => {
          const v = d.values[gi]; if (v == null || v === 0) return;
          const from = v >= 0 ? posTop : negTop, to = from + v;
          if (v >= 0) posTop = to; else negTop = to;
          segs.push({ di, v, ya: toY(from), yb: toY(to), top: false });
        });
        segs.forEach((s) => {
          const y = Math.min(s.ya, s.yb), h = Math.abs(s.ya - s.yb);
          if (h < 0.5) return;
          svg += `<rect x="${r1(gx)}" y="${r1(y)}" width="${r1(barW)}" height="${r1(h)}" fill="${colors[s.di % colors.length]}" stroke="${th.bg}" stroke-width="1"/>`;
          if (o.showValues && h > fs * 1.3) svg += `<text x="${r1(gx + barW / 2)}" y="${r1(y + h / 2 + fs * 0.35)}" text-anchor="middle" fill="${onColor(colors[s.di % colors.length])}" font-size="${r1(fs * 0.92)}" font-weight="600">${valLabel(s.v)}</text>`;
        });
      } else {
        ds.forEach((d, di) => {
          const v = d.values[gi]; if (v == null) return;
          const x = gx + di * (barW + gap), yv = toY(v), yb = toY(baseV);
          const h = Math.abs(yb - yv);
          const up = v >= baseV;
          const rr = Math.min(2 * k, barW / 2, Math.max(h, 0));
          const col = colors[di % colors.length];
          if (h >= 0.5) {
            const path = up
              ? `M${r1(x)},${r1(yb)} L${r1(x)},${r1(yv + rr)} Q${r1(x)},${r1(yv)} ${r1(x + rr)},${r1(yv)} L${r1(x + barW - rr)},${r1(yv)} Q${r1(x + barW)},${r1(yv)} ${r1(x + barW)},${r1(yv + rr)} L${r1(x + barW)},${r1(yb)} Z`
              : `M${r1(x)},${r1(yb)} L${r1(x)},${r1(yv - rr)} Q${r1(x)},${r1(yv)} ${r1(x + rr)},${r1(yv)} L${r1(x + barW - rr)},${r1(yv)} Q${r1(x + barW)},${r1(yv)} ${r1(x + barW)},${r1(yv - rr)} L${r1(x + barW)},${r1(yb)} Z`;
            svg += `<path d="${path}" fill="${col}"/>`;
          }
          if (showValues) svg += `<text x="${r1(x + barW / 2)}" y="${r1(up ? yv - 7 * k : yv + fs * 1.1)}" text-anchor="middle" fill="${th.text}" font-size="${r1(fs * 0.95)}" font-weight="600">${valLabel(v)}</text>`;
        });
      }
    });
  } else {
    const areaBase = toY(baseV);
    ds.forEach((d, di) => {
      const col = colors[di % colors.length];
      const pts = d.values.map((v, i) => (v == null ? null : [x0 + (i + 0.5) * bandW, toY(v), v]));
      // split into continuous segments (null = gap)
      const segs = []; let cur = [];
      pts.forEach((p) => { if (p) cur.push(p); else { if (cur.length) segs.push(cur); cur = []; } });
      if (cur.length) segs.push(cur);
      segs.forEach((seg) => {
        if (o.area && seg.length > 1) svg += `<path d="M${r1(seg[0][0])},${r1(areaBase)} ${seg.map((p) => `L${r1(p[0])},${r1(p[1])}`).join(' ')} L${r1(seg[seg.length - 1][0])},${r1(areaBase)} Z" fill="${col}" opacity="0.14"/>`;
        if (seg.length > 1) svg += `<polyline points="${seg.map((p) => `${r1(p[0])},${r1(p[1])}`).join(' ')}" fill="none" stroke="${col}" stroke-width="${r1(3 * k)}" stroke-linejoin="round" stroke-linecap="round"${d.style === 'dashed' ? ` stroke-dasharray="${r1(9 * k)},${r1(6 * k)}"` : ''}/>`;
      });
      pts.forEach((p) => {
        if (!p) return;
        svg += `<circle cx="${r1(p[0])}" cy="${r1(p[1])}" r="${r1(5 * k)}" fill="${col}" stroke="${th.bg}" stroke-width="${r1(2 * k)}"/>`;
        if (showValues) svg += `<text x="${r1(p[0])}" y="${r1(p[1] - 11 * k)}" text-anchor="middle" fill="${th.text}" font-size="${r1(fs * 0.95)}" font-weight="600" stroke="${th.bg}" stroke-width="3" paint-order="stroke">${valLabel(p[2])}</text>`;
      });
    });
  }
  if (showLegend) {
    if (legendPos === 'right') svg += drawLegend(legendItems, { x: x1 + 18 * k, y: y0 + fs, maxW: rightLegendW - 18 * k, fs, k, th, line: isLine, vertical: true });
    else svg += drawLegend(legendItems, { x: x0, y: legendPos === 'top' ? 14 * k + fs * 0.6 : H - fs * 0.9, maxW: x1 - x0, fs, k, th, line: isLine });
  }
  svg += drawAnnotations(o.annotations, th, W, H);
  return svg + '</svg>';
}

function pieChart(chart, th, box) {
  const o = chart.options || {};
  const k = Math.max(0.7, box.k), W = box.w, H = box.h;
  const fs = Math.max(11.5, 14 * k);
  const colors = seriesColors(th);
  const labels = chart.data.labels, d0 = chart.data.datasets[0];
  const values = d0.values.map((v) => (v == null || v < 0 ? 0 : v));
  const total = values.reduce((a, b) => a + b, 0) || 1;
  const showLegend = o.showLegend !== false;
  const legendW = showLegend ? Math.min(W * 0.46, Math.max(...labels.map((l) => tw(l, fs))) + 120 * k) : 0;
  const stackLegend = W < H * 0.9; // portrait: legend below
  const areaW = stackLegend ? W : W - legendW, areaH = stackLegend && showLegend ? H * 0.62 : H;
  const R = Math.max(20, Math.min(areaW / 2 - 14 * k, areaH / 2 - 8 * k));
  const cx = areaW / 2, cy = areaH / 2;
  const innerR = o.donut ? R * 0.58 : 0;
  let svg = svgOpen(W, H, chartLabel(chart));
  let a0 = -Math.PI / 2;
  const nonZero = values.filter((v) => v > 0).length;
  values.forEach((v, i) => {
    if (v <= 0) return;
    const col = colors[i % colors.length];
    const ang = (v / total) * Math.PI * 2, a1 = a0 + ang, mid = a0 + ang / 2;
    if (nonZero === 1) {
      svg += innerR ? `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1((R + innerR) / 2)}" fill="none" stroke="${col}" stroke-width="${r1(R - innerR)}"/>` : `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(R)}" fill="${col}"/>`;
    } else {
      const big = ang > Math.PI ? 1 : 0;
      const x1 = cx + R * Math.cos(a0), y1 = cy + R * Math.sin(a0), x2 = cx + R * Math.cos(a1), y2 = cy + R * Math.sin(a1);
      let p;
      if (innerR) {
        const ix1 = cx + innerR * Math.cos(a1), iy1 = cy + innerR * Math.sin(a1), ix2 = cx + innerR * Math.cos(a0), iy2 = cy + innerR * Math.sin(a0);
        p = `M${r1(x1)},${r1(y1)} A${r1(R)},${r1(R)} 0 ${big},1 ${r1(x2)},${r1(y2)} L${r1(ix1)},${r1(iy1)} A${r1(innerR)},${r1(innerR)} 0 ${big},0 ${r1(ix2)},${r1(iy2)} Z`;
      } else p = `M${r1(cx)},${r1(cy)} L${r1(x1)},${r1(y1)} A${r1(R)},${r1(R)} 0 ${big},1 ${r1(x2)},${r1(y2)} Z`;
      svg += `<path d="${p}" fill="${col}" stroke="${th.bg}" stroke-width="${r1(2.5 * k)}" stroke-linejoin="round"/>`;
    }
    const pct = v / total * 100;
    if (pct >= 6) {
      const rr = innerR ? (R + innerR) / 2 : R * 0.64;
      svg += `<text x="${r1(cx + rr * Math.cos(mid))}" y="${r1(cy + rr * Math.sin(mid) + fs * 0.35)}" text-anchor="middle" fill="${onColor(col)}" font-size="${r1(fs)}" font-weight="700">${Math.round(pct)}%</text>`;
    }
    a0 = a1;
  });
  if (o.donut) {
    svg += `<text x="${r1(cx)}" y="${r1(cy + (d0.label ? 0 : fs * 0.4))}" text-anchor="middle" fill="${th.heading}" font-size="${r1(fs * 2)}" font-weight="700">${esc(fmtVal(total) + (o.ySuffix ? String(o.ySuffix) : ''))}</text>`;
    if (d0.label) svg += `<text x="${r1(cx)}" y="${r1(cy + fs * 1.5)}" text-anchor="middle" fill="${th.muted}" font-size="${r1(fs * 0.95)}">${esc(fitText(d0.label, innerR * 1.7, fs))}</text>`;
  }
  if (showLegend) {
    const n = labels.length;
    const lx = stackLegend ? 16 * k : areaW + 12 * k;
    const ly0 = stackLegend ? areaH + 8 * k : Math.max(fs, (H - Math.min(n, 12) * fs * 1.9) / 2 + fs * 0.5);
    const availH = stackLegend ? H - areaH - 8 * k : H - 8;
    const rowH = Math.min(fs * 1.9, Math.max(fs * 1.25, availH / Math.max(1, n)));
    const lw = (stackLegend ? W : legendW) - 28 * k;
    labels.slice(0, 14).forEach((l, i) => {
      const y = ly0 + i * rowH + rowH * 0.5;
      if (y > H - 2) return;
      const col = colors[i % colors.length], v = values[i] || 0;
      const pct = v / total * 100;
      const right = `${fmtVal(v)}${o.ySuffix ? String(o.ySuffix) : ''}`;
      svg += `<rect x="${r1(lx)}" y="${r1(y - 6 * k)}" width="${r1(12 * k)}" height="${r1(12 * k)}" fill="${col}"/>`;
      svg += `<text x="${r1(lx + 20 * k)}" y="${r1(y + fs * 0.35)}" fill="${th.text}" font-size="${r1(fs)}">${esc(fitText(l, lw - 20 * k - tw(right, fs) - 14 * k, fs))}</text>`;
      svg += `<text x="${r1(lx + lw)}" y="${r1(y + fs * 0.35)}" text-anchor="end" fill="${th.muted}" font-size="${r1(fs)}">${esc(right)}</text>`;
    });
  }
  svg += drawAnnotations(o.annotations, th, W, H);
  return svg + '</svg>';
}

function generateChart(chart, th, box) {
  const key = JSON.stringify([chart, th.accent, th.text, th.bg, th.dark, Math.round(box.w), Math.round(box.h), box.k]);
  if (chartCache.has(key)) return chartCache.get(key);
  let svg;
  try {
    svg = chart.type === 'pie' ? pieChart(chart, th, box) : cartesianChart(chart, th, box, chart.type === 'line');
  } catch (e) {
    console.warn('chart render failed', e);
    svg = `${svgOpen(box.w, box.h, 'chart')}<text x="${box.w / 2}" y="${box.h / 2}" text-anchor="middle" fill="${th.muted}" font-size="16">無法繪製這張圖表，請檢查資料。</text></svg>`;
  }
  if (chartCache.size > 60) chartCache.clear();
  chartCache.set(key, svg);
  return svg;
}

function cellHtml(cell) {
  const s = String(cell == null ? '' : cell).trim();
  if (/^(✔|✓|✔️|☑)$/.test(s)) return `<span class="tbl-yes">${s}</span>`;
  if (/^(✘|✗|×|✖|✕|❌)$/.test(s)) return `<span class="tbl-no">${s}</span>`;
  return renderInline(s);
}
function generateTable(tbl, th, box, k) {
  const headers = tbl.headers, rows = tbl.rows;
  const hasBody = !!(tbl.body && String(tbl.body).trim());
  const side = hasBody && (tbl.bodyPosition || 'side') !== 'above';
  const availH = box.h - (hasBody && !side ? 80 * k : 0);
  const n = rows.length + 1;
  const rowH = Math.max(26 * k, Math.min(54 * k, availH / n));
  const colScale = Math.max(0.72, Math.min(1, 5 / Math.max(headers.length, 1) + 0.1));
  const fsz = Math.max(11, Math.min(20 * k, rowH * 0.42)) * colScale * (side ? 0.92 : 1);
  const pad = Math.max(3, (rowH - fsz * 1.35) / 2);
  const numLike = (c) => /^[\s+\-−~≈<>$¥€]*\d[\d,.]*\s*(%|x|×|倍|ms|s|元|萬|億|k|m|b)?$/i.test(String(c == null ? '' : c).replace(/\*+/g, '').trim());
  const colNum = headers.map((_, ci) => ci > 0 && rows.length > 0 && rows.every((r) => r[ci] == null || String(r[ci]).trim() === '' || numLike(r[ci])) && rows.some((r) => r[ci] != null && String(r[ci]).trim() !== ''));
  let h = `<div class="tbl-layout${side ? ' tbl-side' : ''}">`;
  if (hasBody) h += `<div class="tbl-body md">${renderMd(tbl.body)}</div>`;
  h += `<div class="tbl-wrap"><table class="mup-table" style="--tfs:${r1(fsz)}px;--tpad:${r1(pad)}px"><thead><tr>`;
  headers.forEach((c, ci) => { h += `<th${colNum[ci] ? ' class="tbl-num"' : ''}>${renderInline(c)}</th>`; });
  h += '</tr></thead><tbody>';
  rows.forEach((row) => {
    h += '<tr>';
    row.forEach((c, ci) => { h += `<${ci === 0 ? 'th scope="row"' : 'td'}${ci === 0 ? ' class="tbl-rowhead"' : colNum[ci] ? ' class="tbl-num"' : ''}>${cellHtml(c)}</${ci === 0 ? 'th' : 'td'}>`; });
    h += '</tr>';
  });
  return h + '</tbody></table></div></div>';
}

// =====================================================================
// 4. Slide rendering (shared by canvas, thumbnails, reading mode, preview and exports)
// =====================================================================
const SLIDE_FONT = '"Segoe UI Variable Text","Segoe UI",-apple-system,"PingFang TC","Microsoft JhengHei UI","Microsoft JhengHei","Noto Sans TC",sans-serif';
const SLIDE_NUM_FONT = '"Bahnschrift","DIN Alternate","Segoe UI Variable Display","Segoe UI",-apple-system,sans-serif';
const SLIDE_MONO = '"Cascadia Mono",Consolas,"SFMono-Regular","Microsoft JhengHei",monospace';
// Traditional Chinese typesetting: strict line breaking keeps closing punctuation off the start of a line, text-autospace
// separates Latin and Chinese, text-spacing-trim squeezes full-width punctuation pairs (each is ignored where unsupported).
const SLIDE_CSS = `
.slide-frame{position:relative;overflow:hidden;display:flex;flex-direction:column;background:var(--slide-bg);color:var(--slide-text);font-family:${SLIDE_FONT};line-height:1.6;text-align:left;-webkit-font-smoothing:antialiased;overflow-wrap:break-word;line-break:strict;text-autospace:normal;text-spacing-trim:trim-start;text-wrap:pretty;text-size-adjust:100%}
.slide-frame *{box-sizing:border-box}
.slide-frame .slide-inner{flex:1;min-height:0;display:flex;flex-direction:column;padding:3em 4.2em 3.4em;position:relative;z-index:1}
.slide-frame.portrait .slide-inner{padding:2.6em 2.2em 3em}
.slide-frame .slide-footer{position:absolute;left:4.2em;right:4.2em;bottom:1.1em;display:flex;justify-content:space-between;gap:1em;font-size:.72em;color:var(--slide-muted);z-index:2;white-space:nowrap}
.slide-frame.portrait .slide-footer{left:2.2em;right:2.2em}
.slide-frame .slide-footer span:first-child{overflow:hidden;text-overflow:ellipsis}
.slide-frame .slide-footer span:last-child{font-family:${SLIDE_NUM_FONT};font-variant-numeric:tabular-nums}
.slide-frame.layout-title .slide-footer,.slide-frame.layout-section .slide-footer,.slide-frame.layout-image-text .slide-footer,.slide-frame.layout-blank .slide-footer{display:none}
.slide-frame .slide-title{margin:0 0 .6em;padding-bottom:.45em;border-bottom:1px solid var(--slide-border);font-size:2.1em;line-height:1.3;font-weight:700;letter-spacing:0;color:var(--slide-heading);flex-shrink:0}
.slide-frame.portrait .slide-title{font-size:1.9em}
.slide-frame .md{font-size:1.4em;line-height:1.7;min-width:0}
.slide-frame .md[data-fit]{flex:1;min-height:0;overflow:hidden}
.slide-frame .md>*:first-child{margin-top:0}
.slide-frame .md>*:last-child{margin-bottom:0}
.slide-frame .md p{margin:0 0 .7em}
.slide-frame .md h1,.slide-frame .md h2{margin:.9em 0 .4em;font-size:1.2em;line-height:1.35;color:var(--slide-heading);font-weight:700}
.slide-frame .md h3,.slide-frame .md h4{margin:.9em 0 .35em;font-size:1em;line-height:1.4;color:var(--slide-accent);font-weight:700}
.slide-frame .md strong{color:var(--slide-heading);font-weight:700}
.slide-frame .md em{font-style:normal;text-decoration:underline;text-decoration-color:var(--slide-accent);text-underline-offset:.2em;text-decoration-thickness:.08em}
.slide-frame .md a{color:var(--slide-accent);text-decoration:underline;text-underline-offset:.15em}
.slide-frame .md ul,.slide-frame .md ol{list-style:none;margin:0 0 .7em;padding:0}
.slide-frame .md li{position:relative;padding-left:1.25em;margin:0 0 .35em}
.slide-frame .md ul>li::before{content:'';position:absolute;left:.1em;top:.78em;width:.3em;height:.3em;background:var(--slide-accent)}
.slide-frame .md li ul>li::before{background:transparent;border:.07em solid var(--slide-accent)}
.slide-frame .md ol{counter-reset:mdn}
.slide-frame .md ol>li{counter-increment:mdn;padding-left:1.8em}
.slide-frame .md ol>li::before{content:counter(mdn) '.';position:absolute;left:0;top:0;width:1.4em;text-align:right;color:var(--slide-accent);font-family:${SLIDE_NUM_FONT};font-variant-numeric:tabular-nums;font-weight:700}
.slide-frame .md li>ul,.slide-frame .md li>ol{margin:.3em 0 0;font-size:.9em}
.slide-frame .md code{font-family:${SLIDE_MONO};font-size:.84em;background:var(--slide-code-bg);padding:.1em .35em;border-radius:.2em}
.slide-frame .md pre{margin:0 0 .7em;padding:.8em 1em;background:var(--slide-code-bg);border-radius:.25em;overflow:hidden;font-size:.8em;line-height:1.55}
.slide-frame .md pre code{background:none;padding:0;font-size:1em}
.slide-frame .md blockquote{margin:0 0 .7em;padding:0 0 0 1em;border-left:.1em solid var(--slide-border);color:var(--slide-muted)}
.slide-frame .md blockquote p{margin:0}
.slide-frame .md hr{border:0;border-top:1px solid var(--slide-border);margin:.9em 0}
.slide-frame .md img{max-width:100%;border-radius:.15em}
.slide-frame .md table{width:100%;border-collapse:collapse;font-size:.85em;margin:0 0 .7em}
.slide-frame .md th,.slide-frame .md td{padding:.4em .7em;border-bottom:1px solid var(--slide-border);text-align:left}
.slide-frame .md th{color:var(--slide-heading);font-weight:700;border-bottom:.1em solid var(--slide-heading)}
.slide-frame .rule{width:2.6em;height:0;border-top:.14em solid var(--slide-accent);margin:0 0 1.2em}
.slide-frame.layout-title .slide-inner{justify-content:flex-end;padding:0 4.2em 4.4em}
.slide-frame.layout-section .slide-inner{justify-content:center;padding:3em 4.2em 3.4em}
.slide-frame.portrait.layout-title .slide-inner,.slide-frame.portrait.layout-section .slide-inner{padding-left:2.2em;padding-right:2.2em}
.slide-frame.layout-title h1{margin:0 0 .35em;font-size:3.3em;line-height:1.2;font-weight:700;letter-spacing:0;color:var(--slide-heading);max-width:14em}
.slide-frame.portrait.layout-title h1{font-size:2.8em}
.slide-frame .subtitle{font-size:1.3em;line-height:1.6;font-weight:400;color:var(--slide-muted);max-width:30em}
.slide-frame .subtitle strong{color:var(--slide-text)}
.slide-frame .eyebrow{font-family:${SLIDE_NUM_FONT};font-variant-numeric:tabular-nums;font-size:1.5em;font-weight:700;color:var(--slide-accent);margin-bottom:.7em}
.slide-frame.layout-section h1{margin:0 0 .35em;font-size:2.9em;line-height:1.2;font-weight:700;letter-spacing:0;color:var(--slide-heading);max-width:16em}
.slide-frame.portrait.layout-section h1{font-size:2.5em}
.slide-frame .cols{display:flex;gap:0;flex:1;min-height:0}
.slide-frame .col{flex:1;min-width:0;min-height:0;overflow:hidden;padding:0 1.6em 0 0}
.slide-frame .col+.col{padding:0 0 0 1.6em;border-left:1px solid var(--slide-border)}
.slide-frame .col.md{font-size:1.2em}
.slide-frame.portrait .cols{flex-direction:column}
.slide-frame.portrait .col{padding:0 0 .8em}
.slide-frame.portrait .col+.col{padding:.8em 0 0;border-left:0;border-top:1px solid var(--slide-border)}
.slide-frame .image-stage{flex:1;min-height:0;margin:0;display:flex;align-items:center;justify-content:center}
.slide-frame .image-stage img{max-width:100%;max-height:100%;border-radius:.15em;object-fit:contain}
.slide-frame .caption{margin-top:.7em;text-align:left;color:var(--slide-muted);font-size:.9em;flex-shrink:0}
.slide-frame .img-ph{flex:1;align-self:stretch;min-height:0;width:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.5em;color:var(--slide-muted);font-size:.9em;background:var(--slide-bg2)}
.slide-frame.layout-image-text .slide-inner{padding:0;flex-direction:row}
.slide-frame .it{flex:1;min-height:0;min-width:0;display:flex;width:100%}
.slide-frame .it.it-v{flex-direction:column}
.slide-frame .it-media{position:relative;flex:0 0 46%;min-width:0;min-height:0;background:var(--slide-bg2);overflow:hidden;display:flex}
.slide-frame .it.it-v .it-media{flex:0 0 42%}
.slide-frame.portrait .it.it-h{flex-direction:column}
.slide-frame.portrait .it.it-h .it-media{flex:0 0 36%}
.slide-frame.portrait .it-text{padding:1.5em 2.2em 2.2em}
.slide-frame .it-media img{position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover}
.slide-frame .it-media.fit-contain img{object-fit:contain;padding:1.2em}
.slide-frame .it-text{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;justify-content:center;padding:2.2em 3.4em 2.4em}
.slide-frame .it-text .md{font-size:1.3em;flex:0 1 auto}
.slide-frame .it-text .md[data-fit]{flex:0 1 auto;max-height:100%}
.slide-frame .it-text .slide-title{font-size:1.95em}
.slide-frame .embed-container{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden}
.slide-frame .embed-container>svg{max-width:100%;max-height:100%}
.slide-frame .embed-container>img{max-width:100%;max-height:100%;object-fit:contain}
.slide-frame .embed-container>iframe{width:100%;height:100%;border:0}
.slide-frame.layout-blank .slide-inner{padding:0}
.slide-frame .blank-html{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column}
.slide-frame .tbl-layout{width:100%;display:flex;flex-direction:column;gap:1em;align-self:center}
.slide-frame .tbl-layout.tbl-side{flex-direction:row;align-items:center;gap:2em}
.slide-frame.portrait .tbl-layout.tbl-side{flex-direction:column}
.slide-frame .tbl-body{flex:1;min-width:0;font-size:1.15em}
.slide-frame .tbl-wrap{flex:1.5;min-width:0}
.slide-frame .tbl-layout:not(.tbl-side) .tbl-wrap{flex:none;width:100%}
.slide-frame table.mup-table{width:100%;border-collapse:collapse;font-size:var(--tfs,16px);line-height:1.4;background:transparent}
.slide-frame .mup-table th,.slide-frame .mup-table td{padding:var(--tpad,8px) .9em;text-align:left;border-bottom:1px solid var(--slide-border);font-weight:400;color:var(--slide-text);font-variant-numeric:tabular-nums}
.slide-frame .mup-table thead th{color:var(--slide-heading);font-weight:700;border-bottom:.12em solid var(--slide-heading);font-size:.92em}
.slide-frame .mup-table .tbl-num{text-align:right;font-family:${SLIDE_NUM_FONT}}
.slide-frame .mup-table thead th.tbl-num{font-family:${SLIDE_FONT}}
.slide-frame .mup-table .tbl-rowhead{font-weight:700;color:var(--slide-heading)}
.slide-frame .mup-table tbody tr:last-child>*{border-bottom-color:var(--slide-heading)}
.slide-frame .mup-table strong{color:var(--slide-accent);font-weight:700}
.slide-frame .tbl-yes{color:#2f7d5c;font-weight:700}.slide-frame .tbl-no{color:#b0392e;font-weight:700}
.slide-frame.is-dark .tbl-yes{color:#6cc79f}.slide-frame.is-dark .tbl-no{color:#ee8579}
`;
(function injectSlideCss() {
  const st = document.createElement('style');
  st.id = 'slideCss';
  st.textContent = SLIDE_CSS;
  document.head.appendChild(st);
})();

function themeVarsCss(th) {
  return `--slide-bg:${th.bg};--slide-bg2:${th.bg2};--slide-text:${th.text};--slide-heading:${th.heading};--slide-accent:${th.accent};--slide-accent2:${th.accent2};--slide-muted:${th.muted};--slide-border:${th.border};--slide-code-bg:${th.codeBg};`;
}
const kindOf = (s) => (s._chart ? 'chart' : s._table ? 'table' : 'text');
function kindLabel(s) { return s._chart ? `chart:${s._chart.type}` : s._table ? 'table' : s.layout; }
function slideTitle(s) {
  const c = s.content || {};
  const t = plain(c.title) || plain(c.subtitle) || plain(c.body) || plain(c.left) || plain(c.caption);
  return t ? clip(t, 70) : '(' + (s._chart ? s._chart.type + ' chart' : s._table ? 'table' : s.layout) + ')';
}
function designSize(ratio) { return DESIGN_SIZES[ratio || aspectRatio] || DESIGN_SIZES['16:9']; }
function baseOf() { return BASE_PX[aspectRatio] || 16; }
const IMG_OK = /^(https?:|data:image\/|blob:)|\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)([?#].*)?$|^(\/|\.\.?\/)/i;
function imgSrc(u) {
  u = String(u || '').trim();
  if (!u || !IMG_OK.test(u)) return '';
  try { return mup.resolveAssetUrl ? mup.resolveAssetUrl(u) : u; } catch (e) { return u; }
}
// Size (design px) of the area an embed/chart/table gets inside a slide.
function embedBox(c) {
  const [W, H] = designSize(), b = baseOf();
  const portrait = aspectRatio === "9:16";
  let h = H - (portrait ? 2.6 : 3.0) * b - (portrait ? 3.0 : 3.4) * b;
  if (c.title) h -= (portrait ? 4.4 : 4.6) * b;
  if (c.caption) h -= 2.2 * b;
  return { w: W - (portrait ? 4.4 : 8.4) * b, h: Math.max(80, h), k: b / 16 };
}
function sectionNumber(i) { let n = 0; for (let j = 0; j <= i; j++) if (slides[j] && slides[j].layout === 'section') n++; return n; }
const IMG_ICON = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/></svg>';

function slideInnerHTML(slide, i, total) {
  const c = slide.content || {};
  const title = c.title ? `<h2 class="slide-title">${renderInline(c.title)}</h2>` : '';
  const th = themes[theme] || themes.light;
  switch (slide.layout) {
    case 'title':
      return `<div class="slide-inner"><h1>${renderInline(c.title || '')}</h1><div class="rule"></div>${c.subtitle ? `<div class="subtitle">${renderInline(c.subtitle)}</div>` : ''}</div>`;
    case 'section': {
      const n = sectionNumber(i);
      return `<div class="slide-inner"><div class="eyebrow">${String(n).padStart(2, '0')}</div><h1>${renderInline(c.title || '')}</h1>${c.subtitle ? `<div class="subtitle">${renderInline(c.subtitle)}</div>` : ''}</div>`;
    }
    case 'content':
      return `<div class="slide-inner">${title}<div class="md" data-fit="grow">${renderMd(c.body)}</div></div>`;
    case 'two-column':
      return `<div class="slide-inner">${title}<div class="cols"><div class="col md" data-fit="grow">${renderMd(c.left)}</div><div class="col md" data-fit="grow">${renderMd(c.right)}</div></div></div>`;
    case 'image': {
      const src = imgSrc(c.imageUrl);
      return `<div class="slide-inner">${title}${src ? `<figure class="image-stage"><img src="${esc(src)}" alt="${esc(plain(c.caption || c.title))}"></figure>` : `<div class="img-ph">${IMG_ICON}<span>尚未加入圖片</span></div>`}${c.caption ? `<div class="caption">${renderInline(c.caption)}</div>` : ''}</div>`;
    }
    case 'image-text': {
      const pos = ['left', 'right', 'top', 'bottom'].includes(c.imagePosition) ? c.imagePosition : 'left';
      const vert = pos === 'top' || pos === 'bottom';
      const src = imgSrc(c.imageUrl);
      const media = `<div class="it-media${c.imageFit === 'contain' ? ' fit-contain' : ''}">${src ? `<img src="${esc(src)}" alt="${esc(plain(c.title))}">` : `<div class="img-ph" style="border:0;border-radius:0">${IMG_ICON}<span>尚未加入圖片</span></div>`}</div>`;
      const text = `<div class="it-text">${title}<div class="md" data-fit>${renderMd(c.body)}</div></div>`;
      return `<div class="slide-inner"><div class="it ${vert ? 'it-v' : 'it-h'}">${pos === 'left' || pos === 'top' ? media + text : text + media}</div></div>`;
    }
    case 'embed': {
      let inner;
      if (slide._chart) inner = generateChart(slide._chart, th, embedBox(c));
      else if (slide._table) inner = generateTable(slide._table, th, embedBox(c), baseOf() / 16);
      else inner = sanitize(c.html || '');
      return `<div class="slide-inner">${title}<div class="embed-container">${inner}</div>${c.caption ? `<div class="caption">${renderInline(c.caption)}</div>` : ''}</div>`;
    }
    case 'blank':
      return `<div class="slide-inner"><div class="blank-html">${sanitize(c.html || '')}</div></div>`;
    default:
      return `<div class="slide-inner"><h2 class="slide-title">不明的版面</h2></div>`;
  }
}
function frameHTML(slide, i, total, extraClass, extraStyle) {
  const th = themes[theme] || themes.light;
  const [W, H] = designSize();
  const cls = ['slide-frame', 'layout-' + slide.layout, slide._chart ? 'kind-chart' : '', slide._table ? 'kind-table' : '', aspectRatio === '9:16' ? 'portrait' : '', th.dark ? 'is-dark' : '', extraClass || ''].filter(Boolean).join(' ');
  return `<div class="${cls}" style="width:${W}px;height:${H}px;font-size:${baseOf()}px;${themeVarsCss(th)}${extraStyle || ''}">${slideInnerHTML(slide, i, total)}<div class="slide-footer"><span>${esc(presentationTitle)}</span><span>${i + 1} / ${total}</span></div></div>`;
}
// Shrink overflowing text blocks until they fit. Must stay self-contained: it is also embedded in exported HTML.
function fitContent(root) {
  let shrunk = 0, clipped = 0;
  root.querySelectorAll('[data-fit]').forEach((el) => {
    el.style.fontSize = '';
    if (!el.clientHeight) return;
    const base = parseFloat(getComputedStyle(el).fontSize) || 16;
    const over = () => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
    let s = 1;
    while (over() && s > 0.56) { s = Math.round((s - 0.04) * 100) / 100; el.style.fontSize = (base * s) + 'px'; }
    if (s < 1) shrunk++;
    else if (el.getAttribute('data-fit') === 'grow') {
      // sparse slide: enlarge the text (up to 1.3x) so it does not look lost on the slide
      const box = el.getBoundingClientRect().height;
      const used = () => { const rg = document.createRange(); rg.selectNodeContents(el); return rg.getBoundingClientRect().height; };
      while (s < 1.3 && used() < box * 0.55) {
        const prev = s;
        s = Math.round((s + 0.06) * 100) / 100;
        el.style.fontSize = (base * s) + 'px';
        if (over() || used() > box * 0.88) { s = prev; el.style.fontSize = s === 1 ? '' : (base * s) + 'px'; break; }
      }
    }
    if (over()) clipped++;
  });
  return { shrunk, clipped };
}
// Lay a slide out off-screen and report whether its text had to shrink or is still clipped.
function measureSlide(i) {
  const s = slides[i];
  if (!s) return { shrunk: 0, clipped: 0 };
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-30000px;top:0;visibility:hidden;pointer-events:none';
  host.innerHTML = frameHTML(s, i, slides.length);
  document.body.appendChild(host);
  let res;
  try { res = fitContent(host); } catch (e) { res = { shrunk: 0, clipped: 0 }; }
  host.remove();
  return res;
}

// =====================================================================
// 5. Editor UI
// =====================================================================
const $ = (id) => document.getElementById(id);
/* ICONS:BEGIN (Lucide, from docs/icons/icons.json) */
const IC = {
  "plus": "<path d=\"M5 12h14\"/><path d=\"M12 5v14\"/>",
  "chevron-down": "<path d=\"m6 9 6 6 6-6\"/>",
  "chevron-left": "<path d=\"m15 18-6-6 6-6\"/>",
  "chevron-right": "<path d=\"m9 18 6-6-6-6\"/>",
  "chevron-up": "<path d=\"m18 15-6-6-6 6\"/>",
  "palette": "<path d=\"M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z\"/><circle cx=\"13.5\" cy=\"6.5\" r=\".5\" fill=\"currentColor\"/><circle cx=\"17.5\" cy=\"10.5\" r=\".5\" fill=\"currentColor\"/><circle cx=\"6.5\" cy=\"12.5\" r=\".5\" fill=\"currentColor\"/><circle cx=\"8.5\" cy=\"7.5\" r=\".5\" fill=\"currentColor\"/>",
  "fullscreen": "<path d=\"M3 7V5a2 2 0 0 1 2-2h2\"/><path d=\"M17 3h2a2 2 0 0 1 2 2v2\"/><path d=\"M21 17v2a2 2 0 0 1-2 2h-2\"/><path d=\"M7 21H5a2 2 0 0 1-2-2v-2\"/><rect width=\"10\" height=\"8\" x=\"7\" y=\"8\" rx=\"1\"/>",
  "eye": "<path d=\"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>",
  "play": "<path d=\"M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z\"/>",
  "save": "<path d=\"M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z\"/><path d=\"M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7\"/><path d=\"M7 3v4a1 1 0 0 0 1 1h7\"/>",
  "library": "<path d=\"m16 6 4 14\"/><path d=\"M12 6v14\"/><path d=\"M8 8v12\"/><path d=\"M4 4v16\"/>",
  "ellipsis": "<circle cx=\"12\" cy=\"12\" r=\"1\"/><circle cx=\"19\" cy=\"12\" r=\"1\"/><circle cx=\"5\" cy=\"12\" r=\"1\"/>",
  "square-pen": "<path d=\"M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7\"/><path d=\"M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z\"/>",
  "file-down": "<path d=\"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z\"/><path d=\"M14 2v5a1 1 0 0 0 1 1h5\"/><path d=\"M12 18v-6\"/><path d=\"m9 15 3 3 3-3\"/>",
  "download": "<path d=\"M12 15V3\"/><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/><path d=\"m7 10 5 5 5-5\"/>",
  "rotate-ccw": "<path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\"/><path d=\"M3 3v5h5\"/>",
  "x": "<path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/>",
  "copy": "<rect width=\"14\" height=\"14\" x=\"8\" y=\"8\" rx=\"2\" ry=\"2\"/><path d=\"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2\"/>",
  "trash-2": "<path d=\"M10 11v6\"/><path d=\"M14 11v6\"/><path d=\"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6\"/><path d=\"M3 6h18\"/><path d=\"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2\"/>",
  "undo-2": "<path d=\"M9 14 4 9l5-5\"/><path d=\"M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11\"/>",
  "folder-open": "<path d=\"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2\"/>",
  "presentation": "<path d=\"M2 3h20\"/><path d=\"M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3\"/><path d=\"m7 21 5-5 5 5\"/>",
  "layers": "<path d=\"M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z\"/><path d=\"M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12\"/><path d=\"M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17\"/>",
  "clock": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 6v6l4 2\"/>",
  "heading": "<path d=\"M6 12h12\"/><path d=\"M6 20V4\"/><path d=\"M18 20V4\"/>",
  "rows-2": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M3 12h18\"/>",
  "list": "<path d=\"M3 5h.01\"/><path d=\"M3 12h.01\"/><path d=\"M3 19h.01\"/><path d=\"M8 5h13\"/><path d=\"M8 12h13\"/><path d=\"M8 19h13\"/>",
  "columns-2": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M12 3v18\"/>",
  "image": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" ry=\"2\"/><circle cx=\"9\" cy=\"9\" r=\"2\"/><path d=\"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21\"/>",
  "panels-top-left": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M3 9h18\"/><path d=\"M9 21V9\"/>",
  "shapes": "<path d=\"M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z\"/><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/><circle cx=\"17.5\" cy=\"17.5\" r=\"3.5\"/>",
  "square": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/>",
  "chart-column": "<path d=\"M3 3v16a2 2 0 0 0 2 2h16\"/><path d=\"M18 17V9\"/><path d=\"M13 17V5\"/><path d=\"M8 17v-3\"/>",
  "table": "<path d=\"M12 3v18\"/><rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M3 9h18\"/><path d=\"M3 15h18\"/>",
  "check": "<path d=\"M20 6 9 17l-5-5\"/>",
  "circle-alert": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><line x1=\"12\" x2=\"12\" y1=\"8\" y2=\"12\"/><line x1=\"12\" x2=\"12.01\" y1=\"16\" y2=\"16\"/>",
  "file-text": "<path d=\"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z\"/><path d=\"M14 2v5a1 1 0 0 0 1 1h5\"/><path d=\"M10 9H8\"/><path d=\"M16 13H8\"/><path d=\"M16 17H8\"/>"
};
const ic = (n, extra) => '<svg class="ic' + (extra ? ' ' + extra : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + IC[n] + '</svg>';
function hydrateIcons(root) { (root || document).querySelectorAll('svg[data-i]').forEach((s) => { const n = s.getAttribute('data-i'); if (IC[n]) { s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.classList.add('ic'); s.innerHTML = IC[n]; s.removeAttribute('data-i'); } }); }
/* ICONS:END */
hydrateIcons();
const KIND_ICON = { title: 'heading', section: 'rows-2', content: 'list', 'two-column': 'columns-2', image: 'image', 'image-text': 'panels-top-left', embed: 'shapes', blank: 'square' };
const kindIcon = (s) => (s._chart ? 'chart-column' : s._table ? 'table' : KIND_ICON[s.layout] || 'square');
let newLayout = 'content';   // layout of the next slide the person adds
// Starter text for a slide the person adds (shown on the slide, so it is Traditional Chinese).
const LAYOUT_DEFAULTS = {
  title: { title: '簡報標題', subtitle: '副標題或作者' },
  section: { title: '章節標題', subtitle: '' },
  content: { title: '投影片標題', body: '- 第一點\n- 第二點\n- 第三點' },
  'two-column': { title: '投影片標題', left: '### 左欄\n- 第一點\n- 第二點', right: '### 右欄\n- 第一點\n- 第二點' },
  image: { title: '投影片標題', imageUrl: '', caption: '' },
  'image-text': { title: '投影片標題', imageUrl: '', body: '- 第一點\n- 第二點', imagePosition: 'left' },
  embed: { title: '投影片標題', html: '', caption: '' },
  blank: { html: '' },
};
const kindZh = (s) => (s._chart ? CHART_ZH[s._chart.type] || '圖表' : s._table ? '表格' : LAYOUT_ZH[s.layout] || s.layout);

let saveTimer = null, stateTimer = null, toastTimer = null, undoSnapshot = null;

function slideRef(i) { return `slide index ${i} (${i + 1} of ${slides.length})`; }
function notify(action, summary, data) { try { mup.notifyInteraction(action, summary, data); } catch (e) { /* host not connected */ } }

// ---- the AI's mark: a highlighter stroke on what the model changed, a static outline on where it pointed ----
const MARK_MS = 2800;
let aiPoint = -1;         // slide the model last pointed at; cleared by the person's next action
function flashActive(i) { return flash && flash.index === i && Date.now() < flash.until; }
function flashOffset() { return flash ? '-' + Math.max(0, Date.now() - flash.start) + 'ms' : '0ms'; }
let flashTimer = null;
function clearFlashClasses() {
  document.querySelectorAll('.ai-flash').forEach((e) => { e.classList.remove('ai-flash'); e.style.removeProperty('--fo'); });
}
function clearAiPoint() {
  if (aiPoint < 0) return;
  aiPoint = -1;
  document.querySelectorAll('.ai-point').forEach((e) => e.classList.remove('ai-point'));
}
function startFlash(i) {
  clearFlashClasses();
  flash = { index: i, start: Date.now(), until: Date.now() + MARK_MS };
  aiPoint = i;
  document.querySelectorAll('.ai-point').forEach((e) => e.classList.remove('ai-point'));
  const t = $('slideList').children[i];
  if (t) { t.classList.add('ai-flash', 'ai-point'); }
  const w = $('canvasArea').querySelector('.slide-scale-wrapper');
  if (w) { w.classList.add('ai-flash', 'ai-point'); }
  clearTimeout(flashTimer);
  flashTimer = setTimeout(clearFlashClasses, MARK_MS + 50);
}

// ---- the passing note: what the AI just did (or what went wrong), in the slack of the top row for a few seconds. No toasts. ----
let statusTimer = null, statusHold = false;
const numify = (html) => html.replace(/\d+(?:[:.\/]\d+)*/g, '<span class="num">$&</span>');
function renderStatus() {
  syncToolbar();
  if (statusHold) return;
  const el = $('statusLine');
  if (el) el.innerHTML = '';
}
function setStatus(text, opts) {
  opts = opts || {};
  const el = $('statusLine');
  statusHold = true;
  el.innerHTML = '<span class="sl-note' + (opts.bad ? ' sl-bad' : '') + '" title="' + esc(text) + '">' + (opts.ai ? '<i class="sl-sq"></i>' : '') + (opts.bad ? ic('circle-alert') : '') + '<span class="sl-text">' + numify(esc(text)) + '</span></span>' + (opts.undo ? '<button class="sl-undo" id="statusUndo" title="復原" aria-label="復原">' + ic('undo-2') + '<span>復原</span></button>' : '');
  const u = el.querySelector('#statusUndo');
  if (u) u.addEventListener('click', () => { statusHold = false; clearTimeout(statusTimer); renderStatus(); opts.undo(); });
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { statusHold = false; renderStatus(); }, opts.undo ? 6000 : 4000);
}

// Keep the tool row's readouts in step with the deck (no state of its own).
function syncToolbar() {
  const n = slides.length;
  const ro = $('slideReadout');
  if (ro) ro.innerHTML = n ? '<span>' + (currentIndex + 1) + '</span><span class="of">/' + n + '</span>' : '<span class="of">0</span>';
  const pv = $('prevSlideBtn'), nx = $('nextSlideBtn');
  if (pv) pv.disabled = n === 0 || currentIndex <= 0;
  if (nx) nx.disabled = n === 0 || currentIndex >= n - 1;
  const rb = $('ratioBtn');
  if (rb) { rb.textContent = aspectRatio; rb.title = '畫面比例：' + aspectRatio; }
  const th = themes[theme] || themes.light;
  const tb = $('themeBtn');
  if (tb) tb.title = '主題：' + th.label;
  const li = $('layoutIcon');
  if (li) li.innerHTML = ic(KIND_ICON[newLayout] || 'list');
  const lb = $('layoutBtn');
  if (lb) lb.title = '新投影片的版面：' + (LAYOUT_ZH[newLayout] || newLayout);
}

// ---- thumbnails ----
function scaleThumbs() {
  const [dw] = designSize();
  document.querySelectorAll('.slide-thumb-preview').forEach((p) => {
    const inner = p.firstElementChild;
    if (inner && p.clientWidth) inner.style.transform = `scale(${p.clientWidth / dw})`;
  });
}
function thumbHTML(s, i) {
  return `<div class="slide-thumb-side"><span class="slide-thumb-num mark-hl">${i + 1}</span></div><div class="slide-thumb-preview"><div class="slide-thumb-inner">${frameHTML(s, i, slides.length)}</div><button class="slide-thumb-delete" title="刪除這一頁" aria-label="刪除第 ${i + 1} 頁">${ic('x')}</button></div>`;
}
function renderThumbnails() {
  const listEl = $('slideList');
  listEl.innerHTML = '';
  slides.forEach((s, i) => {
    const thumb = document.createElement('div');
    thumb.className = 'slide-thumb' + (i === currentIndex ? ' active' : '') + (flashActive(i) ? ' ai-flash' : '') + (aiPoint === i ? ' ai-point' : '');
    if (flashActive(i)) thumb.style.setProperty('--fo', flashOffset());
    thumb.setAttribute('role', 'option');
    thumb.setAttribute('tabindex', '0');
    thumb.setAttribute('draggable', 'true');
    thumb.setAttribute('aria-selected', i === currentIndex ? 'true' : 'false');
    thumb.setAttribute('aria-label', `第 ${i + 1} 頁：${slideTitle(s)}`);
    thumb.dataset.index = String(i);
    thumb.innerHTML = thumbHTML(s, i);
    listEl.appendChild(thumb);
  });
  requestAnimationFrame(() => { scaleThumbs(); listEl.querySelectorAll('.slide-thumb-inner').forEach((el) => fitContent(el)); });
}
function updateThumb(i) {
  const t = $('slideList').children[i];
  if (!t || !slides[i]) return;
  t.innerHTML = thumbHTML(slides[i], i);
  t.setAttribute('aria-label', `第 ${i + 1} 頁：${slideTitle(slides[i])}`);
  scaleThumbs();
  fitContent(t.querySelector('.slide-thumb-inner'));
}
function markActiveThumb() {
  Array.from($('slideList').children).forEach((t, i) => {
    t.classList.toggle('active', i === currentIndex);
    t.setAttribute('aria-selected', i === currentIndex ? 'true' : 'false');
  });
}
function scrollThumbIntoView(i) {
  const list = $('slideList'), t = list.children[i];
  if (!t) return;
  const horizontal = list.scrollWidth > list.clientWidth + 2 && list.scrollHeight <= list.clientHeight + 2;
  if (horizontal) {
    if (t.offsetLeft < list.scrollLeft) list.scrollTo({ left: Math.max(0, t.offsetLeft - 8), behavior: 'smooth' });
    else if (t.offsetLeft + t.offsetWidth > list.scrollLeft + list.clientWidth) list.scrollTo({ left: t.offsetLeft + t.offsetWidth - list.clientWidth + 8, behavior: 'smooth' });
  } else if (t.offsetTop < list.scrollTop) list.scrollTo({ top: Math.max(0, t.offsetTop - 8), behavior: 'smooth' });
  else if (t.offsetTop + t.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTo({ top: t.offsetTop + t.offsetHeight - list.clientHeight + 8, behavior: 'smooth' });
}

// ---- canvas ----
function scaleCanvas() {
  const area = $('canvasArea'), wrap = area.querySelector('.slide-scale-wrapper');
  if (!wrap) return;
  const [dw, dh] = designSize();
  const cs = getComputedStyle(area);
  const availW = area.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const availH = area.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const k = Math.max(0.05, Math.min(availW / dw, availH / dh, 1.6));
  wrap.style.width = Math.floor(dw * k) + 'px';
  wrap.style.height = Math.floor(dh * k) + 'px';
  const f = wrap.firstElementChild;
  if (f) f.style.transform = `scale(${k})`;
}
function renderCanvas() {
  const area = $('canvasArea');
  const slide = slides[currentIndex];
  if (!slide) return;
  let wrap = area.querySelector('.slide-scale-wrapper');
  if (!wrap) {
    area.innerHTML = '';
    wrap = document.createElement('div');
    wrap.className = 'slide-scale-wrapper';
    area.appendChild(wrap);
  }
  wrap.innerHTML = frameHTML(slide, currentIndex, slides.length, 'canvas-frame');
  wrap.classList.toggle('ai-flash', flashActive(currentIndex));
  wrap.classList.toggle('ai-point', aiPoint === currentIndex);
  if (flashActive(currentIndex)) wrap.style.setProperty('--fo', flashOffset()); else wrap.style.removeProperty('--fo');
  scaleCanvas();
  fitContent(wrap);
}
function emptyStateHTML() {
  return '<div class="empty-icon">' + ic('presentation') + '</div>' +
    '<p class="empty-line">和 AI 一起做簡報</p>' +
    '<p class="ex">「幫我把這篇論文做成八頁簡報」</p>' +
    '<p class="ex">「做一份深色主題的產品簡報」</p>';
}
function render() {
  applyAspectCss();
  const empty = slides.length === 0;
  document.body.classList.toggle('is-empty', empty);
  renderThumbnails();
  if (empty) {
    const area = $('canvasArea');
    area.innerHTML = `<div class="empty-state" id="emptyState">${emptyStateHTML()}</div>`;
    $('editPanel').style.display = 'none';
    renderStatus();
    return;
  }
  if (currentIndex >= slides.length) currentIndex = slides.length - 1;
  if (currentIndex < 0) currentIndex = 0;
  $('editPanel').style.display = 'flex';
  renderCanvas();
  renderEditPanel();
  scrollThumbIntoView(currentIndex);
  renderStatus();
}
function applyAspectCss() { document.documentElement.style.setProperty('--slide-ratio', RATIOS[aspectRatio] || '16/9'); document.body.classList.toggle('ratio-portrait', aspectRatio === '9:16'); }

function selectSlide(i, opts) {
  opts = opts || {};
  if (i < 0 || i >= slides.length) return;
  flushUserEdit();
  if (opts.user) clearAiPoint();
  currentIndex = i;
  markActiveThumb();
  renderCanvas();
  renderEditPanel();
  scrollThumbIntoView(i);
  renderStatus();
  scheduleState();
  if (opts.user) notifySelectDebounced(i);
}
let selectTimer = null;
function notifySelectDebounced(i) {
  clearTimeout(selectTimer);
  selectTimer = setTimeout(() => {
    const s = slides[i];
    if (s) notify('selectSlide', `User selected ${slideRef(i)}: ${kindLabel(s)} "${slideTitle(s)}"`, { index: i, layout: s.layout, kind: kindOf(s) });
  }, 700);
}

// ---- user edit notifications (batched so typing does not flood the model) ----
const pendingEdit = { index: -1, fields: {}, timer: null };
function noteUserEdit(index, field, value) {
  clearAiPoint();
  if (pendingEdit.index !== index) flushUserEdit();
  pendingEdit.index = index;
  pendingEdit.fields[field] = value;
  clearTimeout(pendingEdit.timer);
  pendingEdit.timer = setTimeout(flushUserEdit, 900);
}
function flushUserEdit() {
  clearTimeout(pendingEdit.timer);
  if (pendingEdit.index < 0) return;
  const idx = pendingEdit.index, fields = pendingEdit.fields;
  pendingEdit.index = -1; pendingEdit.fields = {};
  const s = slides[idx];
  if (!s) return;
  const parts = Object.keys(fields).map((k) => {
    const v = String(fields[k] == null ? '' : fields[k]);
    return v.length <= 90 ? `${k} = "${v}"` : `${k} = "${v.slice(0, 70)}..." (${v.length} chars)`;
  });
  const data = {};
  Object.keys(fields).forEach((k) => { data[k] = String(fields[k]).slice(0, 400); });
  notify('editSlide', `User edited ${slideRef(idx)} [${kindLabel(s)}]: ${parts.join('; ')}`, { index: idx, layout: s.layout, fields: data });
}

// ---- side editor ----
function field(label, inner) { return `<div class="edit-group"><label class="edit-label">${label}</label>${inner}</div>`; }
function inputField(label, id, value, ph) { return field(label, `<input class="edit-input" id="${id}" value="${esc(value)}" placeholder="${esc(ph || '')}">`); }
function areaField(label, id, value, rows, ph, mono) { return field(label, `<textarea class="edit-textarea${mono ? ' mono' : ''}" id="${id}" rows="${rows}" placeholder="${esc(ph || '')}">${esc(value)}</textarea>`); }
function csvLine(cells) { return cells.map((c) => { c = String(c == null ? '' : c); return /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(','); }
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',' || ch === '\t') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}
function chartToCsv(ch) { return [csvLine(['label'].concat(ch.data.datasets.map((d) => d.label)))].concat(ch.data.labels.map((l, i) => csvLine([l].concat(ch.data.datasets.map((d) => (d.values[i] == null ? '' : d.values[i])))))).join('\n'); }
function tableToCsv(t) { return [csvLine(t.headers)].concat(t.rows.map(csvLine)).join('\n'); }

function renderEditPanel() {
  const slide = slides[currentIndex];
  const panel = $('editPanel');
  if (!slide) { panel.innerHTML = ''; return; }
  const c = slide.content || {};
  const special = slide._chart || slide._table;
  const opt = (map, cur) => Object.keys(map).map((k) => '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' + map[k] + '</option>').join('');
  const ib = (id, icon, title, extra, dis) => '<button class="ib' + (extra ? ' ' + extra : '') + '" id="' + id + '" title="' + title + '" aria-label="' + title + '"' + (dis ? ' disabled' : '') + '>' + ic(icon) + '</button>';
  let html = '<div class="edit-head"><div class="edit-head-title">第 <span class="num">' + (currentIndex + 1) + '</span> 頁</div><div class="edit-actions">' +
    ib('editUp', 'chevron-up', '往前移一頁', '', currentIndex === 0) +
    ib('editDown', 'chevron-down', '往後移一頁', '', currentIndex === slides.length - 1) +
    ib('editDup', 'copy', '複製這一頁') +
    ib('editDel', 'trash-2', '刪除這一頁', 'danger') + '</div></div>';
  html += field('版面', '<select class="edit-input" id="editLayout"' + (special ? ' disabled' : '') + '>' + (special ? '<option>' + (slide._chart ? '圖表' : '表格') + '</option>' : opt(LAYOUT_ZH, slide.layout)) + '</select>');
  if (slide.layout !== 'blank') html += inputField('標題', 'editTitle', c.title || '', '投影片標題');
  if (slide._chart) {
    html += field('圖表類型', '<select class="edit-input" id="editChartType">' + opt(CHART_ZH, slide._chart.type) + '</select>');
    html += areaField('圖表資料（CSV）', 'editChartCsv', chartToCsv(slide._chart), 6, '', true) + '<div class="edit-hint" id="csvHint">第一列是標籤，其後每欄是一個數列。</div>';
    html += inputField('說明文字', 'editCaption', c.caption || '', '資料來源或補充說明');
  } else if (slide._table) {
    html += areaField('表格資料（CSV）', 'editTableCsv', tableToCsv(slide._table), 6, '', true) + '<div class="edit-hint" id="csvHint">第一列是表頭，第一欄是列標題。</div>';
    html += inputField('說明文字', 'editCaption', c.caption || '', '資料來源或補充說明');
  } else {
    if (slide.layout === 'title' || slide.layout === 'section') html += inputField('副標題', 'editSubtitle', c.subtitle || '', '副標題');
    if (slide.layout === 'content') html += areaField('內容（Markdown）', 'editBody', c.body || '', 8, '投影片內容');
    if (slide.layout === 'two-column') html += areaField('左欄（Markdown）', 'editLeft', c.left || '', 5) + areaField('右欄（Markdown）', 'editRight', c.right || '', 5);
    if (slide.layout === 'image') html += inputField('圖片網址', 'editImageUrl', c.imageUrl || '', 'https://...') + inputField('圖說', 'editCaption', c.caption || '', '圖片說明');
    if (slide.layout === 'image-text') {
      html += inputField('圖片網址', 'editImageUrl', c.imageUrl || '', 'https://...') + areaField('內容（Markdown）', 'editBody', c.body || '', 6, '文字內容');
      html += field('圖片位置', '<select class="edit-input" id="editImagePosition">' + opt(POS_ZH, c.imagePosition || 'left') + '</select>');
      html += field('圖片顯示', '<select class="edit-input" id="editImageFit">' + opt(FIT_ZH, c.imageFit || 'cover') + '</select>');
    }
    if (slide.layout === 'embed') html += areaField('HTML / SVG', 'editHtml', c.html || '', 8, '貼上 HTML 或 SVG', true) + inputField('說明文字', 'editCaption', c.caption || '', '補充說明');
    if (slide.layout === 'blank') html += areaField('HTML', 'editHtml', c.html || '', 8, '', true);
  }
  html += areaField('講者備註', 'editNotes', slide.notes || '', 3, '不會顯示在投影片上');
  panel.innerHTML = html;
  const csv = panel.querySelector('#editChartCsv, #editTableCsv'), hint = panel.querySelector('#csvHint');
  if (csv && hint) csv.title = hint.textContent;
  bindEditPanel(panel, slide);
}

function bindEditPanel(panel, slide) {
  const idx = currentIndex;
  const on = (id, ev, fn) => { const el = panel.querySelector('#' + id); if (el) el.addEventListener(ev, fn); };
  const live = () => { renderCanvas(); updateThumb(idx); scheduleSave(); };
  const bind = (id, fld) => on(id, 'input', (e) => { slide.content[fld] = e.target.value; live(); noteUserEdit(idx, fld, e.target.value); });
  ['editTitle:title', 'editSubtitle:subtitle', 'editBody:body', 'editLeft:left', 'editRight:right', 'editImageUrl:imageUrl', 'editCaption:caption', 'editHtml:html'].forEach((p) => { const [id, f] = p.split(':'); bind(id, f); });
  on('editNotes', 'input', (e) => { slide.notes = e.target.value; scheduleSave(); noteUserEdit(idx, 'notes', e.target.value); });
  on('editLayout', 'change', (e) => {
    flushUserEdit();
    const from = slide.layout;
    slide.layout = e.target.value;
    if (!slide.content) slide.content = {};
    const d = LAYOUT_DEFAULTS[slide.layout] || {};
    Object.keys(d).forEach((k) => { if (slide.content[k] == null || slide.content[k] === '') slide.content[k] = slide.content[k] || d[k]; });
    render(); scheduleSave();
    notify('changeLayout', `User changed ${slideRef(idx)} layout from ${from} to ${slide.layout}`, { index: idx, from, to: slide.layout });
  });
  const sel = (id, key) => on(id, 'change', (e) => { slide.content[key] = e.target.value; live(); notify('editSlide', `User set ${key} = "${e.target.value}" on ${slideRef(idx)}`, { index: idx, fields: { [key]: e.target.value } }); });
  sel('editImagePosition', 'imagePosition');
  sel('editImageFit', 'imageFit');
  on('editChartType', 'change', (e) => { slide._chart.type = e.target.value; live(); notify('editChart', `User changed the chart type on ${slideRef(idx)} to ${e.target.value}`, { index: idx, type: e.target.value }); });
  on('editChartCsv', 'input', (e) => csvEdit(e.target, slide, idx, true));
  on('editTableCsv', 'input', (e) => csvEdit(e.target, slide, idx, false));
  on('editUp', 'click', () => userMove(idx, idx - 1));
  on('editDown', 'click', () => userMove(idx, idx + 1));
  on('editDup', 'click', () => userDuplicate(idx));
  on('editDel', 'click', () => userDelete(idx));
}
function csvEdit(el, slide, idx, isChart) {
  const hint = $('csvHint');
  try {
    const rows = parseCsv(el.value);
    if (rows.length < 2) throw new UserError('需要一列表頭，以及至少一列資料。');
    if (isChart) {
      const norm = normChart({ type: slide._chart.type, options: slide._chart.options, data: { labels: rows.slice(1).map((r) => r[0]), datasets: rows[0].slice(1).map((h, ci) => ({ label: h, values: rows.slice(1).map((r) => r[ci + 1]) })) } });
      slide._chart.data = norm.data;
    } else {
      const norm = normTable({ headers: rows[0], rows: rows.slice(1) });
      slide._table.headers = norm.headers; slide._table.rows = norm.rows;
    }
    hint.textContent = isChart ? '第一列是標籤，其後每欄是一個數列。' : '第一列是表頭，第一欄是列標題。';
    hint.classList.remove('error');
    renderCanvas(); updateThumb(idx); scheduleSave();
    noteUserEdit(idx, isChart ? 'chartData' : 'tableData', el.value);
  } catch (e) {
    hint.textContent = e instanceof UserError && /[\u4e00-\u9fff]/.test(e.message) ? e.message : '讀不懂這份資料，請檢查格式與數字。';
    hint.classList.add('error');
  }
}

// ---- user operations (each one notifies the model) ----
function userAdd(layout) {
  flushUserEdit();
  clearAiPoint();
  const content = Object.assign({}, LAYOUT_DEFAULTS[layout] || {});
  slides.push({ layout, content });
  currentIndex = slides.length - 1;
  render(); scheduleSave();
  notify('addSlide', `User added a ${layout} slide at ${slideRef(currentIndex)}`, { index: currentIndex, layout });
}
function userDelete(i) {
  flushUserEdit();
  clearAiPoint();
  const s = slides[i];
  if (!s) return;
  const title = slideTitle(s);
  undoSnapshot = { slide: s, index: i };
  slides.splice(i, 1);
  if (currentIndex >= slides.length) currentIndex = Math.max(0, slides.length - 1);
  else if (i < currentIndex) currentIndex--;
  render(); scheduleSave();
  notify('removeSlide', `User deleted slide index ${i} "${title}" (${kindLabel(s)}). ${slides.length} slide(s) remain.`, { index: i, title, remaining: slides.length });
  setStatus(`已刪除第 ${i + 1} 頁`, { undo: () => {
    if (!undoSnapshot) return;
    const at = Math.min(undoSnapshot.index, slides.length);
    slides.splice(at, 0, undoSnapshot.slide);
    currentIndex = at; undoSnapshot = null;
    render(); scheduleSave();
    notify('restoreSlide', `User undid the deletion: slide "${title}" is back at index ${at}. ${slides.length} slide(s).`, { index: at, title });
  } });
}
function userMove(from, to) {
  flushUserEdit();
  clearAiPoint();
  if (from === to || from < 0 || to < 0 || from >= slides.length || to >= slides.length) return;
  const [s] = slides.splice(from, 1);
  slides.splice(to, 0, s);
  currentIndex = to;
  render(); scheduleSave();
  notify('moveSlide', `User moved slide "${slideTitle(s)}" from index ${from} to index ${to}. New order: ${slides.map((x, k) => `${k}:${clip(slideTitle(x), 24)}`).join(' | ')}`, { from, to });
}
function userDuplicate(i) {
  flushUserEdit();
  clearAiPoint();
  const s = slides[i];
  if (!s) return;
  slides.splice(i + 1, 0, JSON.parse(JSON.stringify(s)));
  currentIndex = i + 1;
  render(); scheduleSave();
  notify('duplicateSlide', `User duplicated slide index ${i} "${slideTitle(s)}"; the copy is index ${i + 1}. ${slides.length} slides.`, { index: i, copy: i + 1 });
}

// ---- thumbnail interactions ----
(function wireThumbs() {
  const list = $('slideList');
  let dragFrom = -1;
  const horizontal = () => list.scrollWidth > list.clientWidth + 2 && list.scrollHeight <= list.clientHeight + 2;
  const clearDrop = () => list.querySelectorAll('.drop-before,.drop-after').forEach((e) => e.classList.remove('drop-before', 'drop-after'));
  list.addEventListener('click', (e) => {
    const thumb = e.target.closest('.slide-thumb');
    if (!thumb) return;
    const i = Number(thumb.dataset.index);
    if (e.target.closest('.slide-thumb-delete')) { e.stopPropagation(); userDelete(i); return; }
    if (i !== currentIndex) selectSlide(i, { user: true });
  });
  list.addEventListener('keydown', (e) => {
    const thumb = e.target.closest('.slide-thumb');
    if (!thumb) return;
    const i = Number(thumb.dataset.index);
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectSlide(i, { user: true }); }
    else if ((e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); userDelete(i); }
    else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowLeft')) { e.preventDefault(); userMove(i, i - 1); focusThumb(i - 1); }
    else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowRight')) { e.preventDefault(); userMove(i, i + 1); focusThumb(i + 1); }
  });
  list.addEventListener('dragstart', (e) => {
    const thumb = e.target.closest('.slide-thumb');
    if (!thumb) return;
    dragFrom = Number(thumb.dataset.index);
    thumb.classList.add('dragging');
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragFrom)); } catch (err) { /* synthetic event */ }
  });
  list.addEventListener('dragover', (e) => {
    if (dragFrom < 0) return;
    const thumb = e.target.closest('.slide-thumb');
    if (!thumb) return;
    e.preventDefault();
    clearDrop();
    const r = thumb.getBoundingClientRect();
    const after = horizontal() ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
    thumb.classList.add(after ? 'drop-after' : 'drop-before');
  });
  list.addEventListener('drop', (e) => {
    if (dragFrom < 0) return;
    const thumb = e.target.closest('.slide-thumb');
    e.preventDefault();
    if (thumb) {
      const over = Number(thumb.dataset.index);
      const r = thumb.getBoundingClientRect();
      const after = horizontal() ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
      let to = over + (after ? 1 : 0);
      if (dragFrom < to) to--;
      const from = dragFrom;
      dragFrom = -1; clearDrop();
      userMove(from, Math.max(0, Math.min(slides.length - 1, to)));
    }
  });
  list.addEventListener('dragend', () => { dragFrom = -1; clearDrop(); list.querySelectorAll('.dragging').forEach((e) => e.classList.remove('dragging')); });
  function focusThumb(i) { const t = list.children[i]; if (t) t.focus(); }
  new ResizeObserver(() => scaleThumbs()).observe(list);
})();

// ---- toolbar ----
let confirmCallback = null;
function showConfirm(title, msg, onOk) {
  $('confirmTitle').textContent = title;
  $('confirmMsg').textContent = msg;
  confirmCallback = onOk;
  $('confirmOverlay').classList.add('open');
  if (navigator.userActivation && navigator.userActivation.isActive) $('confirmOk').focus();
}
function hideConfirm() { $('confirmOverlay').classList.remove('open'); confirmCallback = null; }
$('confirmOk').addEventListener('click', () => { const cb = confirmCallback; hideConfirm(); if (cb) cb(); });
$('confirmCancel').addEventListener('click', hideConfirm);
$('confirmOverlay').addEventListener('click', (e) => { if (e.target === e.currentTarget) hideConfirm(); });

function newPresentation() {
  slides = []; currentIndex = 0; presentationTitle = ''; theme = 'light'; aspectRatio = '16:9';
  render(); saveNow();
  notify('newPresentation', 'User cleared the deck and started a new empty presentation.', {});
}
function actNew() {
  if (slides.length === 0) return;
  showConfirm('新簡報', '目前的投影片會被捨棄，需要的話請先儲存。', newPresentation);
}
$('addSlideBtn').addEventListener('click', () => userAdd(newLayout));
function chooseTheme(next) {
  if (next === theme) return;
  const from = theme; theme = next;
  clearAiPoint();
  render(); scheduleSave();
  notify('setTheme', `User changed the theme from ${from} to ${theme}.`, { from, to: theme });
}
function chooseRatio(next) {
  if (next === aspectRatio) return;
  const from = aspectRatio; aspectRatio = next;
  render(); scheduleSave();
  notify('setAspectRatio', `User changed the aspect ratio from ${from} to ${aspectRatio}.`, { from, to: aspectRatio });
}
$('prevSlideBtn').addEventListener('click', () => { if (currentIndex > 0) selectSlide(currentIndex - 1, { user: true }); });
$('nextSlideBtn').addEventListener('click', () => { if (currentIndex < slides.length - 1) selectSlide(currentIndex + 1, { user: true }); });
$('editToggleBtn').addEventListener('click', () => {
  const open = document.body.classList.toggle('edit-open');
  $('editToggleBtn').setAttribute('aria-pressed', open ? 'true' : 'false');
});
$('readingBtn').addEventListener('click', () => { if (slides.length) userEnterReading(); else setStatus('請先新增一頁投影片', { bad: true }); });
$('presentBtn').addEventListener('click', startPresentation);
function actSave() {
  const entry = librarySave();
  if (!entry) { setStatus('目前沒有可儲存的內容', { bad: true }); return; }
  setStatus(`已儲存「${entry.name}」到簡報庫`);
  notify('saveToLibrary', `User saved the deck "${entry.name}" (${entry.slideCount} slides) to the library, id ${entry.id}.`, { id: entry.id });
}
$('saveBtn').addEventListener('click', actSave);
function actLibrary() { const p = $('libraryPanel'); p.classList.toggle('open'); if (p.classList.contains('open')) renderLibraryPanel(); }
$('libraryBtn').addEventListener('click', actLibrary);
$('libraryCloseBtn').addEventListener('click', () => $('libraryPanel').classList.remove('open'));
$('librarySaveBtn').addEventListener('click', () => { const e = librarySave(); if (e) { renderLibraryPanel(); notify('saveToLibrary', `User saved the deck "${e.name}" to the library, id ${e.id}.`, { id: e.id }); } else setStatus('目前沒有可儲存的內容', { bad: true }); });
document.addEventListener('click', (e) => {
  if (e.target.closest('#emptyState') && e.target.closest('#emptyAddBtn')) userAdd(newLayout);
});

// ---- popover menus: layout of the next slide, theme, ratio, and the rarely used actions ----
const pop = (function wirePop() {
  const menu = $('popMenu');
  let anchor = null;
  const close = () => { menu.classList.remove('open'); if (anchor) { anchor.setAttribute('aria-expanded', 'false'); anchor = null; } };
  function open(btn, rows) {
    if (anchor === btn) { close(); return; }
    close();
    anchor = btn; btn.setAttribute('aria-expanded', 'true');
    menu.innerHTML = rows.map((r, i) => r === '-' ? '<div class="pop-sep" role="separator"></div>'
      : '<button class="pop-row" role="' + (r.checked !== undefined ? 'menuitemradio' : 'menuitem') + '"' + (r.checked !== undefined ? ' aria-checked="' + (r.checked ? 'true' : 'false') + '"' : '') + ' data-i="' + i + '">' + (r.swatch || (r.icon ? ic(r.icon) : '')) + '<span>' + esc(r.label) + '</span>' + (r.checked ? '<span class="val">' + ic('check') + '</span>' : r.value ? '<span class="val num">' + esc(r.value) + '</span>' : '') + '</button>').join('');
    menu.classList.add('open');
    const b = btn.getBoundingClientRect(), w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, b.left)) + 'px';
    menu.style.top = (b.bottom + 4 + h > window.innerHeight - 4 ? Math.max(4, b.top - h - 4) : b.bottom + 4) + 'px';
    menu.onclick = (e) => { const row = e.target.closest('.pop-row'); if (!row) return; const r = rows[Number(row.dataset.i)]; close(); if (r && r.run) r.run(); };
    const first = menu.querySelector('[aria-checked="true"]') || menu.querySelector('.pop-row');
    if (first && navigator.userActivation && navigator.userActivation.isActive) first.focus();
  }
  menu.addEventListener('keydown', (e) => {
    const rowsEl = [...menu.querySelectorAll('.pop-row')], i = rowsEl.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); rowsEl[(i + 1) % rowsEl.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); rowsEl[(i - 1 + rowsEl.length) % rowsEl.length].focus(); }
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#popMenu') && !e.target.closest('[aria-haspopup="menu"]')) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.classList.contains('open')) { const a = anchor; close(); if (a) a.focus(); } });
  window.addEventListener('resize', close);
  return { open, close };
})();
$('layoutBtn').addEventListener('click', (e) => { e.stopPropagation(); pop.open($('layoutBtn'), LAYOUTS.map((k) => ({ icon: KIND_ICON[k], label: LAYOUT_ZH[k], checked: k === newLayout, run: () => { newLayout = k; syncToolbar(); } }))); });
$('themeBtn').addEventListener('click', (e) => { e.stopPropagation(); pop.open($('themeBtn'), THEME_NAMES.map((k) => { const t = themes[k]; return { swatch: '<span class="swatch" style="background:' + t.bg + '"><i style="background:' + t.accent + '"></i></span>', label: t.label, checked: k === theme, run: () => chooseTheme(k) }; })); });
$('ratioBtn').addEventListener('click', (e) => { e.stopPropagation(); pop.open($('ratioBtn'), RATIO_NAMES.map((k) => ({ icon: 'fullscreen', label: k, checked: k === aspectRatio, run: () => chooseRatio(k) }))); });
// Theme and ratio open their own list in the same place (deferred: the first menu is still handling the click).
const themeRows = () => THEME_NAMES.map((k) => { const t = themes[k]; return { swatch: '<span class="swatch" style="background:' + t.bg + '"><i style="background:' + t.accent + '"></i></span>', label: t.label, checked: k === theme, run: () => chooseTheme(k) }; });
const ratioRows = () => RATIO_NAMES.map((k) => ({ icon: 'fullscreen', label: k, checked: k === aspectRatio, run: () => chooseRatio(k) }));
$('moreBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const th = themes[theme] || themes.light;
  const rows = [
    { icon: 'eye', label: '閱讀', run: () => $('readingBtn').click() },
    { icon: 'play', label: '播放', run: () => $('presentBtn').click() },
    '-',
    { icon: 'palette', label: '主題', value: th.label, run: () => setTimeout(() => pop.open($('moreBtn'), themeRows()), 0) },
    { icon: 'fullscreen', label: '畫面比例', value: aspectRatio, run: () => setTimeout(() => pop.open($('moreBtn'), ratioRows()), 0) },
    '-',
    { icon: 'save', label: '儲存', run: actSave },
    { icon: 'library', label: '簡報庫', run: actLibrary },
    { icon: 'file-down', label: '列印或存成 PDF', run: exportPDF },
    { icon: 'download', label: '匯出 HTML', run: downloadHTML },
    '-',
    { icon: 'rotate-ccw', label: '新簡報', run: actNew },
  ];
  pop.open($('moreBtn'), rows);
});

// ---- keyboard (editor) ----
document.addEventListener('keydown', (e) => {
  if (readingMode) return;
  const tag = e.target && e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.closest && e.target.closest('.slide-thumb'))) return;
  if (e.key === 'Escape') { $('libraryPanel').classList.remove('open'); hideConfirm(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { if (currentIndex < slides.length - 1) selectSlide(currentIndex + 1, { user: true }); }
  else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { if (currentIndex > 0) selectSlide(currentIndex - 1, { user: true }); }
});

// re-scale on resize (no re-render)
new ResizeObserver(() => { if (!readingMode) scaleCanvas(); }).observe($('canvasArea'));

// =====================================================================
// 6. Present / export
// =====================================================================
function buildDeckHTML(mode) {
  const th = themes[theme] || themes.light;
  const [W, H] = designSize();
  const frames = slides.map((s, i) => `<section class="deck-slide">${frameHTML(s, i, slides.length)}</section>`).join('');
  const isPdf = mode === 'pdf';
  const css = isPdf
    ? `@page{size:${W}px ${H}px;margin:0}html,body{margin:0;background:#fff}.deck-slide{width:${W}px;height:${H}px;overflow:hidden;page-break-after:always;break-after:page;position:relative}.deck-slide:last-child{page-break-after:auto}.slide-frame{-webkit-print-color-adjust:exact;print-color-adjust:exact}`
    : `html,body{margin:0;height:100%;background:#000;overflow:hidden}.deck-slide{display:none;position:fixed;left:0;top:0;right:0;bottom:0}.deck-slide.active{display:block}.deck-slide .slide-frame{position:absolute;left:50%;top:50%;margin-left:-${W / 2}px;margin-top:-${H / 2}px;transform-origin:center center}.deck-hud{position:fixed;right:14px;bottom:10px;color:rgba(255,255,255,.55);font:12px/1 ${SLIDE_FONT};z-index:9;user-select:none}`;
  const script = isPdf
    ? `document.fonts&&document.fonts.ready?document.fonts.ready.then(go):go();function go(){var fit=${fitContent.toString()};document.querySelectorAll('.deck-slide').forEach(function(s){fit(s)});setTimeout(function(){window.print()},400)}`
    : `var fit=${fitContent.toString()};var W=${W},H=${H},ss=[].slice.call(document.querySelectorAll('.deck-slide')),idx=0,hud=document.getElementById('hud');
function scale(){var k=Math.min(innerWidth/W,innerHeight/H);ss.forEach(function(s){s.firstElementChild.style.transform='scale('+k+')'})}
function show(i){idx=Math.max(0,Math.min(ss.length-1,i));ss.forEach(function(s,j){s.classList.toggle('active',j===idx)});scale();fit(ss[idx]);hud.textContent=(idx+1)+' / '+ss.length;try{history.replaceState(null,'','#'+(idx+1))}catch(e){}}
addEventListener('resize',scale);
addEventListener('keydown',function(e){if(e.key==='ArrowRight'||e.key===' '||e.key==='PageDown'||e.key==='ArrowDown'){e.preventDefault();show(idx+1)}else if(e.key==='ArrowLeft'||e.key==='PageUp'||e.key==='ArrowUp'){e.preventDefault();show(idx-1)}else if(e.key==='Home')show(0);else if(e.key==='End')show(ss.length-1)});
addEventListener('click',function(e){show(e.clientX<innerWidth/3?idx-1:idx+1)});
var start=parseInt((location.hash||'').slice(1),10)||1;show(start-1);if(document.fonts&&document.fonts.ready)document.fonts.ready.then(function(){fit(ss[idx])});`;
  return `<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(presentationTitle || '簡報')}</title>
<style>${SLIDE_CSS}${css}</style></head><body>${frames}${isPdf ? '' : '<div class="deck-hud" id="hud"></div>'}<script>${script}<\/script></body></html>`;
}
function startPresentation() {
  if (!slides.length) { setStatus('請先新增一頁投影片', { bad: true }); return; }
  const win = window.open('', '_blank');
  if (!win) { setStatus('瀏覽器擋下了播放視窗，請允許彈出視窗。', { bad: true }); return; }
  win.document.write(buildDeckHTML('present'));
  win.document.close();
  notify('present', 'User opened the presentation in a new window.', {});
}
function exportPDF() {
  if (!slides.length) { setStatus('請先新增一頁投影片', { bad: true }); return; }
  const win = window.open('', '_blank');
  if (!win) { setStatus('瀏覽器擋下了列印視窗，請允許彈出視窗。', { bad: true }); return; }
  win.document.write(buildDeckHTML('pdf'));
  win.document.close();
  notify('exportPDF', 'User opened the print dialog to save the deck as PDF.', {});
}
function deckFileName() {
  const base = (presentationTitle || 'presentation').replace(/[^\w㐀-鿿\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60);
  return (base || 'presentation') + '.html';
}
function downloadHTML() {
  if (!slides.length) { setStatus('請先新增一頁投影片', { bad: true }); return; }
  const blob = new Blob([buildDeckHTML('present')], { type: 'text/html' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = deckFileName();
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  setStatus(`已匯出 ${a.download}`);
  notify('exportHTML', `User downloaded the deck as ${a.download}.`, { file: a.download });
}

// =====================================================================
// 7. State, persistence, library
// =====================================================================
function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 400); scheduleState(); }
function saveNow() {
  clearTimeout(saveTimer);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ _v: 2, slides, theme, aspectRatio, presentationTitle, currentIndex })); } catch (e) { /* storage unavailable */ }
  scheduleState();
}
function scheduleState() { clearTimeout(stateTimer); stateTimer = setTimeout(pushState, 250); }
function pushState() {
  const n = slides.length;
  let summary;
  if (!n) summary = 'Slides: empty deck (0 slides). Use createPresentation or addSlide.';
  else {
    const cur = slides[Math.min(currentIndex, n - 1)];
    const mode = readingMode ? `reading mode on slide index ${readingIndex} (${readingIndex + 1} of ${n})` : 'editor';
    const outline = slides.slice(0, 14).map((s, i) => `${i}:${kindLabel(s)} "${clip(slideTitle(s), 26)}"`).join('; ') + (n > 14 ? `; ...+${n - 14} more` : '');
    summary = `Slides: "${presentationTitle || 'Untitled'}" - ${n} slide(s), ${aspectRatio}, theme ${theme}; ${mode}; selected index ${currentIndex} ${kindLabel(cur)} "${clip(slideTitle(cur), 40)}". Outline: ${outline}`;
  }
  try {
    mup.updateState(summary, {
      title: presentationTitle, slideCount: n, theme, aspectRatio, currentIndex, mode: readingMode ? 'reading' : 'editor', readingIndex,
      slides: slides.slice(0, 40).map((s, i) => ({ index: i, layout: s.layout, kind: kindOf(s), title: clip(slideTitle(s), 60) })),
    });
  } catch (e) { /* host not connected */ }
}
function loadState() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const d = JSON.parse(stored);
      if (d && Array.isArray(d.slides)) return d;
    }
  } catch (e) { /* ignore */ }
  return null;
}
function loadLibrary() { try { const l = JSON.parse(localStorage.getItem(LIBRARY_KEY) || '[]'); return Array.isArray(l) ? l : []; } catch (e) { return []; } }
function saveLibrary(lib) { try { localStorage.setItem(LIBRARY_KEY, JSON.stringify(lib)); return true; } catch (e) { return false; } }
function librarySave(nameOverride) {
  if (!slides.length) return null;
  const lib = loadLibrary();
  const entry = {
    id: String(Date.now()), name: nameOverride || presentationTitle || 'Untitled', date: new Date().toISOString(),
    slideCount: slides.length, theme, aspectRatio, slides: JSON.parse(JSON.stringify(slides)), presentationTitle,
  };
  while (lib.some((e) => e.id === entry.id)) entry.id = String(Number(entry.id) + 1);
  lib.unshift(entry);
  if (lib.length > MAX_LIBRARY) lib.length = MAX_LIBRARY;
  if (!saveLibrary(lib)) return null;
  return entry;
}
function libraryFind(idOrName) {
  const lib = loadLibrary();
  const key = String(idOrName == null ? '' : idOrName).trim();
  return lib.find((e) => e.id === key) || lib.find((e) => String(e.name).toLowerCase() === key.toLowerCase()) || null;
}
function libraryDelete(id) {
  const lib = loadLibrary();
  const i = lib.findIndex((e) => e.id === id);
  if (i === -1) return false;
  lib.splice(i, 1);
  saveLibrary(lib);
  return true;
}
function applyLibraryEntry(entry) {
  slides = JSON.parse(JSON.stringify(entry.slides || []));
  theme = themes[entry.theme] ? entry.theme : 'light';
  aspectRatio = RATIOS[entry.aspectRatio] ? entry.aspectRatio : '16:9';
  presentationTitle = entry.presentationTitle || entry.name || '';
  currentIndex = 0;
}
function fmtDate(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const z = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '/' + z(d.getMonth() + 1) + '/' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes());
}
function renderLibraryPanel() {
  const list = $('libraryList');
  const lib = loadLibrary();
  if (!lib.length) { list.innerHTML = '<div class="library-empty">' + ic('presentation') + '<span>還沒有儲存的簡報</span></div>'; return; }
  list.innerHTML = '';
  lib.forEach((entry) => {
    const item = document.createElement('div');
    item.className = 'library-item';
    const th = themes[entry.theme];
    item.innerHTML = '<div class="library-item-info" tabindex="0" role="button" title="' + esc('開啟這份簡報（' + (Number(entry.slideCount) || 0) + ' 頁，' + entry.aspectRatio + '，' + fmtDate(entry.date) + '）') + '"><div class="library-item-title">' + esc(entry.name === 'Untitled' ? '未命名簡報' : entry.name) + '</div></div><button class="ib library-item-open" title="開啟" aria-label="開啟 ' + esc(entry.name) + '">' + ic('folder-open') + '</button><button class="ib danger library-item-delete" title="刪除" aria-label="刪除 ' + esc(entry.name) + '">' + ic('trash-2') + '</button>';
    const open = () => {
      applyLibraryEntry(entry);
      render(); saveNow();
      $('libraryPanel').classList.remove('open');
      notify('loadFromLibrary', `User loaded "${entry.name}" from the library (${slides.length} slides, theme ${theme}).`, { id: entry.id });
    };
    const info = item.querySelector('.library-item-info');
    info.addEventListener('click', open);
    info.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    item.querySelector('.library-item-open').addEventListener('click', open);
    item.querySelector('.library-item-delete').addEventListener('click', (e) => {
      e.stopPropagation();
      libraryDelete(entry.id); renderLibraryPanel();
      notify('deleteFromLibrary', `User deleted "${entry.name}" from the library.`, { id: entry.id });
    });
    list.appendChild(item);
  });
}

// =====================================================================
// 8. Input normalisation (accept the shapes a model plausibly sends)
// =====================================================================
function argsOf(a) {
  if (a == null) return {};
  if (typeof a === 'string') { try { const p = JSON.parse(a); if (isObj(p)) return p; } catch (e) { /* not JSON */ } return {}; }
  return isObj(a) ? a : {};
}
function pick(o, names) {
  if (!o) return undefined;
  for (const n of names) if (o[n] !== undefined && o[n] !== null) return o[n];
  return undefined;
}
const plural = (n, w) => `${n} ${n === 1 || w === 'series' ? w : w + 's'}`;
function deckRange() {
  return slides.length ? `The deck has ${plural(slides.length, 'slide')}, valid indices 0-${slides.length - 1} (call getSlides to list them).` : 'The deck has no slides yet; call createPresentation or addSlide first.';
}
function toNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && v.trim() !== '') { const n = Number(v.trim()); return Number.isFinite(n) ? n : NaN; }
  return NaN;
}
function toIndex(v, name, example) {
  if (v === undefined || v === null || v === '') bad(`${name} is required: the 0-based slide index (the first slide is 0). ${deckRange()}`);
  const n = toNum(v);
  if (!Number.isInteger(n)) bad(`${name} must be an integer slide index (0-based), got ${JSON.stringify(v)}. ${deckRange()}`);
  if (n < 0 || n >= slides.length) bad(`${name} ${n} is out of range. ${deckRange()}`);
  return n;
}
function toInsertIndex(v) {
  if (v === undefined || v === null || v === '') return slides.length;
  const n = toNum(v);
  if (!Number.isInteger(n) || n < 0 || n > slides.length) bad(`index must be an integer between 0 and ${slides.length} (0 = insert first, ${slides.length} = append at the end), got ${JSON.stringify(v)}.`);
  return n;
}
function asText(v, name) {
  if (v === undefined) return undefined;
  if (v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v) && v.every((x) => typeof x === 'string' || typeof x === 'number')) return v.join(' ');
  bad(`${name} must be a string, got ${Array.isArray(v) ? 'an array' : typeof v}.`);
}
function asMarkdown(v, name) {
  if (v === undefined) return undefined;
  if (v === null) return '';
  if (Array.isArray(v)) {
    return v.map((x) => {
      if (isObj(x)) x = pick(x, ['text', 'title', 'label', 'content', 'value']);
      if (typeof x !== 'string' && typeof x !== 'number') bad(`${name} array items must be strings (one bullet each), e.g. ["First point","Second point"].`);
      const s = String(x);
      return /^\s*([-*+•]|\d+[.)])\s/.test(s) || /^\s*#/.test(s) ? s : '- ' + s;
    }).join('\n');
  }
  return asText(v, name);
}
function normTheme(v) {
  if (typeof v !== 'string') bad(`theme must be one of: ${THEME_NAMES.join(', ')}.`);
  const k = v.trim().toLowerCase().replace(/\s*theme$/, '');
  const alias = { default: 'light', white: 'light', night: 'dark', black: 'dark', navy: 'blue', cream: 'warm', beige: 'warm' };
  const t = themes[k] ? k : alias[k];
  if (!t) bad(`unknown theme "${v}". Use one of: light (white), dark (charcoal), blue (deep navy), green (pale green), midnight (violet-black), warm (cream).`);
  return t;
}
function normRatio(v) {
  if (typeof v !== 'string') bad(`aspectRatio must be one of: ${RATIO_NAMES.join(', ')}.`);
  const k = v.trim().toLowerCase().replace(/[x/\s]/g, ':').replace(/::+/g, ':');
  if (RATIOS[k]) return k;
  const alias = { widescreen: '16:9', wide: '16:9', hd: '16:9', standard: '4:3', classic: '4:3', square: '1:1', portrait: '9:16', vertical: '9:16', phone: '9:16', mobile: '9:16' };
  const r = alias[v.trim().toLowerCase()];
  if (!r) bad(`unknown aspect ratio "${v}". Use one of: ${RATIO_NAMES.join(', ')}.`);
  return r;
}
const LAYOUT_ALIASES = {
  'two-columns': 'two-column', twocolumn: 'two-column', 'two-col': 'two-column', '2-column': 'two-column', '2-columns': 'two-column', '2col': 'two-column', columns: 'two-column', split: 'two-column', comparison: 'two-column',
  imagetext: 'image-text', 'image-and-text': 'image-text', 'image-with-text': 'image-text', 'text-image': 'image-text', 'picture-text': 'image-text', 'image-left': 'image-text', 'image-right': 'image-text',
  bullets: 'content', bullet: 'content', text: 'content', body: 'content', list: 'content', default: 'content', standard: 'content', 'bullet-points': 'content',
  cover: 'title', 'title-slide': 'title', titleslide: 'title', intro: 'title',
  divider: 'section', 'section-header': 'section', 'section-divider': 'section', sectionheader: 'section', chapter: 'section',
  img: 'image', picture: 'image', photo: 'image', figure: 'image', 'full-image': 'image',
  html: 'embed', svg: 'embed', diagram: 'embed', custom: 'embed', empty: 'blank', raw: 'blank',
  chart: 'chart', graph: 'chart', plot: 'chart', table: 'table', matrix: 'table', grid: 'table',
};
function normLayout(v, allowSpecial) {
  if (typeof v !== 'string') bad(`layout must be one of: ${LAYOUTS.join(', ')}.`);
  const k = v.trim().toLowerCase().replace(/[\s_+&]+/g, '-');
  const l = LAYOUTS.includes(k) ? k : LAYOUT_ALIASES[k];
  if (!l) bad(`unknown layout "${v}". Use one of: ${LAYOUTS.join(', ')} (for charts call addChart, for tables addTable).`);
  if ((l === 'chart' || l === 'table') && !allowSpecial) bad(`layout "${l}" is not a slide layout: call ${l === 'chart' ? 'addChart' : 'addTable'} instead.`);
  return l;
}
const FIELD_ALIASES = {
  title: ['title', 'heading', 'headline', 'name'],
  subtitle: ['subtitle', 'subheading', 'tagline', 'sub_title', 'subTitle'],
  body: ['body', 'text', 'bullets', 'bulletPoints', 'bullet_points', 'points', 'items', 'list', 'markdown', 'description', 'paragraph'],
  left: ['left', 'leftColumn', 'left_column', 'column1', 'col1', 'leftText', 'left_text'],
  right: ['right', 'rightColumn', 'right_column', 'column2', 'col2', 'rightText', 'right_text'],
  imageUrl: ['imageUrl', 'imageURL', 'image_url', 'image', 'img', 'imageSrc', 'src', 'url', 'picture', 'photo'],
  caption: ['caption', 'imageCaption', 'image_caption', 'alt'],
  html: ['html', 'svg', 'markup', 'embed'],
  imagePosition: ['imagePosition', 'image_position', 'position', 'imageSide', 'image_side', 'side'],
  imageFit: ['imageFit', 'image_fit', 'fit', 'objectFit'],
};
const MD_FIELDS = new Set(['body', 'left', 'right']);
const LAYOUT_FIELDS = {
  title: ['title', 'subtitle'], section: ['title', 'subtitle'], content: ['title', 'body'], 'two-column': ['title', 'left', 'right'],
  image: ['title', 'imageUrl', 'caption'], 'image-text': ['title', 'imageUrl', 'body', 'imagePosition', 'imageFit'], embed: ['title', 'html', 'caption'], blank: ['html'],
};
const KNOWN_KEYS = new Set([].concat(...Object.values(FIELD_ALIASES), ['layout', 'content', 'index', 'notes', 'speakerNotes', 'speaker_notes', 'note', 'type', 'data', 'options', 'headers', 'rows', 'bodyPosition']));
// Read the content fields of a slide spec. Fields may sit in spec.content (preferred) or directly on the spec.
function readFields(spec, layoutHint) {
  const fields = {}, warnings = [];
  let inner = spec.content;
  if (typeof inner === 'string') {
    const f = layoutHint === 'title' || layoutHint === 'section' ? 'title' : layoutHint === 'embed' || layoutHint === 'blank' ? 'html' : 'body';
    inner = { [f]: inner };
  } else if (Array.isArray(inner)) inner = { body: inner };
  else if (!isObj(inner)) inner = {};
  for (const f of Object.keys(FIELD_ALIASES)) {
    let v = pick(inner, FIELD_ALIASES[f]);
    if (v === undefined) v = pick(spec, FIELD_ALIASES[f]);
    if (v === undefined) continue;
    if (MD_FIELDS.has(f)) v = asMarkdown(v, f); else v = asText(v, f);
    if (f === 'imagePosition') {
      const p = { above: 'top', over: 'top', below: 'bottom', under: 'bottom', l: 'left', r: 'right' }[String(v).toLowerCase().trim()] || String(v).toLowerCase().trim();
      if (v !== '' && !['left', 'right', 'top', 'bottom'].includes(p)) bad(`imagePosition must be left, right, top or bottom, got "${v}".`);
      v = p;
    }
    if (f === 'imageFit') {
      const p = { fill: 'cover', crop: 'cover', fit: 'contain', scale: 'contain' }[String(v).toLowerCase().trim()] || String(v).toLowerCase().trim();
      if (v !== '' && !['cover', 'contain'].includes(p)) bad(`imageFit must be cover or contain, got "${v}".`);
      v = p;
    }
    fields[f] = v;
  }
  if (isObj(spec.content)) {
    const unknown = Object.keys(spec.content).filter((k) => !KNOWN_KEYS.has(k));
    if (unknown.length) warnings.push(`ignored unknown content field(s): ${unknown.join(', ')}`);
  }
  return { fields, warnings };
}
function inferLayout(spec) {
  const has = (...ks) => ks.some((k) => pick(spec, [k]) !== undefined || (isObj(spec.content) && pick(spec.content, [k]) !== undefined));
  if (has('headers', 'rows') ) return 'table';
  if (has('labels', 'datasets', 'series') || (has('data') && has('type'))) return 'chart';
  if (has('left', 'right')) return 'two-column';
  const img = has('imageUrl', 'image', 'img', 'src'), body = has('body', 'bullets', 'text', 'points');
  if (img && body) return 'image-text';
  if (img) return 'image';
  if (has('html', 'svg')) return 'embed';
  if (body) return 'content';
  if (has('subtitle')) return 'title';
  if (has('title', 'heading', 'headline')) return 'content';
  return null;
}
function notesOf(spec) {
  const v = pick(spec, ['notes', 'speakerNotes', 'speaker_notes', 'note']);
  return v === undefined ? undefined : asText(v, 'notes');
}

// ---- charts ----
function chartHelp(msg) { return `${msg}. Expected data: {"labels":["A","B"],"datasets":[{"label":"Series","values":[1,2]}]} with one number per label.`; }
function cellNum(x, where) {
  if (x === null || x === undefined || x === '') return null;
  if (isObj(x)) x = pick(x, ['y', 'value', 'v']);
  const n = typeof x === 'string' ? parseFloat(x.replace(/[,%$€£\s]/g, '')) : x;
  if (typeof n !== 'number' || !Number.isFinite(n)) bad(chartHelp(`${where} = ${JSON.stringify(x)} is not a number`));
  if (Math.abs(n) > 1e12) bad(chartHelp(`${where} = ${n} is too large to chart (limit 1e12)`));
  return n;
}
function normChartType(v, warnings) {
  if (typeof v !== 'string') bad('type must be one of: line, bar, pie.');
  const k = v.toLowerCase().replace(/[\s_-]+/g, '');
  const map = {
    bar: ['bar'], column: ['bar'], columns: ['bar'], barchart: ['bar'], columnchart: ['bar'], histogram: ['bar'], verticalbar: ['bar'], grouped: ['bar'], groupedbar: ['bar'],
    horizontalbar: ['bar', 'horizontal'], barh: ['bar', 'horizontal'], hbar: ['bar', 'horizontal'], stackedbar: ['bar', { stacked: true }], stackedcolumn: ['bar', { stacked: true }],
    line: ['line'], linechart: ['line'], spline: ['line'], trend: ['line'], area: ['line', { area: true }], areachart: ['line', { area: true }],
    pie: ['pie'], piechart: ['pie'], doughnut: ['pie', { donut: true }], donut: ['pie', { donut: true }], donutchart: ['pie', { donut: true }], ring: ['pie', { donut: true }],
  };
  const m = map[k];
  if (!m) bad(`unknown chart type "${v}". Use line, bar or pie (doughnut = pie with options.donut:true).`);
  if (m[1] === 'horizontal') { warnings.push('horizontal bars are not supported; drew vertical bars'); return { type: m[0], opts: {} }; }
  return { type: m[0], opts: m[1] || {} };
}
function parseChartData(D, a, warnings) {
  if (typeof D === 'string') { try { D = JSON.parse(D); } catch (e) { bad(chartHelp('data is a string that is not valid JSON')); } }
  let labels = pick(a, ['labels', 'categories', 'xLabels']);
  let datasets;
  const isNumLike = (x) => x === null || typeof x === 'number' || (typeof x === 'string' && x.trim() !== '' && Number.isFinite(parseFloat(x)));
  if (Array.isArray(D)) {
    if (D.length && D.every(isNumLike)) datasets = [{ values: D }];
    else if (D.length && D.every((x) => Array.isArray(x) && x.length >= 2)) { labels = D.map((x) => x[0]); datasets = [{ values: D.map((x) => x[1]) }]; }
    else if (D.length && D.every(isObj)) {
      if (D.some((x) => Array.isArray(pick(x, ['values', 'data', 'y', 'points'])))) datasets = D;
      else { labels = D.map((x) => pick(x, ['label', 'name', 'x', 'category', 'key'])); datasets = [{ values: D.map((x) => pick(x, ['value', 'y', 'count', 'v', 'amount'])) }]; }
    }
  } else if (isObj(D)) {
    labels = pick(D, ['labels', 'categories', 'x', 'xAxis', 'xs']) !== undefined ? pick(D, ['labels', 'categories', 'x', 'xAxis', 'xs']) : labels;
    const ds = pick(D, ['datasets', 'series', 'dataSets', 'lines', 'bars']);
    if (ds !== undefined) datasets = Array.isArray(ds) ? ds : isObj(ds) ? Object.keys(ds).map((k) => ({ label: k, values: ds[k] })) : undefined;
    else {
      const v = pick(D, ['values', 'data', 'y', 'counts']);
      if (v !== undefined) datasets = Array.isArray(v) && v.length && Array.isArray(v[0]) ? v.map((row) => ({ values: row })) : [{ label: pick(D, ['label', 'name', 'series', 'title']), values: v }];
      else {
        const keys = Object.keys(D).filter((k) => !['labels', 'categories', 'type', 'title'].includes(k));
        if (keys.length && keys.every((k) => isNumLike(D[k]))) { labels = keys; datasets = [{ values: keys.map((k) => D[k]) }]; }
        else if (keys.length && keys.every((k) => Array.isArray(D[k]))) datasets = keys.map((k) => ({ label: k, values: D[k] }));
      }
    }
  }
  if (!Array.isArray(datasets) || !datasets.length) bad(chartHelp('could not find the data series (datasets)'));
  datasets = datasets.map((d, i) => {
    if (Array.isArray(d)) d = { values: d };
    if (!isObj(d)) bad(chartHelp(`datasets[${i}] must be an object like {"label":"Series","values":[1,2]}`));
    let vals = pick(d, ['values', 'data', 'y', 'points', 'counts', 'scores']);
    if (typeof vals === 'string') vals = vals.split(/[,;\s]+/).filter(Boolean);
    if (!Array.isArray(vals)) bad(chartHelp(`datasets[${i}] has no values array (use "values", or "data" as in Chart.js)`));
    const lab = pick(d, ['label', 'name', 'title', 'series', 'legend']);
    return { label: lab === undefined ? '' : String(lab), values: vals.map((x, j) => cellNum(x, `datasets[${i}].values[${j}]`)), style: d.style === 'dashed' || d.dashed === true ? 'dashed' : undefined };
  });
  const maxLen = Math.max(...datasets.map((d) => d.values.length));
  if (!maxLen) bad(chartHelp('the datasets contain no values'));
  if (maxLen > 60) bad(chartHelp(`too many points (${maxLen}); a chart slide holds at most 60`));
  if (labels === undefined || labels === null) { labels = Array.from({ length: maxLen }, (_, i) => String(i + 1)); warnings.push('no labels given; numbered the points 1..' + maxLen); }
  else if (typeof labels === 'string') labels = labels.split(/\s*[,;|]\s*/);
  if (!Array.isArray(labels)) bad(chartHelp('labels must be an array of strings'));
  labels = labels.map((l) => (l == null ? '' : String(l)));
  if (labels.length < maxLen) { warnings.push(`only ${labels.length} labels for ${maxLen} values; extra points were numbered`); for (let i = labels.length; i < maxLen; i++) labels.push(String(i + 1)); }
  datasets.forEach((d, i) => {
    if (d.values.length < labels.length) { if (d.values.length) warnings.push(`datasets[${i}] has ${d.values.length} values for ${labels.length} labels; the rest are blank`); while (d.values.length < labels.length) d.values.push(null); }
    if (!d.label && datasets.length > 1) d.label = 'Series ' + (i + 1);
  });
  return { labels, datasets };
}
function normChartOptions(o, warnings) {
  const out = {};
  if (o == null) return out;
  if (typeof o === 'string') { try { o = JSON.parse(o); } catch (e) { bad('options must be an object, e.g. {"yMin":0,"showValues":true}.'); } }
  if (!isObj(o)) bad('options must be an object, e.g. {"yMin":0,"showValues":true}.');
  const num = (k, v) => { const n = toNum(v); if (Number.isFinite(n) && Math.abs(n) <= 1e12) out[k] = n; else warnings.push(`option ${k} must be a number below 1e12; ignored`); };
  const bool = (k, v) => { out[k] = v === true || v === 'true' || v === 1; };
  const sc = isObj(o.scales) && isObj(o.scales.y) ? o.scales.y : {};
  [['yMin', pick(o, ['yMin', 'ymin', 'min']) ?? sc.min], ['yMax', pick(o, ['yMax', 'ymax', 'max']) ?? sc.max]].forEach(([k, v]) => { if (v !== undefined && v !== null) num(k, v); });
  const suffix = pick(o, ['ySuffix', 'suffix', 'unit']); if (suffix !== undefined) out.ySuffix = String(suffix);
  const yl = pick(o, ['yLabel', 'yTitle', 'yAxisLabel']); if (yl !== undefined) out.yLabel = String(yl);
  const xl = pick(o, ['xLabel', 'xTitle', 'xAxisLabel']); if (xl !== undefined) out.xLabel = String(xl);
  [['showValues', pick(o, ['showValues', 'dataLabels', 'showLabels'])], ['showLegend', pick(o, ['showLegend', 'legend']) ?? (isObj(o.plugins) && isObj(o.plugins.legend) ? o.plugins.legend.display : undefined)],
    ['stacked', pick(o, ['stacked']) ?? sc.stacked], ['area', pick(o, ['area', 'fill'])], ['donut', pick(o, ['donut', 'doughnut'])]].forEach(([k, v]) => { if (v !== undefined && v !== null && typeof v !== 'object') bool(k, v); });
  let lp = pick(o, ['legendPosition', 'legendPos']) ?? (isObj(o.plugins) && isObj(o.plugins.legend) ? o.plugins.legend.position : undefined);
  if (typeof lp === 'string') { lp = lp.toLowerCase(); if (['top', 'bottom', 'right'].includes(lp)) out.legendPosition = lp; else warnings.push('legendPosition must be top, bottom or right; ignored'); }
  if (Array.isArray(o.annotations)) {
    out.annotations = o.annotations.filter((a) => isObj(a) && a.text != null && Number.isFinite(toNum(a.x)) && Number.isFinite(toNum(a.y))).map((a) => Object.assign({}, a, { x: toNum(a.x), y: toNum(a.y), text: String(a.text) }));
    if (out.annotations.length !== o.annotations.length) warnings.push('some annotations need {x, y, text} and were ignored');
  }
  return out;
}
function normChart(a) {
  const warnings = [];
  let tinfo = { type: 'bar', opts: {} };
  const rawType = pick(a, ['type', 'chartType', 'chart_type', 'kind']);
  if (rawType === undefined) warnings.push('no type given; drew a bar chart'); else tinfo = normChartType(rawType, warnings);
  let D = pick(a, ['data', 'chartData', 'chart_data']);
  if (D === undefined) D = pick(a, ['datasets', 'series']) !== undefined ? a : pick(a, ['values']) !== undefined ? { values: a.values } : undefined;
  if (D === undefined) bad(chartHelp('data is required'));
  const data = parseChartData(D, a, warnings);
  const options = Object.assign({}, tinfo.opts, normChartOptions(a.options, warnings));
  if (tinfo.type === 'pie') {
    if (data.datasets.length > 1) warnings.push('pie charts use only the first dataset');
    if (data.datasets[0].values.some((v) => v != null && v < 0)) bad(chartHelp('pie values must not be negative'));
    if (!data.datasets[0].values.some((v) => v > 0)) bad(chartHelp('pie values are all zero'));
  }
  return { type: tinfo.type, data, options, warnings };
}

// ---- tables ----
function splitTextTable(t) {
  const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).filter((l) => !/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l));
  if (lines.some((l) => l.includes('|'))) return lines.map((l) => l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
  return parseCsv(t);
}
function normTable(a) {
  const warnings = [];
  let headers = pick(a, ['headers', 'columns', 'header', 'cols', 'head']);
  let rows = pick(a, ['rows', 'data', 'values', 'cells', 'records', 'table']);
  if (typeof rows === 'string') { const t = splitTextTable(rows); if (headers === undefined && t.length) headers = t.shift(); rows = t; }
  if (typeof headers === 'string') headers = splitTextTable(headers)[0] || [];
  if (rows === undefined || rows === null) bad('rows is required: an array of rows, each an array of cell strings.');
  if (!Array.isArray(rows)) bad('rows must be an array of rows, each an array of cell strings.');
  if (headers !== undefined && !Array.isArray(headers)) bad('headers must be an array of column titles.');
  if (rows.length && rows.every((r) => !Array.isArray(r) && !isObj(r))) rows = headers && rows.length === headers.length ? [rows] : rows.map((r) => [r]);
  let keys = null;
  if (rows.length && rows.every(isObj)) {
    if (headers && headers.length && headers.every((h) => typeof h === 'string')) keys = headers.slice();
    else { keys = []; rows.forEach((r) => Object.keys(r).forEach((k) => { if (!keys.includes(k)) keys.push(k); })); headers = keys.slice(); }
    rows = rows.map((r) => keys.map((k) => { const hit = Object.keys(r).find((rk) => rk.toLowerCase() === String(k).toLowerCase()); return hit === undefined ? '' : r[hit]; }));
  } else if (rows.some(isObj)) bad('rows must be all arrays or all objects, not a mix.');
  if (headers === undefined) {
    if (!rows.length) bad('headers is required: an array of column titles, e.g. ["Model","BLEU"].');
    headers = rows.shift();
    warnings.push('no headers given; used the first row as the header row');
  }
  headers = headers.map((h) => (isObj(h) ? pick(h, ['label', 'title', 'name', 'header', 'key', 'text']) : h)).map((h) => (h == null ? '' : String(h)));
  if (!headers.length) bad('headers must contain at least one column title.');
  if (!rows.length) bad('rows must contain at least one row.');
  if (headers.length > 12 || rows.length > 40) bad(`a table slide holds at most 12 columns and 40 rows (got ${headers.length} x ${rows.length}); split it into several slides.`);
  let padded = 0, cut = 0;
  rows = rows.map((r) => {
    if (!Array.isArray(r)) bad('every row must be an array of cells.');
    r = r.map((c) => { if (isObj(c) || Array.isArray(c)) bad('table cells must be strings or numbers.'); return c == null ? '' : String(c); });
    if (r.length < headers.length) { padded++; while (r.length < headers.length) r.push(''); }
    else if (r.length > headers.length) { cut++; r = r.slice(0, headers.length); }
    return r;
  });
  if (padded) warnings.push(`${plural(padded, 'row')} had fewer cells than headers and ${padded === 1 ? 'was' : 'were'} padded with blanks`);
  if (cut) warnings.push(`${plural(cut, 'row')} had more cells than headers; the extra cells were dropped`);
  if (rows.length > 10) warnings.push(`${rows.length} rows is dense; consider splitting the table across slides`);
  const out = { headers, rows, warnings };
  const body = pick(a, ['body', 'text', 'description']);
  if (body !== undefined) out.body = asMarkdown(body, 'body');
  const bp = pick(a, ['bodyPosition', 'body_position']);
  if (bp !== undefined) { const p = String(bp).toLowerCase(); if (p === 'side' || p === 'above') out.bodyPosition = p; else if (p === 'top' || p === 'below' || p === 'bottom') out.bodyPosition = 'above'; else bad('bodyPosition must be "side" or "above".'); }
  return out;
}

// ---- slide specs ----
function chartSlide(ch, spec) {
  return { layout: 'embed', content: { title: asText(pick(spec, ['title', 'heading']), 'title') || '', caption: asText(pick(spec, ['caption']), 'caption') || '' }, _chart: { type: ch.type, data: ch.data, options: ch.options } };
}
function tableSlide(t, spec) {
  const o = { headers: t.headers, rows: t.rows, bodyPosition: t.bodyPosition || 'side' };
  if (t.body) o.body = t.body;
  return { layout: 'embed', content: { title: asText(pick(spec, ['title', 'heading']), 'title') || '', caption: asText(pick(spec, ['caption']), 'caption') || '' }, _table: o };
}
// Build a slide from an addSlide-like spec. Returns {slide, warnings}.
function specToSlide(spec, allowSpecial) {
  spec = argsOf(spec);
  const rawLayout = pick(spec, ['layout', 'kind']);
  let layout = rawLayout === undefined ? (allowSpecial ? inferLayout(spec) : undefined) : normLayout(rawLayout, allowSpecial);
  if (!layout) bad(`layout is required (and no content fields were given to infer it from). Use one of: ${LAYOUTS.join(', ')}.`);
  const merged = isObj(spec.content) ? Object.assign({}, spec.content, spec) : spec;
  if (layout === 'chart') { const ch = normChart(merged); const slide = chartSlide(ch, merged); const n = notesOf(spec); if (n) slide.notes = n; return { slide, warnings: ch.warnings }; }
  if (layout === 'table') { const t = normTable(merged); const slide = tableSlide(t, merged); const n = notesOf(spec); if (n) slide.notes = n; return { slide, warnings: t.warnings }; }
  const { fields, warnings } = readFields(spec, layout);
  const allowed = LAYOUT_FIELDS[layout];
  Object.keys(fields).forEach((f) => { if (!allowed.includes(f) && fields[f] !== '') warnings.push(`'${f}' is not shown by layout '${layout}' (it uses: ${allowed.join(', ')})`); });
  const hasMain = allowed.some((f) => fields[f] && String(fields[f]).trim());
  if (!hasMain) warnings.push(`the ${layout} slide has no content yet (${allowed.join(', ')})`);
  if ((layout === 'image' || layout === 'image-text') && !fields.imageUrl) warnings.push('no imageUrl given; the slide shows an image placeholder');
  if (fields.imageUrl && !IMG_OK.test(fields.imageUrl.trim())) warnings.push('imageUrl does not look like an image URL or file path (https URL, data: URI, or a path ending in .png/.jpg/.svg); the slide shows an image placeholder');
  const slide = { layout, content: fields };
  const n = notesOf(spec);
  if (n) slide.notes = n;
  return { slide, warnings };
}
function overflowNote(i) {
  const m = measureSlide(i);
  if (m.clipped) return 'WARNING: the text on this slide is too long and is still clipped after auto-shrinking; shorten it or split it into two slides.';
  if (m.shrunk) return 'Note: the text was auto-shrunk to fit; consider splitting it into two slides for readability.';
  return '';
}

// =====================================================================
// 9. MUP functions
// =====================================================================
const ok = (text, data) => ({ content: [{ type: 'text', text }].concat(data ? [{ type: 'data', data }] : []), isError: false });
const fail = (text) => ({ content: [{ type: 'text', text: 'Error: ' + text }], isError: true });
function badState(msg) { const e = new UserError(msg); e.plain = true; throw e; }
function reg(name, example, handler) {
  mup.registerFunction(name, async (rawArgs, source) => {
    const ai = source !== 'user';
    try {
      return await handler(argsOf(rawArgs), ai);
    } catch (e) {
      if (e instanceof UserError) return fail(e.plain || !example ? e.message : `${e.message} Example: ${example}`);
      console.warn('slides: unexpected failure in ' + name, e);
      return fail(`${name} could not be completed because of an unexpected problem; the deck was left as it was. Check the arguments against the schema. Example: ${example}`);
    }
  });
}
function warnTail(list) { return list && list.length ? ' Notes: ' + list.join('; ') + '.' : ''; }
// Apply a model-driven change: select, highlight, re-render, persist.
function aiCommit(ai, select, label) {
  flushUserEdit();
  if (select != null && slides.length) { currentIndex = Math.max(0, Math.min(select, slides.length - 1)); if (ai) startFlash(currentIndex); }
  render();
  if (readingMode) renderReadingSlide();
  scheduleSave();
  if (ai && label) setStatus(label, { ai: true });
}
function slideText(s) {
  if (s._chart) return `${s._chart.type} chart; labels: ${s._chart.data.labels.join(', ')}; ` + s._chart.data.datasets.map((d) => `${d.label || 'values'}: ${d.values.join(', ')}`).join('; ');
  if (s._table) return `table; ${s._table.headers.join(' | ')} || ` + s._table.rows.map((r) => r.join(' | ')).join(' // ');
  const c = s.content || {};
  return ['title', 'subtitle', 'body', 'left', 'right', 'caption'].map((k) => plain(c[k])).filter(Boolean).join(' / ');
}
function slideSummary(i) {
  const s = slides[i];
  return `slide index ${i} (${i + 1} of ${slides.length}) [${kindLabel(s)}] "${slideTitle(s)}"`;
}
function order() { return slides.map((s, i) => `${i}:"${clip(slideTitle(s), 30)}"`).join(', '); }
function slideData(s, i, full) {
  const c = {};
  Object.keys(s.content || {}).forEach((k) => { const v = s.content[k]; if (v !== '' && v != null) c[k] = typeof v === 'string' && v.length > (full ? 8000 : 1500) ? v.slice(0, full ? 8000 : 1500) + `...(${v.length} chars)` : v; });
  const d = { index: i, layout: s.layout, kind: kindOf(s), title: slideTitle(s), content: c };
  if (s._chart) d.chart = JSON.parse(JSON.stringify(s._chart));
  if (s._table) d.table = JSON.parse(JSON.stringify(s._table));
  if (s.notes) d.notes = s.notes;
  return d;
}

reg('createPresentation', '{"title":"My paper","subtitle":"Authors, 2026","theme":"dark","slides":[{"layout":"content","title":"Method","body":"- Step one\\n- Step two"}]}', (a, ai) => {
  const title = asText(pick(a, ['title', 'name', 'deckTitle']), 'title');
  if (!title || !title.trim()) bad('title is required: a non-empty string for the title slide.');
  const subtitle = asText(pick(a, ['subtitle', 'tagline']), 'subtitle') || '';
  const th = pick(a, ['theme']) !== undefined ? normTheme(pick(a, ['theme'])) : 'light';
  const ar = pick(a, ['aspectRatio', 'aspect_ratio', 'ratio', 'aspect']) !== undefined ? normRatio(pick(a, ['aspectRatio', 'aspect_ratio', 'ratio', 'aspect'])) : '16:9';
  let specs = pick(a, ['slides', 'pages']);
  if (typeof specs === 'string') { try { specs = JSON.parse(specs); } catch (e) { bad('slides must be an array of slide objects.'); } }
  if (specs !== undefined && !Array.isArray(specs)) bad('slides must be an array of slide objects, e.g. [{"layout":"content","title":"Method","body":"- a\\n- b"}].');
  const built = [], warnings = [];
  (specs || []).forEach((sp, i) => {
    try { const r = specToSlide(sp, true); built.push(r.slide); r.warnings.forEach((w) => warnings.push(`slides[${i}]: ${w}`)); }
    catch (e) { if (e instanceof UserError) { e.message = `slides[${i}]: ${e.message}`; } throw e; }
  });
  flushUserEdit();
  presentationTitle = title.trim(); theme = th; aspectRatio = ar;
  const first = { layout: 'title', content: { title: title.trim(), subtitle } };
  const nt = notesOf(a); if (nt) first.notes = nt;
  slides = [first].concat(built);
  aiCommit(ai, 0, `建立了簡報「${clip(title, 30)}」`);
  const over = slides.map((_, i) => i).filter((i) => measureSlide(i).clipped);
  return ok(`Created presentation "${presentationTitle}" with ${plural(slides.length, 'slide')} (theme ${theme}, ${aspectRatio}). Slides: ${order()}.${over.length ? ` WARNING: text is clipped on slide index ${over.join(', ')}; shorten it.` : ''}${warnTail(warnings)}`, { slideCount: slides.length, theme, aspectRatio });
});

reg('addSlide', '{"layout":"content","content":{"title":"Key results","body":"- BLEU 28.4\\n- 10x cheaper"}}', (a, ai) => {
  const { slide, warnings } = specToSlide(a, true);
  const at = toInsertIndex(a.index);
  flushUserEdit();
  slides.splice(at, 0, slide);
  aiCommit(ai, at, `新增了第 ${at + 1} 頁（${kindZh(slide)}）`);
  const o = overflowNote(at);
  return ok(`Added ${kindLabel(slide)} slide at index ${at}${at === slides.length - 1 ? ' (end)' : ''}. Deck: ${plural(slides.length, 'slide')}, now showing index ${currentIndex}.${o ? ' ' + o : ''}${warnTail(warnings)}`, { index: at, slideCount: slides.length });
});

reg('updateSlide', '{"index":2,"content":{"body":"- New point"}}', (a, ai) => {
  const i = toIndex(pick(a, ['index', 'slide', 'slideIndex', 'position']), 'index', '{"index":2,"content":{"title":"New title"}}');
  const s = slides[i];
  const special = s._chart || s._table;
  const rawLayout = pick(a, ['layout']);
  const warnings = [];
  const changed = [];
  let newLayout;
  if (rawLayout !== undefined) {
    newLayout = normLayout(rawLayout, false);
    if (special) bad(`slide index ${i} is a ${s._chart ? 'chart' : 'table'}; its layout cannot be changed. Use ${s._chart ? 'updateChart' : 'updateTable'} to change it, or removeSlide and addSlide.`);
  }
  const { fields, warnings: w0 } = readFields(a, newLayout || s.layout);
  warnings.push(...w0);
  const notes = notesOf(a);
  if (special) {
    ['html', 'body', 'left', 'right', 'subtitle', 'imageUrl', 'imagePosition', 'imageFit'].forEach((f) => { if (fields[f] !== undefined) { warnings.push(`'${f}' ignored: this is a ${s._chart ? 'chart' : 'table'} slide (use ${s._chart ? 'updateChart' : 'updateTable'}; updateSlide only changes its title, caption and notes)`); delete fields[f]; } });
  }
  if (!Object.keys(fields).length && newLayout === undefined && notes === undefined && special && warnings.length) bad(`${warnings.join('; ')}.`);
  if (!Object.keys(fields).length && newLayout === undefined && notes === undefined) bad(`nothing to change: pass content fields (title, body, left, right, subtitle, imageUrl, caption, html, imagePosition, imageFit), layout or notes. Slide index ${i} is a ${kindLabel(s)} slide.`);
  if (newLayout && newLayout !== s.layout) { s.layout = newLayout; changed.push(`layout -> ${newLayout}`); }
  Object.keys(fields).forEach((f) => { s.content[f] = fields[f]; changed.push(f); });
  if (notes !== undefined) { s.notes = notes; changed.push('notes'); }
  if (!special) {
    const allowed = LAYOUT_FIELDS[s.layout];
    Object.keys(fields).forEach((f) => { if (!allowed.includes(f) && fields[f] !== '') warnings.push(`'${f}' is stored but not shown by layout '${s.layout}' (it uses: ${allowed.join(', ')})`); });
  }
  aiCommit(ai, i, `修改了第 ${i + 1} 頁`);
  const o = overflowNote(i);
  return ok(`Updated ${slideSummary(i)}: ${changed.join(', ')}.${o ? ' ' + o : ''}${warnTail(warnings)}`, { index: i, changed });
});

reg('removeSlide', '{"index":3}', (a, ai) => {
  const i = toIndex(pick(a, ['index', 'slide', 'slideIndex']), 'index', '{"index":3}');
  const s = slides[i], title = slideTitle(s);
  flushUserEdit();
  slides.splice(i, 1);
  const sel = slides.length ? Math.min(i, slides.length - 1) : 0;
  aiCommit(ai, sel, `刪除了第 ${i + 1} 頁`);
  return ok(`Removed slide index ${i} "${title}" (${kindLabel(s)}). ${slides.length ? `${plural(slides.length, 'slide')} remain; later slides shifted down by one. Now showing index ${currentIndex}.` : 'The deck is now empty.'}`, { slideCount: slides.length, currentIndex });
});

reg('moveSlide', '{"from":4,"to":1}', (a, ai) => {
  const from = toIndex(pick(a, ['from', 'fromIndex', 'index', 'source', 'oldIndex', 'start']), 'from', '{"from":4,"to":1}');
  const to = toIndex(pick(a, ['to', 'toIndex', 'target', 'newIndex', 'position', 'destination', 'end']), 'to', '{"from":4,"to":1}');
  if (from === to) return ok(`Slide index ${from} is already at index ${to}; nothing moved. Order: ${order()}.`);
  flushUserEdit();
  const [s] = slides.splice(from, 1);
  slides.splice(to, 0, s);
  aiCommit(ai, to, `把第 ${from + 1} 頁移到第 ${to + 1} 頁`);
  return ok(`Moved "${slideTitle(s)}" from index ${from} to index ${to}. New order: ${order()}.`, { from, to });
});

reg('getSlides', '{}', () => {
  if (!slides.length) return ok('The deck is empty (0 slides). Call createPresentation({title}) or addSlide to start.', { slideCount: 0 });
  const lines = slides.map((s, i) => `[${i}] ${kindLabel(s)}${s.notes ? ' (notes)' : ''}: ${slideTitle(s)}${s.layout === 'content' && s.content.body ? ' | ' + clip(plain(s.content.body), 60) : ''}`);
  const head = `"${presentationTitle || 'Untitled'}": ${plural(slides.length, 'slide')}, theme ${theme}, ${aspectRatio}. Mode: ${readingMode ? `reading (slide index ${readingIndex})` : 'editor'}. Selected slide index: ${currentIndex}.`;
  return ok(`${head}\n${lines.join('\n')}`, { title: presentationTitle, theme, aspectRatio, currentIndex, mode: readingMode ? 'reading' : 'editor', slideCount: slides.length, slides: slides.map((s, i) => slideData(s, i, false)) });
});

reg('getSlide', '{"index":2}', (a) => {
  const raw = pick(a, ['index', 'slide', 'slideIndex']);
  const i = raw === undefined ? (slides.length ? currentIndex : toIndex(undefined, 'index', '{"index":0}')) : toIndex(raw, 'index', '{"index":2}');
  return ok(`${slideSummary(i)}: ${clip(slideText(slides[i]), 600)}${slides[i].notes ? ` Speaker notes: ${clip(slides[i].notes, 300)}` : ''}`, slideData(slides[i], i, true));
});

reg('goToSlide', '{"index":2}', (a, ai) => {
  const i = toIndex(pick(a, ['index', 'slide', 'slideIndex']), 'index', '{"index":2}');
  if (readingMode) { readingIndex = i; renderReadingSlide(); scheduleState(); return ok(`Reading mode: now on ${slideSummary(i)}.`); }
  flushUserEdit();
  currentIndex = i;
  if (ai) startFlash(i);
  markActiveThumb(); renderCanvas(); renderEditPanel(); scrollThumbIntoView(i); scheduleState();
  renderStatus();
  if (ai) setStatus(`帶你看第 ${i + 1} 頁`, { ai: true });
  return ok(`Showing ${slideSummary(i)}.`, { index: i });
});

reg('duplicateSlide', '{"index":2}', (a, ai) => {
  const i = toIndex(pick(a, ['index', 'slide', 'slideIndex']), 'index', '{"index":2}');
  flushUserEdit();
  slides.splice(i + 1, 0, JSON.parse(JSON.stringify(slides[i])));
  aiCommit(ai, i + 1, `複製了第 ${i + 1} 頁`);
  return ok(`Copied slide index ${i} to a new slide at index ${i + 1}. Deck: ${plural(slides.length, 'slide')}; the copy is selected.`, { index: i + 1, slideCount: slides.length });
});

reg('setSpeakerNotes', '{"index":0,"notes":"Welcome everyone; introduce the paper in one sentence."}', (a, ai) => {
  const i = toIndex(pick(a, ['index', 'slide', 'slideIndex']), 'index', '{"index":0,"notes":"..."}');
  const raw = pick(a, ['notes', 'note', 'text', 'speakerNotes']);
  if (raw === undefined) bad('notes is required: the speaker notes text (an empty string clears them).');
  const notes = asText(raw, 'notes');
  slides[i].notes = notes;
  aiCommit(ai, i, `更新了第 ${i + 1} 頁的講者備註`);
  return ok(notes ? `Set speaker notes (${notes.length} chars) on ${slideSummary(i)}.` : `Cleared the speaker notes of ${slideSummary(i)}.`, { index: i });
});

reg('setTheme', '{"theme":"midnight"}', (a, ai) => {
  const raw = pick(a, ['theme', 'name', 'value']);
  if (raw === undefined) bad(`theme is required: one of ${THEME_NAMES.join(', ')}.`);
  const t = normTheme(raw);
  if (t === theme) return ok(`The theme is already "${t}"; nothing changed.`);
  const from = theme; theme = t;
  aiCommit(ai, slides.length ? currentIndex : null, `主題改為${(themes[t] || {}).label || t}`);
  return ok(`Theme changed from "${from}" to "${t}" for all ${plural(slides.length, 'slide')}${slides.some((s) => s._chart || s._table) ? '; charts and tables were recoloured' : ''}.`, { theme: t });
});

reg('setAspectRatio', '{"aspectRatio":"4:3"}', (a, ai) => {
  const raw = pick(a, ['aspectRatio', 'aspect_ratio', 'ratio', 'aspect', 'value']);
  if (raw === undefined) bad(`aspectRatio is required: one of ${RATIO_NAMES.join(', ')}.`);
  const r = normRatio(raw);
  if (r === aspectRatio) return ok(`The aspect ratio is already ${r}; nothing changed.`);
  const from = aspectRatio; aspectRatio = r;
  aiCommit(ai, slides.length ? currentIndex : null, `比例改為 ${r}`);
  return ok(`Aspect ratio changed from ${from} to ${r} for all ${plural(slides.length, 'slide')}.`, { aspectRatio: r });
});

reg('embedContent', '{"title":"Pipeline","html":"<svg viewBox=\'0 0 800 400\'>...</svg>"}', (a, ai) => {
  const html = asText(pick(a, ['html', 'svg', 'content', 'markup']), 'html');
  if (!html || !html.trim()) bad('html is required: the HTML or SVG markup to show.');
  const warnings = [];
  if (/<script\b/i.test(html)) warnings.push('script tags were removed');
  const slide = { layout: 'embed', content: { title: asText(pick(a, ['title', 'heading']), 'title') || '', html, caption: asText(pick(a, ['caption']), 'caption') || '' } };
  const nt = notesOf(a); if (nt) slide.notes = nt;
  flushUserEdit();
  slides.push(slide);
  aiCommit(ai, slides.length - 1, `新增了第 ${slides.length} 頁（嵌入）`);
  return ok(`Added embed slide at index ${slides.length - 1}. Deck: ${plural(slides.length, 'slide')}.${warnTail(warnings)}`, { index: slides.length - 1, slideCount: slides.length });
});

reg('addTable', '{"title":"Results","headers":["Model","BLEU","Cost"],"rows":[["Base","27.3","low"],["Big","28.4","high"]]}', (a, ai) => {
  const t = normTable(a);
  const slide = tableSlide(t, a);
  const nt = notesOf(a); if (nt) slide.notes = nt;
  flushUserEdit();
  slides.push(slide);
  aiCommit(ai, slides.length - 1, `新增了第 ${slides.length} 頁（表格）`);
  const o = overflowNote(slides.length - 1);
  return ok(`Added table slide at index ${slides.length - 1} (${t.rows.length} rows x ${t.headers.length} columns). Deck: ${plural(slides.length, 'slide')}. Change it later with updateTable.${o ? ' ' + o : ''}${warnTail(t.warnings)}`, { index: slides.length - 1, slideCount: slides.length });
});

reg('updateTable', '{"index":4,"rows":[["Base","27.3"],["Big","28.4"]]}', (a, ai) => {
  const i = toIndex(pick(a, ['index', 'slide', 'slideIndex']), 'index', '{"index":4,"rows":[["Base","27.3"]]}');
  const s = slides[i];
  if (!s._table) {
    const tables = slides.map((x, k) => (x._table ? k : -1)).filter((k) => k >= 0);
    bad(`slide index ${i} is not a table (${kindLabel(s)}). ${tables.length ? 'Table slides are at index ' + tables.join(', ') + '.' : 'There are no table slides; create one with addTable.'}`);
  }
  const touchesData = pick(a, ['headers', 'columns', 'rows', 'data']) !== undefined;
  const warnings = [];
  const changed = [];
  if (touchesData) {
    const t = normTable(Object.assign({}, { headers: s._table.headers }, a));
    s._table.headers = t.headers; s._table.rows = t.rows; warnings.push(...t.warnings); changed.push('headers', 'rows');
    if (t.body !== undefined) { s._table.body = t.body; changed.push('body'); }
    if (t.bodyPosition) { s._table.bodyPosition = t.bodyPosition; changed.push('bodyPosition'); }
  } else {
    const body = pick(a, ['body']); if (body !== undefined) { s._table.body = asMarkdown(body, 'body'); changed.push('body'); }
    const bp = pick(a, ['bodyPosition']); if (bp !== undefined) { const p = String(bp).toLowerCase(); if (p !== 'side' && p !== 'above') bad('bodyPosition must be "side" or "above".'); s._table.bodyPosition = p; changed.push('bodyPosition'); }
  }
  const title = pick(a, ['title']); if (title !== undefined) { s.content.title = asText(title, 'title'); changed.push('title'); }
  const caption = pick(a, ['caption']); if (caption !== undefined) { s.content.caption = asText(caption, 'caption'); changed.push('caption'); }
  if (!changed.length) bad('nothing to change: pass headers, rows, title, caption, body or bodyPosition.');
  aiCommit(ai, i, `更新了第 ${i + 1} 頁的表格`);
  const o = overflowNote(i);
  return ok(`Updated the table at ${slideSummary(i)}: ${changed.join(', ')}.${o ? ' ' + o : ''}${warnTail(warnings)}`, { index: i });
});

reg('addChart', '{"type":"bar","title":"BLEU score","data":{"labels":["Base","Big"],"datasets":[{"label":"EN-DE","values":[27.3,28.4]}]},"options":{"yMin":20,"showValues":true}}', (a, ai) => {
  const ch = normChart(a);
  const slide = chartSlide(ch, a);
  const nt = notesOf(a); if (nt) slide.notes = nt;
  flushUserEdit();
  slides.push(slide);
  aiCommit(ai, slides.length - 1, `新增了第 ${slides.length} 頁（${CHART_ZH[ch.type] || '圖表'}）`);
  return ok(`Added ${ch.type} chart at index ${slides.length - 1} (${plural(ch.data.labels.length, 'label')} x ${plural(ch.data.datasets.length, 'series')}). Deck: ${plural(slides.length, 'slide')}. Change it later with updateChart.${warnTail(ch.warnings)}`, { index: slides.length - 1, slideCount: slides.length });
});

reg('updateChart', '{"index":3,"data":{"labels":["A","B"],"datasets":[{"label":"Run 2","values":[5,7]}]}}', (a, ai) => {
  const i = toIndex(pick(a, ['index', 'slide', 'slideIndex']), 'index', '{"index":3,"options":{"showValues":true}}');
  const s = slides[i];
  if (!s._chart) {
    const charts = slides.map((x, k) => (x._chart ? k : -1)).filter((k) => k >= 0);
    bad(`slide index ${i} is not a chart (${kindLabel(s)}). ${charts.length ? 'Chart slides are at index ' + charts.join(', ') + '.' : 'There are no chart slides; create one with addChart.'}`);
  }
  const warnings = [], changed = [];
  const cur = s._chart;
  const rawType = pick(a, ['type', 'chartType']);
  if (rawType !== undefined) { const t = normChartType(rawType, warnings); cur.type = t.type; Object.assign(cur.options, t.opts); changed.push('type'); }
  const D = pick(a, ['data', 'chartData']);
  const topData = D === undefined && (pick(a, ['labels']) !== undefined || pick(a, ['datasets', 'series']) !== undefined) ? a : undefined;
  if (D !== undefined || topData) {
    let src = D !== undefined ? D : topData;
    if (typeof src === 'string') { try { src = JSON.parse(src); } catch (e) { bad(chartHelp('data is a string that is not valid JSON')); } }
    // Allow replacing only labels or only datasets by borrowing the missing half from the current chart.
    if (isObj(src) && !Array.isArray(src)) {
      const hasDs = pick(src, ['datasets', 'series', 'values', 'data']) !== undefined, hasLb = pick(src, ['labels', 'categories']) !== undefined;
      if (hasDs && !hasLb) src = Object.assign({ labels: cur.data.labels }, src);
      else if (hasLb && !hasDs) src = Object.assign({ datasets: cur.data.datasets }, src);
    }
    const d = parseChartData(src, isObj(src) ? src : {}, warnings);
    cur.data = d; changed.push('data');
  }
  if (a.options !== undefined) {
    if (a.options === null) { cur.options = {}; changed.push('options (reset)'); }
    else {
      const rawOpts = typeof a.options === 'string' ? (() => { try { return JSON.parse(a.options); } catch (e) { return a.options; } })() : a.options;
      if (isObj(rawOpts)) Object.keys(rawOpts).forEach((k) => { if (rawOpts[k] === null) delete cur.options[k]; });
      const merged = normChartOptions(isObj(rawOpts) ? Object.fromEntries(Object.entries(rawOpts).filter(([, v]) => v !== null)) : rawOpts, warnings);
      Object.assign(cur.options, merged);
      changed.push('options');
    }
  }
  const title = pick(a, ['title']); if (title !== undefined) { s.content.title = asText(title, 'title'); changed.push('title'); }
  const caption = pick(a, ['caption']); if (caption !== undefined) { s.content.caption = asText(caption, 'caption'); changed.push('caption'); }
  if (!changed.length) bad('nothing to change: pass data, options, type, title or caption.');
  if (cur.type === 'pie' && cur.data.datasets[0].values.every((v) => !(v > 0))) bad(chartHelp('pie values are all zero or negative'));
  aiCommit(ai, i, `更新了第 ${i + 1} 頁的圖表`);
  return ok(`Updated the ${cur.type} chart at ${slideSummary(i)}: ${changed.join(', ')}.${warnTail(warnings)}`, { index: i });
});

let workspaceDir = '';
reg('exportHTML', '{"returnHtml":false}', async (a) => {
  if (!slides.length) badState('There are no slides to export; add slides first.');
  const html = buildDeckHTML('present');
  const name = deckFileName();
  let where = '';
  if (workspaceDir) {
    try { await mup.writeFile(workspaceDir + name, html); where = workspaceDir + name; } catch (e) { where = ''; }
  }
  const want = a.returnHtml === true || a.returnHtml === 'true';
  const text = where ? `Exported ${plural(slides.length, 'slide')} to ${where} (${Math.round(html.length / 1024)} KB, self-contained HTML; open it in a browser and use the arrow keys).`
    : `The workspace is not available so the file could not be saved; the user can press the HTML button to download it (${Math.round(html.length / 1024)} KB).${want ? '' : ' Pass returnHtml:true to receive the HTML text.'}`;
  const res = ok(text, want ? { fileName: name, path: where, html } : { fileName: name, path: where, bytes: html.length });
  return res;
});

reg('saveToLibrary', '{"name":"Draft 1"}', (a) => {
  if (!slides.length) badState('There are no slides to save; add slides first.');
  const nm = pick(a, ['name', 'title']);
  const entry = librarySave(nm === undefined ? undefined : asText(nm, 'name'));
  if (!entry) badState('Saving failed because browser storage is full or unavailable. Delete old entries with deleteFromLibrary.');
  if ($('libraryPanel').classList.contains('open')) renderLibraryPanel();
  return ok(`Saved "${entry.name}" (${plural(entry.slideCount, 'slide')}) to the library. id: ${entry.id}. Use this id with loadFromLibrary / deleteFromLibrary.`, { id: entry.id, name: entry.name });
});

reg('listLibrary', '{}', () => {
  const lib = loadLibrary();
  if (!lib.length) return ok('The library is empty. Use saveToLibrary to store the current deck.', { items: [] });
  const lines = lib.map((e) => { const d = new Date(e.date); return `[${e.id}] "${e.name}" - ${plural(Number(e.slideCount) || 0, 'slide')}, ${e.theme}, ${e.aspectRatio}${isNaN(d) ? '' : ' (' + d.toLocaleString([], { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) + ')'}`; });
  return ok(`${plural(lib.length, 'saved presentation')}, newest first:\n${lines.join('\n')}`, { items: lib.map((e) => ({ id: e.id, name: e.name, slideCount: e.slideCount, theme: e.theme, aspectRatio: e.aspectRatio, date: e.date })) });
});

function libraryChoices() {
  const lib = loadLibrary();
  return lib.length ? lib.slice(0, 8).map((e) => `${e.id} "${clip(e.name, 30)}"`).join(', ') + (lib.length > 8 ? `, ...+${lib.length - 8} more` : '') : '';
}
function libraryIdArg(a) {
  const raw = pick(a, ['id', 'name', 'libraryId']);
  if (raw === undefined || raw === '') {
    const lib = loadLibrary();
    badState(`id is required: a library id from listLibrary${lib.length ? ' (available: ' + libraryChoices() + ')' : '; the library is empty'}. Example: {"id":"${lib[0] ? lib[0].id : '1700000000000'}"}`);
  }
  if (typeof raw !== 'string' && typeof raw !== 'number') badState('id must be a string: a library id from listLibrary.');
  return String(raw);
}
reg('loadFromLibrary', '{"id":"1700000000000"}', (a, ai) => {
  const id = libraryIdArg(a);
  const entry = libraryFind(id);
  if (!entry) { const lib = loadLibrary(); badState(`no saved presentation "${id}". ${lib.length ? 'Available: ' + libraryChoices() + '.' : 'The library is empty.'}`); }
  flushUserEdit();
  applyLibraryEntry(entry);
  aiCommit(ai, 0, `載入了「${clip(entry.name, 28)}」`);
  return ok(`Loaded "${entry.name}": ${plural(slides.length, 'slide')}, theme ${theme}, ${aspectRatio}. Slides: ${order()}.`, { slideCount: slides.length });
});
reg('deleteFromLibrary', '{"id":"1700000000000"}', (a) => {
  const id = libraryIdArg(a);
  const entry = libraryFind(id);
  if (!entry) { const lib = loadLibrary(); badState(`no saved presentation "${id}". ${lib.length ? 'Available: ' + libraryChoices() + '.' : 'The library is empty.'}`); }
  libraryDelete(entry.id);
  if ($('libraryPanel').classList.contains('open')) renderLibraryPanel();
  return ok(`Deleted "${entry.name}" (${entry.id}) from the library. ${plural(loadLibrary().length, 'entry')} left.`);
});

// ---- preview ----
function loadImage(src) { return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('image load failed')); im.src = src; }); }
async function previewViaSvg(host, frame, W, H) {
  const clone = frame.cloneNode(true);
  clone.style.transform = 'none';
  const wrap = document.createElement('div');
  wrap.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  wrap.style.cssText = `width:${W}px;height:${H}px;margin:0`;
  const st = document.createElement('style');
  st.textContent = SLIDE_CSS;
  wrap.appendChild(st);
  wrap.appendChild(clone);
  const xhtml = new XMLSerializer().serializeToString(wrap);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject x="0" y="0" width="${W}" height="${H}">${xhtml}</foreignObject></svg>`;
  const im = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  cv.getContext('2d').drawImage(im, 0, 0);
  return cv.toDataURL('image/png').split(',')[1];
}
reg('getSlidePreview', '{"index":2}', async (a) => {
  const raw = pick(a, ['index', 'slide', 'slideIndex']);
  const idx = raw === undefined ? (slides.length ? currentIndex : toIndex(undefined, 'index', '{"index":0}')) : toIndex(raw, 'index', '{"index":2}');
  const slide = slides[idx];
  const [W, H] = designSize();
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-30000px;top:0;width:${W}px;height:${H}px;overflow:hidden;pointer-events:none`;
  host.innerHTML = frameHTML(slide, idx, slides.length);
  document.body.appendChild(host);
  const frame = host.firstElementChild;
  try {
    if (document.fonts && document.fonts.ready) await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1500))]);
    fitContent(host);
    const viaSvg = async () => { try { return await previewViaSvg(host, frame, W, H); } catch (e) { return ''; } };
    const viaCanvas = async () => {
      if (typeof html2canvas === 'undefined') return '';
      try {
        await new Promise((r) => setTimeout(r, 150));
        const cv = await html2canvas(frame, { width: W, height: H, scale: 1, useCORS: true, backgroundColor: (themes[theme] || themes.light).bg });
        return cv.toDataURL('image/png').split(',')[1];
      } catch (e) { return ''; }
    };
    // The SVG route cannot load http(s) images; slides that use them go through html2canvas first.
    const external = !!frame.querySelector('img[src^="http"], iframe');
    let b64 = '', note = '';
    if (external) { b64 = await viaCanvas(); if (!b64) { b64 = await viaSvg(); note = ' Note: external images or frames may be missing from this preview.'; } }
    else { b64 = await viaSvg(); if (!b64) b64 = await viaCanvas(); }
    const info = `${slideSummary(idx)} (${W}x${H}).`;
    if (!b64) return fail(`could not render an image of slide index ${idx} in this environment. Text of the slide: ${clip(slideText(slide), 500)}`);
    return { content: [{ type: 'image', data: b64, mimeType: 'image/png' }, { type: 'text', text: `Preview of ${info}${note}` }], isError: false };
  } finally { host.remove(); }
});

// =====================================================================
// 10. Reading mode
// =====================================================================
let navTimer = null, readNotifyTimer = null;
function showNav() {
  const nav = $('readingNav');
  nav.classList.add('show');
  clearTimeout(navTimer);
  navTimer = setTimeout(() => nav.classList.remove('show'), 2600);
}
function scaleReading() {
  const area = $('readingSlideArea'), f = area.firstElementChild;
  if (!f) return;
  const [W, H] = designSize();
  const k = Math.max(0.05, Math.min(area.clientWidth / W, area.clientHeight / H));
  f.style.transform = `scale(${k})`;
}
function renderReadingSlide() {
  const s = slides[readingIndex];
  if (!s) return;
  const [W, H] = designSize();
  const area = $('readingSlideArea');
  area.innerHTML = frameHTML(s, readingIndex, slides.length, 'reading-frame');
  const f = area.firstElementChild;
  f.style.marginLeft = (-W / 2) + 'px';
  f.style.marginTop = (-H / 2) + 'px';
  scaleReading();
  fitContent(area);
  $('readingCounter').textContent = `${readingIndex + 1} / ${slides.length}`;
  $('readingProgress').style.width = (slides.length > 1 ? (readingIndex / (slides.length - 1)) * 100 : 100) + '%';
  $('readingPrevBtn').disabled = readingIndex === 0;
  $('readingNextBtn').disabled = readingIndex === slides.length - 1;
}
function enterReading(start) {
  if (!slides.length) return false;
  flushUserEdit();
  readingMode = true;
  readingIndex = Math.max(0, Math.min(start == null ? currentIndex : start, slides.length - 1));
  $('readingOverlay').classList.add('open');
  renderReadingSlide();
  showNav();
  scheduleState();
  return true;
}
function exitReading() {
  readingMode = false;
  $('readingOverlay').classList.remove('open');
  currentIndex = Math.min(readingIndex, Math.max(0, slides.length - 1));
  render();
  scheduleState();
}
function readingStep(delta) {
  const n = readingIndex + delta;
  if (n < 0 || n >= slides.length) return false;
  readingIndex = n;
  renderReadingSlide(); showNav(); scheduleState();
  return true;
}
function userEnterReading() {
  enterReading(currentIndex);
  notify('enterReadingMode', `User entered reading mode at ${slideSummary(readingIndex)}.`, { index: readingIndex });
}
function userReadingNav(delta) {
  if (!readingStep(delta)) return;
  clearTimeout(readNotifyTimer);
  readNotifyTimer = setTimeout(() => notify('readingNavigate', `User navigated to ${slideSummary(readingIndex)} in reading mode.`, { index: readingIndex, total: slides.length }), 350);
}
function userExitReading() {
  if (!readingMode) return;
  exitReading();
  notify('exitReadingMode', `User left reading mode; the editor shows ${slideSummary(currentIndex)}.`, { index: currentIndex });
}
$('readingExitBtn').addEventListener('click', userExitReading);
$('readingNextBtn').addEventListener('click', () => userReadingNav(1));
$('readingPrevBtn').addEventListener('click', () => userReadingNav(-1));
$('readingSlideArea').addEventListener('click', (e) => { const r = e.currentTarget.getBoundingClientRect(); userReadingNav(e.clientX < r.left + r.width / 4 ? -1 : 1); });
$('readingOverlay').addEventListener('mousemove', showNav);
document.addEventListener('keydown', (e) => {
  if (!readingMode) return;
  if (e.key === 'Escape') { e.preventDefault(); userExitReading(); }
  else if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); userReadingNav(1); }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); userReadingNav(-1); }
  else if (e.key === 'Home') { e.preventDefault(); userReadingNav(-readingIndex); }
  else if (e.key === 'End') { e.preventDefault(); userReadingNav(slides.length - 1 - readingIndex); }
});
new ResizeObserver(() => { if (readingMode) scaleReading(); }).observe($('readingSlideArea'));

function readingReport(i, lead) {
  const s = slides[i];
  const notes = s.notes ? ` Speaker notes: ${clip(s.notes, 400)}` : '';
  return `${lead}${slideSummary(i)}. On the slide: ${clip(slideText(s), 500)}.${notes}`;
}
function ensureReading(note) {
  if (readingMode) return '';
  if (!slides.length) badState('There are no slides to read; add slides first.');
  enterReading(currentIndex);
  return note;
}
reg('enterReadingMode', '{"index":0}', (a) => {
  if (!slides.length) badState('There are no slides to show; add slides first (createPresentation or addSlide).');
  const raw = pick(a, ['index', 'slide', 'slideIndex', 'start']);
  const start = raw === undefined ? currentIndex : toIndex(raw, 'index', '{"index":0}');
  enterReading(start);
  return ok(readingReport(readingIndex, 'Reading mode on. Showing '), { index: readingIndex, slideCount: slides.length });
});
reg('exitReadingMode', '{}', (a, ai) => {
  if (!readingMode) return ok(`Not in reading mode; the editor is showing ${slides.length ? slideSummary(currentIndex) : 'an empty deck'}.`);
  exitReading();
  return ok(`Left reading mode; the editor now shows ${slideSummary(currentIndex)}.`, { index: currentIndex });
});
reg('readingNext', '{}', () => {
  const pre = ensureReading('Reading mode was not active; started it at the current slide (call readingNext again to advance). ');
  if (pre) return ok(readingReport(readingIndex, pre + 'Showing '));
  if (!readingStep(1)) return ok(readingReport(readingIndex, `Already on the last slide (${readingIndex + 1} of ${slides.length}); there is no next slide. Call exitReadingMode to finish. Showing `));
  return ok(readingReport(readingIndex, 'Now showing '), { index: readingIndex, slideCount: slides.length });
});
reg('readingPrev', '{}', () => {
  const pre = ensureReading('Reading mode was not active; started it at the current slide (call readingPrev again to go back). ');
  if (pre) return ok(readingReport(readingIndex, pre + 'Showing '));
  if (!readingStep(-1)) return ok(readingReport(readingIndex, 'Already on the first slide; there is no previous slide. Showing '));
  return ok(readingReport(readingIndex, 'Now showing '), { index: readingIndex, slideCount: slides.length });
});
reg('readingGoTo', '{"index":4}', (a) => {
  const i = toIndex(pick(a, ['index', 'slide', 'slideIndex']), 'index', '{"index":4}');
  ensureReading('');
  readingIndex = i;
  renderReadingSlide(); showNav(); scheduleState();
  return ok(readingReport(i, 'Now showing '), { index: i, slideCount: slides.length });
});

// =====================================================================
// 11. Init
// =====================================================================
function applyChromeTheme(t) { document.body.classList.toggle('dark', t === 'dark'); }
mup.onThemeChange(applyChromeTheme);
mup.onReady(async (params) => {
  if (params && params.theme) applyChromeTheme(params.theme);
  try { const ws = await mup.registerWorkspace({ dedicated: true }); if (ws && ws.workspacePath) workspaceDir = ws.workspacePath; } catch (e) { /* workspace is optional */ }
  const state = loadState();
  if (state) {
    slides = state.slides || [];
    theme = themes[state.theme] ? state.theme : 'light';
    aspectRatio = RATIOS[state.aspectRatio] ? state.aspectRatio : '16:9';
    presentationTitle = state.presentationTitle || '';
    currentIndex = state.currentIndex || 0;
    if (currentIndex >= slides.length) currentIndex = 0;
  }
  render();
  saveNow();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (!readingMode && slides.length) { renderCanvas(); } document.querySelectorAll('.slide-thumb-inner').forEach((el) => fitContent(el)); });
});
render();
