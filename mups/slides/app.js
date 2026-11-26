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

const themes = {
  light:    { label: 'Light',    dark: false, bg: '#ffffff', bg2: '#f3f5f9', text: '#2b3445', heading: '#0b1220', accent: '#2563eb', accent2: '#0891b2', muted: '#667085', border: '#e3e8ef', codeBg: '#eef2f7', titleBg: 'linear-gradient(135deg,#ffffff 0%,#e6eeff 100%)' },
  dark:     { label: 'Dark',     dark: true,  bg: '#1b1c21', bg2: '#25272e', text: '#d5d7de', heading: '#ffffff', accent: '#6aa8ff', accent2: '#5eead4', muted: '#9a9fab', border: '#363842', codeBg: '#2c2e36', titleBg: 'linear-gradient(135deg,#1b1c21 0%,#2b3040 100%)' },
  blue:     { label: 'Blue',     dark: true,  bg: '#0a1530', bg2: '#12244d', text: '#d3def2', heading: '#ffffff', accent: '#38bdf8', accent2: '#818cf8', muted: '#8ea2c4', border: '#22396b', codeBg: '#0f1f44', titleBg: 'linear-gradient(135deg,#0a1530 0%,#15326f 100%)' },
  green:    { label: 'Green',    dark: false, bg: '#f4fbf5', bg2: '#e3f3e7', text: '#244232', heading: '#0f3d22', accent: '#15803d', accent2: '#0d9488', muted: '#5f7a69', border: '#cde5d4', codeBg: '#dbefe0', titleBg: 'linear-gradient(135deg,#f4fbf5 0%,#cfeedb 100%)' },
  midnight: { label: 'Midnight', dark: true,  bg: '#0c0b1e', bg2: '#17152f', text: '#cdcbe6', heading: '#f4f3ff', accent: '#a78bfa', accent2: '#f472b6', muted: '#8987ac', border: '#2c2953', codeBg: '#17152f', titleBg: 'linear-gradient(135deg,#0c0b1e 0%,#272051 100%)' },
  warm:     { label: 'Warm',     dark: false, bg: '#fcf6ec', bg2: '#f5e9d4', text: '#45331f', heading: '#2a1a08', accent: '#c2570c', accent2: '#0f766e', muted: '#8a7154', border: '#ead9bc', codeBg: '#f3e5cb', titleBg: 'linear-gradient(135deg,#fcf6ec 0%,#f7ddb5 100%)' },
};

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
    ? ['#60a5fa', '#fb923c', '#34d399', '#f472b6', '#a78bfa', '#facc15', '#22d3ee', '#94a3b8']
    : ['#2563eb', '#f97316', '#059669', '#db2777', '#7c3aed', '#ca8a04', '#0891b2', '#64748b'];
  const ah = hexHue(th.accent);
  const out = [th.accent];
  for (const c of base) {
    const d = Math.abs(hexHue(c) - ah);
    if (Math.min(d, 360 - d) >= 28) out.push(c);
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
    if (o.line) svg += `<line x1="${r1(x)}" y1="${r1(y)}" x2="${r1(x + 16 * k)}" y2="${r1(y)}" stroke="${it.color}" stroke-width="${r1(3 * k)}" stroke-linecap="round"${it.dashed ? ` stroke-dasharray="${r1(5 * k)},${r1(3 * k)}"` : ''}/>`;
    else svg += `<rect x="${r1(x)}" y="${r1(y - 6 * k)}" width="${r1(12 * k)}" height="${r1(12 * k)}" rx="${r1(3 * k)}" fill="${it.color}"/>`;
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
          const rr = Math.min(6 * k, barW / 2, Math.max(h, 0));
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
      svg += `<rect x="${r1(lx)}" y="${r1(y - 6 * k)}" width="${r1(12 * k)}" height="${r1(12 * k)}" rx="${r1(3 * k)}" fill="${col}"/>`;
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
    svg = `${svgOpen(box.w, box.h, 'chart')}<text x="${box.w / 2}" y="${box.h / 2}" text-anchor="middle" fill="${th.muted}" font-size="16">This chart could not be drawn. Check its data with getSlide.</text></svg>`;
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
  let h = `<div class="tbl-layout${side ? ' tbl-side' : ''}">`;
  if (hasBody) h += `<div class="tbl-body md">${renderMd(tbl.body)}</div>`;
  h += `<div class="tbl-wrap"><table class="mup-table" style="--tfs:${r1(fsz)}px;--tpad:${r1(pad)}px"><thead><tr>`;
  headers.forEach((c) => { h += `<th>${renderInline(c)}</th>`; });
  h += '</tr></thead><tbody>';
  rows.forEach((row) => {
    h += '<tr>';
    row.forEach((c, ci) => { h += `<${ci === 0 ? 'th scope="row"' : 'td'}${ci === 0 ? ' class="tbl-rowhead"' : ''}>${cellHtml(c)}</${ci === 0 ? 'th' : 'td'}>`; });
    h += '</tr>';
  });
  return h + '</tbody></table></div></div>';
}

// =====================================================================
// 4. Slide rendering (shared by canvas, thumbnails, reading mode, preview and exports)
// =====================================================================
const SLIDE_FONT = 'Inter,"Noto Sans TC","PingFang TC","Microsoft JhengHei",system-ui,sans-serif';
const SLIDE_CSS = `
.slide-frame{position:relative;overflow:hidden;display:flex;flex-direction:column;background:var(--slide-bg);color:var(--slide-text);font-family:${SLIDE_FONT};line-height:1.5;text-align:left;-webkit-font-smoothing:antialiased;overflow-wrap:break-word;line-break:auto;text-size-adjust:100%}
.slide-frame *{box-sizing:border-box}
.slide-frame .slide-inner{flex:1;min-height:0;display:flex;flex-direction:column;padding:2.5em 3.5em 3.1em;position:relative;z-index:1}
.slide-frame .slide-footer{position:absolute;left:3.5em;right:3.5em;bottom:.95em;display:flex;justify-content:space-between;gap:1em;font-size:.72em;color:var(--slide-muted);z-index:2;white-space:nowrap}
.slide-frame .slide-footer span:first-child{overflow:hidden;text-overflow:ellipsis}
.slide-frame .slide-progress{position:absolute;left:0;bottom:0;height:.22em;background:var(--slide-accent);z-index:2}
.slide-frame.layout-title .slide-footer,.slide-frame.layout-section .slide-footer,.slide-frame.layout-image-text .slide-footer,.slide-frame.layout-blank .slide-footer{display:none}
.slide-frame .slide-title{margin:0 0 .5em;font-size:2.15em;line-height:1.22;font-weight:700;letter-spacing:-.012em;color:var(--slide-heading);flex-shrink:0}
.slide-frame .slide-title::after{content:'';display:block;width:2em;height:.14em;border-radius:.1em;background:var(--slide-accent);margin-top:.4em}
.slide-frame .md{font-size:1.4em;line-height:1.55;min-width:0}
.slide-frame .md[data-fit]{flex:1;min-height:0;overflow:hidden}
.slide-frame .md>*:first-child{margin-top:0}
.slide-frame .md>*:last-child{margin-bottom:0}
.slide-frame .md p{margin:0 0 .7em}
.slide-frame .md h1,.slide-frame .md h2{margin:.9em 0 .4em;font-size:1.25em;line-height:1.3;color:var(--slide-heading);font-weight:700}
.slide-frame .md h3,.slide-frame .md h4{margin:.8em 0 .35em;font-size:.95em;line-height:1.3;color:var(--slide-accent);font-weight:700;letter-spacing:.04em;text-transform:uppercase}
.slide-frame .md strong{color:var(--slide-heading);font-weight:700}
.slide-frame .md em{font-style:italic}
.slide-frame .md a{color:var(--slide-accent);text-decoration:underline;text-underline-offset:.15em}
.slide-frame .md ul,.slide-frame .md ol{list-style:none;margin:0 0 .7em;padding:0}
.slide-frame .md li{position:relative;padding-left:1.3em;margin:0 0 .42em}
.slide-frame .md ul>li::before{content:'';position:absolute;left:.12em;top:.62em;width:.36em;height:.36em;border-radius:50%;background:var(--slide-accent)}
.slide-frame .md li ul>li::before{background:transparent;border:.09em solid var(--slide-accent)}
.slide-frame .md ol{counter-reset:mdn}
.slide-frame .md ol>li{counter-increment:mdn;padding-left:1.7em}
.slide-frame .md ol>li::before{content:counter(mdn);position:absolute;left:0;top:.17em;width:1.25em;height:1.25em;border-radius:50%;background:var(--slide-accent);color:var(--slide-bg);font-size:.68em;font-weight:700;display:flex;align-items:center;justify-content:center;line-height:1}
.slide-frame .md li>ul,.slide-frame .md li>ol{margin:.35em 0 0;font-size:.9em}
.slide-frame .md code{font-family:"SFMono-Regular",Consolas,"Liberation Mono",monospace;font-size:.84em;background:var(--slide-code-bg);padding:.12em .4em;border-radius:.3em}
.slide-frame .md pre{margin:0 0 .7em;padding:.8em 1em;background:var(--slide-code-bg);border-radius:.6em;overflow:hidden;font-size:.8em;line-height:1.5}
.slide-frame .md pre code{background:none;padding:0;font-size:1em}
.slide-frame .md blockquote{margin:0 0 .7em;padding:.5em 1em;border-left:.2em solid var(--slide-accent);background:var(--slide-bg2);border-radius:0 .5em .5em 0;color:var(--slide-text)}
.slide-frame .md blockquote p{margin:0}
.slide-frame .md hr{border:0;border-top:1px solid var(--slide-border);margin:.9em 0}
.slide-frame .md img{max-width:100%;border-radius:.5em}
.slide-frame .md table{width:100%;border-collapse:collapse;font-size:.85em;margin:0 0 .7em}
.slide-frame .md th,.slide-frame .md td{padding:.4em .7em;border-bottom:1px solid var(--slide-border);text-align:left}
.slide-frame .md th{color:var(--slide-muted);font-weight:600;border-bottom:2px solid var(--slide-accent)}
.slide-frame .deco{position:absolute;border-radius:50%;pointer-events:none}
.slide-frame .deco-a{width:27em;height:27em;right:-8em;top:-7em;background:var(--slide-accent);opacity:.13}
.slide-frame .deco-b{width:13em;height:13em;right:7em;bottom:-5.5em;background:var(--slide-accent2);opacity:.16}
.slide-frame .rule{width:3.4em;height:.3em;border-radius:.15em;background:var(--slide-accent);margin-bottom:1.1em}
.slide-frame.layout-title,.slide-frame.layout-section{background:var(--slide-title-bg)}
.slide-frame.layout-title .slide-inner,.slide-frame.layout-section .slide-inner{justify-content:center;padding:3em 4.2em}
.slide-frame.layout-title h1{margin:0 0 .3em;font-size:3.4em;line-height:1.1;font-weight:800;letter-spacing:-.025em;color:var(--slide-heading);max-width:15em}
.slide-frame .subtitle{font-size:1.45em;line-height:1.4;font-weight:400;color:var(--slide-muted);max-width:26em}
.slide-frame .subtitle strong{color:var(--slide-text)}
.slide-frame .eyebrow{font-size:.85em;font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:var(--slide-accent);margin-bottom:1em}
.slide-frame.layout-section h1{margin:0 0 .35em;font-size:3em;line-height:1.12;font-weight:800;letter-spacing:-.02em;color:var(--slide-heading);max-width:16em}
.slide-frame .big-num{position:absolute;right:.12em;bottom:-.2em;font-size:15em;font-weight:800;line-height:1;color:var(--slide-accent);opacity:.1;letter-spacing:-.04em;pointer-events:none}
.slide-frame .cols{display:flex;gap:1.3em;flex:1;min-height:0}
.slide-frame .col{flex:1;min-width:0;min-height:0;overflow:hidden;background:var(--slide-bg2);border:1px solid var(--slide-border);border-radius:.9em;padding:1.1em 1.4em}
.slide-frame .col.md{font-size:1.2em}
.slide-frame.portrait .cols{flex-direction:column}
.slide-frame .image-stage{flex:1;min-height:0;margin:0;display:flex;align-items:center;justify-content:center}
.slide-frame .image-stage img{max-width:100%;max-height:100%;border-radius:.8em;box-shadow:0 .4em 1.6em rgba(0,0,0,.2);object-fit:contain}
.slide-frame .caption{margin-top:.7em;text-align:center;color:var(--slide-muted);font-size:.9em;flex-shrink:0}
.slide-frame .img-ph{flex:1;align-self:stretch;min-height:0;width:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.5em;color:var(--slide-muted);font-size:.9em;background:var(--slide-bg2);border:.12em dashed var(--slide-border);border-radius:.8em}
.slide-frame.layout-image-text .slide-inner{padding:0;flex-direction:row}
.slide-frame .it{flex:1;min-height:0;min-width:0;display:flex;width:100%}
.slide-frame .it.it-v{flex-direction:column}
.slide-frame .it-media{position:relative;flex:0 0 46%;min-width:0;min-height:0;background:var(--slide-bg2);overflow:hidden;display:flex}
.slide-frame .it.it-v .it-media{flex:0 0 42%}
.slide-frame.portrait .it.it-h{flex-direction:column}
.slide-frame.portrait .it.it-h .it-media{flex:0 0 36%}
.slide-frame.portrait .it-text{padding:1.5em 2em 2.2em}
.slide-frame .it-media img{position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover}
.slide-frame .it-media.fit-contain img{object-fit:contain;padding:1.2em}
.slide-frame .it-text{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;justify-content:center;padding:2.2em 3em 2.4em}
.slide-frame .it-text .md{font-size:1.3em;flex:0 1 auto}
.slide-frame .it-text .md[data-fit]{flex:0 1 auto;max-height:100%}
.slide-frame .it-text .slide-title{font-size:2em}
.slide-frame .embed-container{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden}
.slide-frame .embed-container>svg{max-width:100%;max-height:100%}
.slide-frame .embed-container>img{max-width:100%;max-height:100%;object-fit:contain}
.slide-frame .embed-container>iframe{width:100%;height:100%;border:0;border-radius:.5em}
.slide-frame.layout-blank .slide-inner{padding:0}
.slide-frame .blank-html{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column}
.slide-frame .tbl-layout{width:100%;display:flex;flex-direction:column;gap:1em;align-self:center}
.slide-frame .tbl-layout.tbl-side{flex-direction:row;align-items:center;gap:1.8em}
.slide-frame.portrait .tbl-layout.tbl-side{flex-direction:column}
.slide-frame .tbl-body{flex:1;min-width:0;font-size:1.15em}
.slide-frame .tbl-wrap{flex:1.5;min-width:0}
.slide-frame .tbl-layout:not(.tbl-side) .tbl-wrap{flex:none;width:100%}
.slide-frame table.mup-table{width:100%;border-collapse:separate;border-spacing:0;font-size:var(--tfs,16px);line-height:1.35;border:1px solid var(--slide-border);border-radius:.8em;overflow:hidden;background:var(--slide-bg)}
.slide-frame .mup-table th,.slide-frame .mup-table td{padding:var(--tpad,8px) .9em;text-align:center;border-bottom:1px solid var(--slide-border);font-weight:400;color:var(--slide-text);font-variant-numeric:tabular-nums}
.slide-frame .mup-table thead th{background:var(--slide-bg2);color:var(--slide-muted);font-weight:700;border-bottom:.14em solid var(--slide-accent);font-size:.9em;letter-spacing:.03em}
.slide-frame .mup-table th:first-child,.slide-frame .mup-table td:first-child{text-align:left}
.slide-frame .mup-table .tbl-rowhead{font-weight:650;color:var(--slide-heading)}
.slide-frame .mup-table tbody tr:nth-child(even)>*{background:var(--slide-bg2)}
.slide-frame .mup-table tbody tr:last-child>*{border-bottom:0}
.slide-frame .mup-table strong{color:var(--slide-heading)}
.slide-frame .tbl-yes{color:#16a34a;font-weight:700}.slide-frame .tbl-no{color:#dc2626;font-weight:700}
.slide-frame.is-dark .tbl-yes{color:#4ade80}.slide-frame.is-dark .tbl-no{color:#f87171}
`;
(function injectSlideCss() {
  const st = document.createElement('style');
  st.id = 'slideCss';
  st.textContent = SLIDE_CSS;
  document.head.appendChild(st);
})();

function themeVarsCss(th) {
  return `--slide-bg:${th.bg};--slide-bg2:${th.bg2};--slide-text:${th.text};--slide-heading:${th.heading};--slide-accent:${th.accent};--slide-accent2:${th.accent2};--slide-muted:${th.muted};--slide-border:${th.border};--slide-code-bg:${th.codeBg};--slide-title-bg:${th.titleBg};`;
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
  let h = H - 2.5 * b - 3.1 * b;
  if (c.title) h -= 5.0 * b;
  if (c.caption) h -= 2.2 * b;
  return { w: W - 7 * b, h: Math.max(80, h), k: b / 16 };
}
function sectionNumber(i) { let n = 0; for (let j = 0; j <= i; j++) if (slides[j] && slides[j].layout === 'section') n++; return n; }
const IMG_ICON = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/></svg>';

function slideInnerHTML(slide, i, total) {
  const c = slide.content || {};
  const title = c.title ? `<h2 class="slide-title">${renderInline(c.title)}</h2>` : '';
  const th = themes[theme] || themes.light;
  switch (slide.layout) {
    case 'title':
      return `<div class="deco deco-a"></div><div class="deco deco-b"></div><div class="slide-inner"><div class="rule"></div><h1>${renderInline(c.title || '')}</h1>${c.subtitle ? `<div class="subtitle">${renderInline(c.subtitle)}</div>` : ''}</div>`;
    case 'section': {
      const n = sectionNumber(i);
      return `<div class="deco deco-a"></div><div class="big-num">${String(n).padStart(2, '0')}</div><div class="slide-inner"><div class="eyebrow">${String(n).padStart(2, '0')}</div><h1>${renderInline(c.title || '')}</h1>${c.subtitle ? `<div class="subtitle">${renderInline(c.subtitle)}</div>` : ''}</div>`;
    }
    case 'content':
      return `<div class="slide-inner">${title}<div class="md" data-fit="grow">${renderMd(c.body)}</div></div>`;
    case 'two-column':
      return `<div class="slide-inner">${title}<div class="cols"><div class="col md" data-fit="grow">${renderMd(c.left)}</div><div class="col md" data-fit="grow">${renderMd(c.right)}</div></div></div>`;
    case 'image': {
      const src = imgSrc(c.imageUrl);
      return `<div class="slide-inner">${title}${src ? `<figure class="image-stage"><img src="${esc(src)}" alt="${esc(plain(c.caption || c.title))}"></figure>` : `<div class="img-ph">${IMG_ICON}<span>No image yet</span></div>`}${c.caption ? `<div class="caption">${renderInline(c.caption)}</div>` : ''}</div>`;
    }
    case 'image-text': {
      const pos = ['left', 'right', 'top', 'bottom'].includes(c.imagePosition) ? c.imagePosition : 'left';
      const vert = pos === 'top' || pos === 'bottom';
      const src = imgSrc(c.imageUrl);
      const media = `<div class="it-media${c.imageFit === 'contain' ? ' fit-contain' : ''}">${src ? `<img src="${esc(src)}" alt="${esc(plain(c.title))}">` : `<div class="img-ph" style="border:0;border-radius:0">${IMG_ICON}<span>No image yet</span></div>`}</div>`;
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
      return `<div class="slide-inner"><h2 class="slide-title">Unknown layout</h2></div>`;
  }
}
function frameHTML(slide, i, total, extraClass, extraStyle) {
  const th = themes[theme] || themes.light;
  const [W, H] = designSize();
  const cls = ['slide-frame', 'layout-' + slide.layout, slide._chart ? 'kind-chart' : '', slide._table ? 'kind-table' : '', aspectRatio === '9:16' ? 'portrait' : '', th.dark ? 'is-dark' : '', extraClass || ''].filter(Boolean).join(' ');
  const progress = total > 1 ? ((i + 1) / total) * 100 : 100;
  return `<div class="${cls}" style="width:${W}px;height:${H}px;font-size:${baseOf()}px;${themeVarsCss(th)}${extraStyle || ''}">${slideInnerHTML(slide, i, total)}<div class="slide-footer"><span>${esc(presentationTitle)}</span><span>${i + 1} / ${total}</span></div><div class="slide-progress" style="width:${progress}%"></div></div>`;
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
const ICONS = {
  up: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 15l-6-6-6 6"/></svg>',
  down: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
  copy: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  trash: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>',
  x: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>',
  deck: '<svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3.5" width="19" height="13" rx="2"/><path d="M8 21h8M12 16.5V21"/><path d="M7 8.5h6M7 12h10"/></svg>',
};
const LAYOUT_DEFAULTS = {
  title: { title: 'Presentation title', subtitle: 'Subtitle or author' },
  section: { title: 'Section title', subtitle: '' },
  content: { title: 'Slide title', body: '- First point\n- Second point\n- Third point' },
  'two-column': { title: 'Slide title', left: '### Left\n- First point\n- Second point', right: '### Right\n- First point\n- Second point' },
  image: { title: 'Slide title', imageUrl: '', caption: '' },
  'image-text': { title: 'Slide title', imageUrl: '', body: '- First point\n- Second point', imagePosition: 'left' },
  embed: { title: 'Slide title', html: '', caption: '' },
  blank: { html: '' },
};

let saveTimer = null, stateTimer = null, toastTimer = null, undoSnapshot = null;

function slideRef(i) { return `slide index ${i} (${i + 1} of ${slides.length})`; }
function notify(action, summary, data) { try { mup.notifyInteraction(action, summary, data); } catch (e) { /* host not connected */ } }

// ---- flash (model-driven change highlight) ----
function flashActive(i) { return flash && flash.index === i && Date.now() < flash.until; }
function flashDelay(i) { return flashActive(i) ? `animation-delay:-${Math.max(0, Date.now() - flash.start)}ms;` : ''; }
let flashTimer = null;
function startFlash(i) {
  document.querySelectorAll('.ai-flash').forEach((e) => { e.classList.remove('ai-flash'); e.style.animationDelay = ''; });
  flash = { index: i, start: Date.now(), until: Date.now() + 2400 };
  const flashThumb = $('slideList').children[i];
  if (flashThumb) flashThumb.classList.add('ai-flash');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => document.querySelectorAll('.ai-flash').forEach((e) => { e.classList.remove('ai-flash'); e.style.animationDelay = ''; }), 2450);
}

function showToast(text, opts) {
  opts = opts || {};
  const el = $('toast');
  el.innerHTML = (opts.ai ? '<span class="toast-tag"><svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z"/></svg>AI</span>' : '') + `<span class="toast-text">${esc(text)}</span>` + (opts.undo ? '<button class="toast-undo">Undo</button>' : '');
  el.classList.add('show');
  const u = el.querySelector('.toast-undo');
  if (u) u.addEventListener('click', () => { el.classList.remove('show'); opts.undo(); });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), opts.undo ? 6000 : 2600);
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
  return `<span class="slide-thumb-num">${i + 1}</span><div class="slide-thumb-preview"><div class="slide-thumb-inner">${frameHTML(s, i, slides.length)}</div></div><button class="slide-thumb-delete" title="Delete slide" aria-label="Delete slide ${i + 1}">${ICONS.x}</button>`;
}
function renderThumbnails() {
  const listEl = $('slideList');
  listEl.innerHTML = '';
  slides.forEach((s, i) => {
    const thumb = document.createElement('div');
    thumb.className = 'slide-thumb' + (i === currentIndex ? ' active' : '') + (flashActive(i) ? ' ai-flash' : '');
    if (flashActive(i)) thumb.style.animationDelay = `-${Math.max(0, Date.now() - flash.start)}ms`;
    thumb.setAttribute('role', 'option');
    thumb.setAttribute('tabindex', '0');
    thumb.setAttribute('draggable', 'true');
    thumb.setAttribute('aria-selected', i === currentIndex ? 'true' : 'false');
    thumb.setAttribute('aria-label', `Slide ${i + 1}: ${slideTitle(s)}`);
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
  t.setAttribute('aria-label', `Slide ${i + 1}: ${slideTitle(slides[i])}`);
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
  wrap.innerHTML = frameHTML(slide, currentIndex, slides.length, 'canvas-frame' + (flashActive(currentIndex) ? ' ai-flash' : ''), flashDelay(currentIndex));
  scaleCanvas();
  fitContent(wrap);
}
function emptyStateHTML() {
  return `<div class="empty-icon">${ICONS.deck}</div>
    <div class="empty-title">No slides yet</div>
    <div class="empty-text">Click <b>+ Slide</b> or let the agent create a presentation.</div>
    <div class="empty-prompt"><span>Ask the AI</span>&ldquo;Make an 8-slide deck about my research paper, then show it in reading mode.&rdquo;</div>
    <button class="btn btn-primary" id="emptyAddBtn">+ Add first slide</button>`;
}
function render() {
  applyAspectCss();
  $('themeSelect').value = theme;
  $('ratioSelect').value = aspectRatio;
  $('slideInfo').textContent = `${slides.length} slide${slides.length !== 1 ? 's' : ''}`;
  const empty = slides.length === 0;
  document.body.classList.toggle('is-empty', empty);
  renderThumbnails();
  if (empty) {
    const area = $('canvasArea');
    area.innerHTML = `<div class="empty-state" id="emptyState">${emptyStateHTML()}</div>`;
    $('editPanel').style.display = 'none';
    return;
  }
  if (currentIndex >= slides.length) currentIndex = slides.length - 1;
  if (currentIndex < 0) currentIndex = 0;
  $('editPanel').style.display = 'flex';
  renderCanvas();
  renderEditPanel();
  scrollThumbIntoView(currentIndex);
}
function applyAspectCss() { document.documentElement.style.setProperty('--slide-ratio', RATIOS[aspectRatio] || '16/9'); document.body.classList.toggle('ratio-portrait', aspectRatio === '9:16'); }

function selectSlide(i, opts) {
  opts = opts || {};
  if (i < 0 || i >= slides.length) return;
  flushUserEdit();
  currentIndex = i;
  markActiveThumb();
  renderCanvas();
  renderEditPanel();
  scrollThumbIntoView(i);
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
function areaField(label, id, value, rows, ph) { return field(label, `<textarea class="edit-textarea" id="${id}" rows="${rows}" placeholder="${esc(ph || '')}">${esc(value)}</textarea>`); }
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
  let html = `<div class="edit-head"><div class="edit-head-title">Slide ${currentIndex + 1}<small>${esc(kindLabel(slide))}</small></div><div class="edit-actions">
    <button class="icon-btn" id="editUp" title="Move up" aria-label="Move slide up"${currentIndex === 0 ? ' disabled' : ''}>${ICONS.up}</button>
    <button class="icon-btn" id="editDown" title="Move down" aria-label="Move slide down"${currentIndex === slides.length - 1 ? ' disabled' : ''}>${ICONS.down}</button>
    <button class="icon-btn" id="editDup" title="Duplicate slide" aria-label="Duplicate slide">${ICONS.copy}</button>
    <button class="icon-btn danger" id="editDel" title="Delete slide" aria-label="Delete slide">${ICONS.trash}</button></div></div>`;
  html += field('LAYOUT', `<select class="edit-input" id="editLayout"${special ? ' disabled' : ''}>${LAYOUTS.map((l) => `<option value="${l}"${l === slide.layout ? ' selected' : ''}>${l}</option>`).join('')}</select>`);
  if (slide.layout !== 'blank') html += inputField('TITLE', 'editTitle', c.title || '', 'Slide title...');
  if (slide._chart) {
    html += field('CHART TYPE', `<select class="edit-input" id="editChartType">${['line', 'bar', 'pie'].map((t) => `<option value="${t}"${t === slide._chart.type ? ' selected' : ''}>${t}</option>`).join('')}</select>`);
    html += areaField('CHART DATA (CSV)', 'editChartCsv', chartToCsv(slide._chart), 6) + '<div class="edit-hint" id="csvHint">First row: label, then one column per series.</div>';
    html += inputField('CAPTION', 'editCaption', c.caption || '', 'Caption...');
  } else if (slide._table) {
    html += areaField('TABLE DATA (CSV)', 'editTableCsv', tableToCsv(slide._table), 6) + '<div class="edit-hint" id="csvHint">First row: headers. First column: row labels.</div>';
    html += inputField('CAPTION', 'editCaption', c.caption || '', 'Caption...');
  } else {
    if (slide.layout === 'title' || slide.layout === 'section') html += inputField('SUBTITLE', 'editSubtitle', c.subtitle || '', 'Subtitle...');
    if (slide.layout === 'content') html += areaField('BODY (markdown)', 'editBody', c.body || '', 8, 'Slide content...');
    if (slide.layout === 'two-column') html += areaField('LEFT (markdown)', 'editLeft', c.left || '', 5) + areaField('RIGHT (markdown)', 'editRight', c.right || '', 5);
    if (slide.layout === 'image') html += inputField('IMAGE URL', 'editImageUrl', c.imageUrl || '', 'https://...') + inputField('CAPTION', 'editCaption', c.caption || '', 'Image caption...');
    if (slide.layout === 'image-text') {
      html += inputField('IMAGE URL', 'editImageUrl', c.imageUrl || '', 'https://...') + areaField('BODY (markdown)', 'editBody', c.body || '', 6, 'Text content...');
      html += field('IMAGE POSITION', `<select class="edit-input" id="editImagePosition">${['left', 'right', 'top', 'bottom'].map((p) => `<option value="${p}"${p === (c.imagePosition || 'left') ? ' selected' : ''}>${p}</option>`).join('')}</select>`);
      html += field('IMAGE FIT', `<select class="edit-input" id="editImageFit">${['cover', 'contain'].map((p) => `<option value="${p}"${p === (c.imageFit || 'cover') ? ' selected' : ''}>${p}</option>`).join('')}</select>`);
    }
    if (slide.layout === 'embed') html += areaField('HTML / SVG', 'editHtml', c.html || '', 8, 'Paste HTML or SVG...') + inputField('CAPTION', 'editCaption', c.caption || '', 'Caption...');
    if (slide.layout === 'blank') html += areaField('HTML', 'editHtml', c.html || '', 8);
  }
  html += areaField('NOTES (speaker)', 'editNotes', slide.notes || '', 3, 'Speaker notes, not shown on the slide...');
  panel.innerHTML = html;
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
    if (rows.length < 2) throw new UserError('Need a header row and at least one data row.');
    if (isChart) {
      const norm = normChart({ type: slide._chart.type, options: slide._chart.options, data: { labels: rows.slice(1).map((r) => r[0]), datasets: rows[0].slice(1).map((h, ci) => ({ label: h, values: rows.slice(1).map((r) => r[ci + 1]) })) } });
      slide._chart.data = norm.data;
    } else {
      const norm = normTable({ headers: rows[0], rows: rows.slice(1) });
      slide._table.headers = norm.headers; slide._table.rows = norm.rows;
    }
    hint.textContent = isChart ? 'First row: label, then one column per series.' : 'First row: headers. First column: row labels.';
    hint.classList.remove('error');
    renderCanvas(); updateThumb(idx); scheduleSave();
    noteUserEdit(idx, isChart ? 'chartData' : 'tableData', el.value);
  } catch (e) {
    hint.textContent = e instanceof UserError ? e.message : 'Could not read this data.';
    hint.classList.add('error');
  }
}

// ---- user operations (each one notifies the model) ----
function userAdd(layout) {
  flushUserEdit();
  const content = Object.assign({}, LAYOUT_DEFAULTS[layout] || {});
  slides.push({ layout, content });
  currentIndex = slides.length - 1;
  render(); scheduleSave();
  notify('addSlide', `User added a ${layout} slide at ${slideRef(currentIndex)}`, { index: currentIndex, layout });
}
function userDelete(i) {
  flushUserEdit();
  const s = slides[i];
  if (!s) return;
  const title = slideTitle(s);
  undoSnapshot = { slide: s, index: i };
  slides.splice(i, 1);
  if (currentIndex >= slides.length) currentIndex = Math.max(0, slides.length - 1);
  else if (i < currentIndex) currentIndex--;
  render(); scheduleSave();
  notify('removeSlide', `User deleted slide index ${i} "${title}" (${kindLabel(s)}). ${slides.length} slide(s) remain.`, { index: i, title, remaining: slides.length });
  showToast(`Deleted slide ${i + 1}`, { undo: () => {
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
  if (from === to || from < 0 || to < 0 || from >= slides.length || to >= slides.length) return;
  const [s] = slides.splice(from, 1);
  slides.splice(to, 0, s);
  currentIndex = to;
  render(); scheduleSave();
  notify('moveSlide', `User moved slide "${slideTitle(s)}" from index ${from} to index ${to}. New order: ${slides.map((x, k) => `${k}:${clip(slideTitle(x), 24)}`).join(' | ')}`, { from, to });
}
function userDuplicate(i) {
  flushUserEdit();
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
$('newBtn').addEventListener('click', () => {
  if (slides.length === 0) return;
  showConfirm('New Presentation', 'Current slides will be discarded. Make sure to save first if needed.', newPresentation);
});
$('addSlideBtn').addEventListener('click', () => userAdd($('layoutSelect').value));
$('themeSelect').addEventListener('change', (e) => {
  const from = theme; theme = e.target.value;
  render(); scheduleSave();
  notify('setTheme', `User changed the theme from ${from} to ${theme}.`, { from, to: theme });
});
$('ratioSelect').addEventListener('change', (e) => {
  const from = aspectRatio; aspectRatio = e.target.value;
  render(); scheduleSave();
  notify('setAspectRatio', `User changed the aspect ratio from ${from} to ${aspectRatio}.`, { from, to: aspectRatio });
});
$('editToggleBtn').addEventListener('click', () => {
  const open = document.body.classList.toggle('edit-open');
  $('editToggleBtn').setAttribute('aria-pressed', open ? 'true' : 'false');
});
$('readingBtn').addEventListener('click', () => { if (slides.length) userEnterReading(); else showToast('Add a slide first'); });
$('presentBtn').addEventListener('click', startPresentation);
$('pdfBtn').addEventListener('click', exportPDF);
$('htmlBtn').addEventListener('click', downloadHTML);
$('saveBtn').addEventListener('click', () => {
  const entry = librarySave();
  if (!entry) { showToast('Nothing to save yet'); return; }
  showToast(`Saved "${entry.name}" to the library`);
  notify('saveToLibrary', `User saved the deck "${entry.name}" (${entry.slideCount} slides) to the library, id ${entry.id}.`, { id: entry.id });
});
$('libraryBtn').addEventListener('click', () => { const p = $('libraryPanel'); p.classList.toggle('open'); if (p.classList.contains('open')) renderLibraryPanel(); });
$('libraryCloseBtn').addEventListener('click', () => $('libraryPanel').classList.remove('open'));
$('librarySaveBtn').addEventListener('click', () => { const e = librarySave(); if (e) { renderLibraryPanel(); notify('saveToLibrary', `User saved the deck "${e.name}" to the library, id ${e.id}.`, { id: e.id }); } else showToast('Nothing to save yet'); });
document.addEventListener('click', (e) => {
  if (e.target.closest('#emptyState') && e.target.closest('#emptyAddBtn')) userAdd($('layoutSelect').value);
});

// ---- overflow menu (small panel sizes) ----
(function wireMore() {
  const btn = $('moreBtn'), menu = $('moreMenu');
  const items = [['presentBtn', 'Present'], ['saveBtn', 'Save'], ['pdfBtn', 'PDF'], ['htmlBtn', 'HTML'], ['libraryBtn', 'Library']];
  menu.innerHTML = items.map(([id, label]) => `<button class="menu-item" role="menuitem" data-target="${id}">${$(id).querySelector('svg').outerHTML}<span>${label}</span></button>`).join('');
  const close = () => { menu.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); };
  btn.addEventListener('click', (e) => { e.stopPropagation(); const open = menu.classList.toggle('open'); btn.setAttribute('aria-expanded', open ? 'true' : 'false'); });
  menu.addEventListener('click', (e) => { const it = e.target.closest('.menu-item'); if (!it) return; close(); $(it.dataset.target).click(); });
  document.addEventListener('click', (e) => { if (!e.target.closest('#moreMenu') && !e.target.closest('#moreBtn')) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
})();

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
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(presentationTitle || 'Presentation')}</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
<style>${SLIDE_CSS}${css}</style></head><body>${frames}${isPdf ? '' : '<div class="deck-hud" id="hud"></div>'}<script>${script}<\/script></body></html>`;
}
function startPresentation() {
  if (!slides.length) { showToast('Add a slide first'); return; }
  const win = window.open('', '_blank');
  if (!win) { showToast('The browser blocked the presentation window'); return; }
  win.document.write(buildDeckHTML('present'));
  win.document.close();
  notify('present', 'User opened the presentation in a new window.', {});
}
function exportPDF() {
  if (!slides.length) { showToast('Add a slide first'); return; }
  const win = window.open('', '_blank');
  if (!win) { showToast('The browser blocked the print window'); return; }
  win.document.write(buildDeckHTML('pdf'));
  win.document.close();
  notify('exportPDF', 'User opened the print dialog to save the deck as PDF.', {});
}
function deckFileName() {
  const base = (presentationTitle || 'presentation').replace(/[^\w㐀-鿿\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60);
  return (base || 'presentation') + '.html';
}
function downloadHTML() {
  if (!slides.length) { showToast('Add a slide first'); return; }
  const blob = new Blob([buildDeckHTML('present')], { type: 'text/html' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = deckFileName();
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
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
function renderLibraryPanel() {
  const list = $('libraryList');
  const lib = loadLibrary();
  if (!lib.length) { list.innerHTML = '<div class="library-empty">No saved presentations</div>'; return; }
  list.innerHTML = '';
  lib.forEach((entry) => {
    const item = document.createElement('div');
    item.className = 'library-item';
    const date = new Date(entry.date);
    const dateStr = isNaN(date) ? '' : date.toLocaleString([], { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    item.innerHTML = `<div class="library-item-info" tabindex="0" role="button"><div class="library-item-title">${esc(entry.name)}</div><div class="library-item-meta">${esc(dateStr)} &middot; ${Number(entry.slideCount) || 0} slides &middot; ${esc(entry.theme)} &middot; ${esc(entry.aspectRatio)}</div></div><button class="icon-btn danger library-item-delete" title="Delete" aria-label="Delete ${esc(entry.name)}">${ICONS.trash}</button>`;
    const open = () => {
      applyLibraryEntry(entry);
      render(); saveNow();
      $('libraryPanel').classList.remove('open');
      notify('loadFromLibrary', `User loaded "${entry.name}" from the library (${slides.length} slides, theme ${theme}).`, { id: entry.id });
    };
    const info = item.querySelector('.library-item-info');
    info.addEventListener('click', open);
    info.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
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
  if (ai && label) showToast(label, { ai: true });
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
  aiCommit(ai, 0, `Created "${clip(title, 30)}"`);
  const over = slides.map((_, i) => i).filter((i) => measureSlide(i).clipped);
  return ok(`Created presentation "${presentationTitle}" with ${plural(slides.length, 'slide')} (theme ${theme}, ${aspectRatio}). Slides: ${order()}.${over.length ? ` WARNING: text is clipped on slide index ${over.join(', ')}; shorten it.` : ''}${warnTail(warnings)}`, { slideCount: slides.length, theme, aspectRatio });
});

reg('addSlide', '{"layout":"content","content":{"title":"Key results","body":"- BLEU 28.4\\n- 10x cheaper"}}', (a, ai) => {
  const { slide, warnings } = specToSlide(a, true);
  const at = toInsertIndex(a.index);
  flushUserEdit();
  slides.splice(at, 0, slide);
  aiCommit(ai, at, `Added ${slide._chart ? 'chart' : slide._table ? 'table' : slide.layout} slide ${at + 1}`);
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
  aiCommit(ai, i, `Edited slide ${i + 1}`);
  const o = overflowNote(i);
  return ok(`Updated ${slideSummary(i)}: ${changed.join(', ')}.${o ? ' ' + o : ''}${warnTail(warnings)}`, { index: i, changed });
});

reg('removeSlide', '{"index":3}', (a, ai) => {
  const i = toIndex(pick(a, ['index', 'slide', 'slideIndex']), 'index', '{"index":3}');
  const s = slides[i], title = slideTitle(s);
  flushUserEdit();
  slides.splice(i, 1);
  const sel = slides.length ? Math.min(i, slides.length - 1) : 0;
  aiCommit(ai, sel, `Removed slide ${i + 1}`);
  return ok(`Removed slide index ${i} "${title}" (${kindLabel(s)}). ${slides.length ? `${plural(slides.length, 'slide')} remain; later slides shifted down by one. Now showing index ${currentIndex}.` : 'The deck is now empty.'}`, { slideCount: slides.length, currentIndex });
});

reg('moveSlide', '{"from":4,"to":1}', (a, ai) => {
  const from = toIndex(pick(a, ['from', 'fromIndex', 'index', 'source', 'oldIndex', 'start']), 'from', '{"from":4,"to":1}');
  const to = toIndex(pick(a, ['to', 'toIndex', 'target', 'newIndex', 'position', 'destination', 'end']), 'to', '{"from":4,"to":1}');
  if (from === to) return ok(`Slide index ${from} is already at index ${to}; nothing moved. Order: ${order()}.`);
  flushUserEdit();
  const [s] = slides.splice(from, 1);
  slides.splice(to, 0, s);
  aiCommit(ai, to, `Moved slide ${from + 1} to position ${to + 1}`);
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
  if (ai) showToast(`Showing slide ${i + 1}`, { ai: true });
  return ok(`Showing ${slideSummary(i)}.`, { index: i });
});

reg('duplicateSlide', '{"index":2}', (a, ai) => {
  const i = toIndex(pick(a, ['index', 'slide', 'slideIndex']), 'index', '{"index":2}');
  flushUserEdit();
  slides.splice(i + 1, 0, JSON.parse(JSON.stringify(slides[i])));
  aiCommit(ai, i + 1, `Duplicated slide ${i + 1}`);
  return ok(`Copied slide index ${i} to a new slide at index ${i + 1}. Deck: ${plural(slides.length, 'slide')}; the copy is selected.`, { index: i + 1, slideCount: slides.length });
});

reg('setSpeakerNotes', '{"index":0,"notes":"Welcome everyone; introduce the paper in one sentence."}', (a, ai) => {
  const i = toIndex(pick(a, ['index', 'slide', 'slideIndex']), 'index', '{"index":0,"notes":"..."}');
  const raw = pick(a, ['notes', 'note', 'text', 'speakerNotes']);
  if (raw === undefined) bad('notes is required: the speaker notes text (an empty string clears them).');
  const notes = asText(raw, 'notes');
  slides[i].notes = notes;
  aiCommit(ai, i, `Notes on slide ${i + 1}`);
  return ok(notes ? `Set speaker notes (${notes.length} chars) on ${slideSummary(i)}.` : `Cleared the speaker notes of ${slideSummary(i)}.`, { index: i });
});

reg('setTheme', '{"theme":"midnight"}', (a, ai) => {
  const raw = pick(a, ['theme', 'name', 'value']);
  if (raw === undefined) bad(`theme is required: one of ${THEME_NAMES.join(', ')}.`);
  const t = normTheme(raw);
  if (t === theme) return ok(`The theme is already "${t}"; nothing changed.`);
  const from = theme; theme = t;
  aiCommit(ai, slides.length ? currentIndex : null, `Theme: ${t}`);
  return ok(`Theme changed from "${from}" to "${t}" for all ${plural(slides.length, 'slide')}${slides.some((s) => s._chart || s._table) ? '; charts and tables were recoloured' : ''}.`, { theme: t });
});

reg('setAspectRatio', '{"aspectRatio":"4:3"}', (a, ai) => {
  const raw = pick(a, ['aspectRatio', 'aspect_ratio', 'ratio', 'aspect', 'value']);
  if (raw === undefined) bad(`aspectRatio is required: one of ${RATIO_NAMES.join(', ')}.`);
  const r = normRatio(raw);
  if (r === aspectRatio) return ok(`The aspect ratio is already ${r}; nothing changed.`);
  const from = aspectRatio; aspectRatio = r;
  aiCommit(ai, slides.length ? currentIndex : null, `Aspect ratio: ${r}`);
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
  aiCommit(ai, slides.length - 1, `Added embed slide ${slides.length}`);
  return ok(`Added embed slide at index ${slides.length - 1}. Deck: ${plural(slides.length, 'slide')}.${warnTail(warnings)}`, { index: slides.length - 1, slideCount: slides.length });
});

reg('addTable', '{"title":"Results","headers":["Model","BLEU","Cost"],"rows":[["Base","27.3","low"],["Big","28.4","high"]]}', (a, ai) => {
  const t = normTable(a);
  const slide = tableSlide(t, a);
  const nt = notesOf(a); if (nt) slide.notes = nt;
  flushUserEdit();
  slides.push(slide);
  aiCommit(ai, slides.length - 1, `Added table slide ${slides.length}`);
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
  aiCommit(ai, i, `Updated table on slide ${i + 1}`);
  const o = overflowNote(i);
  return ok(`Updated the table at ${slideSummary(i)}: ${changed.join(', ')}.${o ? ' ' + o : ''}${warnTail(warnings)}`, { index: i });
});

reg('addChart', '{"type":"bar","title":"BLEU score","data":{"labels":["Base","Big"],"datasets":[{"label":"EN-DE","values":[27.3,28.4]}]},"options":{"yMin":20,"showValues":true}}', (a, ai) => {
  const ch = normChart(a);
  const slide = chartSlide(ch, a);
  const nt = notesOf(a); if (nt) slide.notes = nt;
  flushUserEdit();
  slides.push(slide);
  aiCommit(ai, slides.length - 1, `Added ${ch.type} chart ${slides.length}`);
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
  aiCommit(ai, i, `Updated chart on slide ${i + 1}`);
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
  aiCommit(ai, 0, `Loaded "${clip(entry.name, 28)}"`);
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
