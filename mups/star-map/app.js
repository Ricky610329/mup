// ============================================================
// Star Map MUP — app.js — State, name resolution, MUP functions
// ============================================================
// Loaded last. Data: stars.js, constellations.js, deep-sky.js, catalog.js. Engine: astro.js, projection.js,
// overlays.js, render.js, interaction.js, settings.js.

// ---- Catalog objects ----
const stars = STARS.map(([name, ra, dec, mag, con, spec]) => ({
  kind: 'star', name, ra, dec, mag, con, spectral: spec || null,
  phase: Math.random() * Math.PI * 2, speed: 0.5 + Math.random() * 1.5
}));
const starByName = {};
stars.forEach((s) => { starByName[s.name.toLowerCase()] = s; });

const DSO_CON = { M31: 'And', M42: 'Ori', M45: 'Tau', M13: 'Her', M44: 'Cnc', M7: 'Sco', M8: 'Sgr', M20: 'Sgr', M27: 'Vul', M57: 'Lyr', M51: 'CVn', 'NGC 869': 'Per', 'NGC 884': 'Per', LMC: 'Dor', SMC: 'Tuc', 'NGC 5139': 'Cen', M22: 'Sgr' };
const DSO_TYPE = { galaxy: 'galaxy', nebula: 'nebula', cluster: 'open cluster', planetary: 'planetary nebula', globular: 'globular cluster' };
const dsos = DEEP_SKY.map((d) => ({ kind: 'dso', ...d, con: DSO_CON[d.name] || '' }));

// Of-date coordinates (precession) and unit vectors, refreshed when the clock moves by weeks
let coordEpoch = NaN, figCache = new Map();
function refreshCoords(force) {
  const t = nowMs();
  if (!force && Math.abs(t - coordEpoch) < 20 * 86400000) return;
  coordEpoch = t; figCache = new Map();
  for (const o of stars.concat(dsos)) {
    [o.raN, o.decN] = precessToDate(o.ra, o.dec, t);
    [o.sx, o.sy, o.sz] = raDecToSphere(o.raN, o.decN);
  }
}

// ---- Constellation figures (and asterisms) ----
const abbrOfKey = {};
{
  const conOfStar = {}; stars.forEach((s) => { conOfStar[s.name.toLowerCase()] = s.con; });
  for (const [k, c] of Object.entries(CONSTELLATIONS)) {
    const cnt = {}; [...new Set(c.lines.flat())].forEach((n) => { const a = conOfStar[n.toLowerCase()]; cnt[a] = (cnt[a] || 0) + 1; });
    abbrOfKey[k] = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0];
  }
}
const figures = {};
for (const [k, c] of Object.entries(CONSTELLATIONS)) figures[k] = { key: k, display: c.displayName, lines: c.lines, zh: CON_ZH[k] || [], abbr: abbrOfKey[k], asterism: false };
for (const [k, a] of Object.entries(ASTERISMS)) figures[k] = { key: k, display: k, lines: a.lines, zh: a.zh, abbr: '', asterism: true, note: a.note };
for (const f of Object.values(figures)) f.stars = [...new Set(f.lines.flat())].map((n) => starByName[n.toLowerCase()]).filter(Boolean);
function figureCentroid(f) {
  if (figCache.has(f.key)) return figCache.get(f.key);
  let ax = 0, ay = 0, az = 0;
  f.stars.forEach((s) => { ax += s.sx; ay += s.sy; az += s.sz; });
  const len = Math.hypot(ax, ay, az);
  const c = f.stars.length && len > 1e-6 ? [ax / len, ay / len, az / len] : null;
  figCache.set(f.key, c);
  return c;
}
function figureFov(f) {
  const st = f.stars;
  if (st.length < 2) return 30;
  let maxA = 0;
  for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) {
    const d = st[i].sx * st[j].sx + st[i].sy * st[j].sy + st[i].sz * st[j].sz;
    maxA = Math.max(maxA, Math.acos(Math.max(-1, Math.min(1, d))));
  }
  return Math.max(18, Math.min(85, maxA * (180 / Math.PI) * 2.3));
}

// ---- Background stars ----
const BG_STARS = Array.from({ length: 320 }, () => {
  const ra = Math.random() * 2 * Math.PI, dec = Math.asin(2 * Math.random() - 1);
  return { x: Math.cos(dec) * Math.cos(ra), y: Math.sin(dec), z: Math.cos(dec) * Math.sin(ra), r: 0.3 + Math.random() * 0.7, alpha: 0.2 + Math.random() * 0.4, phase: Math.random() * Math.PI * 2, speed: 0.3 + Math.random() * 0.8 };
});

// ---- State ----
const DEFAULT_PLACE = { name: 'Taipei', lat: 25.03, lon: 121.56, tz: 'Asia/Taipei' };
let view = { lon: 0, lat: 0, fov: 60 };
const FOV_MIN = 10, FOV_MAX = 120;
let observer = { ...DEFAULT_PLACE };
const defaultOverlays = () => ({ ecliptic: false, milkyway: false, horizon: true, constellations: true, labels: true });
let overlays = defaultOverlays();
let horizonLock = false;
const activeConstellations = new Map();   // key -> { revealStart, fadeOutStart }
const markers = new Map();                // key -> { ref, label, start, duration, color }
let nav = null;
let selectedObj = null;                   // object the user last clicked

const canvas = document.getElementById('starCanvas');
const ctx = canvas.getContext('2d');
function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
  canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
resize();
new ResizeObserver(resize).observe(canvas);

// ---- Place / time labels ----
const hemi = (v, pos, neg) => `${Math.abs(v).toFixed(1)}°${v >= 0 ? pos : neg}`;
const placeText = () => `${observer.name ? observer.name + ' ' : ''}${hemi(observer.lat, 'N', 'S')} ${hemi(observer.lon, 'E', 'W')}`;
const formatClockLocal = (ms) => formatClock(ms);
// Display-only helpers: what the person reads is Traditional Chinese; placeText / formatLocal / compassName stay English for the model.
const PHASE_ZH = { 'day': '白天', 'civil twilight': '民用曙暮光', 'nautical twilight': '航海曙暮光', 'astronomical twilight': '天文曙暮光', 'night': '夜晚' };
const COMPASS_ZH = ['北', '北北東', '東北', '東北東', '東', '東南東', '東南', '南南東', '南', '南南西', '西南', '西南西', '西', '西北西', '西北', '北北西'];
const compassZh = (az) => COMPASS_ZH[Math.round(norm360(az) / 22.5) % 16];
const hemiZh = (v, pos, neg) => `${v >= 0 ? pos : neg} ${Math.abs(v).toFixed(1)}°`;
const placeZhName = () => { const q = PLACES.find((x) => x[0][0] === observer.name); const zh = q && q[0].find((n) => /[㐀-鿿]/.test(n)); return zh || observer.name || ''; };
const placeZh = () => (placeZhName() ? placeZhName() + '，' : '') + hemiZh(observer.lat, '北緯', '南緯') + '，' + hemiZh(observer.lon, '東經', '西經');
const timeZh = (ms, withZone = true) => { const q = localParts(ms); return `${q.y} 年 ${q.mo} 月 ${q.d} 日 ${pad2(q.h)}:${pad2(q.mi)}` + (withZone ? `（${offsetLabel(observerOffsetMin(ms))}）` : ''); };
// Status line: place, time and sky phase; a model action shows as a short note with a highlighter square for 4 seconds.
let capHtml = '', statusNote = '', statusNoteTimer = null;
function renderStatus() {
  document.getElementById('statusLine').classList.toggle('note', !!statusNote);
  const t = document.getElementById('statusText');
  if (statusNote) t.textContent = statusNote; else t.innerHTML = capHtml;
}
function aiNote(text) { statusNote = text; renderStatus(); clearTimeout(statusNoteTimer); statusNoteTimer = setTimeout(() => { statusNote = ''; renderStatus(); }, 4000); }
// What the person reads in the status line: icons with a place, the sky's phase and live or fixed time. The tool row carries the clock itself.
const placeShortZh = () => placeZhName() || `${Math.abs(observer.lat).toFixed(1)}°${observer.lat >= 0 ? 'N' : 'S'} ${Math.abs(observer.lon).toFixed(1)}°${observer.lon >= 0 ? 'E' : 'W'}`;
function updateCaption() {
  const ms = nowMs(), sun = sunState(ms), q = localParts(ms), live = simTime === null;
  capHtml = `<span class="st"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg><span>${placeShortZh()}</span></span>` +
    `<span class="st phase">${sun.phase === 'day' ? '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>' : '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/></svg>'}<span>${PHASE_ZH[sun.phase] || sun.phase}</span></span>` +
    `<span class="st">${live ? '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="1"/></svg>' : '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>'}<span>${live ? '即時' : '固定'}</span></span>`;
  renderStatus();
  document.getElementById('trTime').textContent = `${pad2(q.h)}:${pad2(q.mi)}`;
  document.getElementById('trDate').textContent = `${q.mo}/${q.d}`;
  document.getElementById('timeReadout').title = `${timeZh(ms)}（${live ? '即時' : '固定時間'}）`;
  document.getElementById('timeNow').classList.toggle('active', live);
}
setInterval(updateCaption, 1000);

// ---- View helpers ----
function viewEquatorial(v) {
  v = v || view;
  if (!horizonLock) return { ra: ((v.lon * 12 / Math.PI) % 24 + 24) % 24, dec: v.lat / DEG };
  return equatorialFromAltAz(v.lat / DEG, norm360(90 - v.lon / DEG), nowMs());
}
function viewAltAz(v) {
  v = v || view;
  if (horizonLock) return { alt: v.lat / DEG, az: norm360(90 - v.lon / DEG) };
  return altAzAt(((v.lon * 12 / Math.PI) % 24 + 24) % 24, v.lat / DEG, nowMs());
}
// The view as it will be when any animation has finished
function viewTarget() { return nav ? { lon: nav.targetLon, lat: nav.targetLat, fov: nav.targetFov } : view; }
function targetViewCoords(sx, sy, sz) {
  if (horizonLock) { const [lx, ly, lz] = celestialToLocal(sx, sy, sz); return { lon: Math.atan2(lz, lx), lat: Math.atan2(ly, Math.sqrt(lx * lx + lz * lz)) }; }
  return sphereToLonLat(sx, sy, sz);
}
function altAzToView(alt, az) {
  if (horizonLock) return localViewFromAltAz(alt, az);
  const q = equatorialFromAltAz(alt, az, nowMs());
  return { lon: q.ra * Math.PI / 12, lat: q.dec * DEG };
}
function animateNav(timestamp) {
  if (!nav) return;
  const t = Math.min(1, (timestamp - nav.startTime) / nav.duration);
  const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  let dLon = nav.targetLon - nav.startLon;
  while (dLon > Math.PI) dLon -= 2 * Math.PI;
  while (dLon < -Math.PI) dLon += 2 * Math.PI;
  view.lon = nav.startLon + dLon * ease;
  view.lat = nav.startLat + (nav.targetLat - nav.startLat) * ease;
  view.fov = nav.startFov + (nav.targetFov - nav.startFov) * ease;
  if (t >= 1) { nav = null; queueState(); }
}
function navigateTo(lon, lat, fov, duration = 700) {
  fov = Math.max(FOV_MIN, Math.min(FOV_MAX, fov));
  lat = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, lat));
  nav = { startLon: view.lon, startLat: view.lat, startFov: view.fov, targetLon: lon, targetLat: lat, targetFov: fov, startTime: performance.now(), duration };
  velocity.dLon = 0; velocity.dLat = 0; zoomVelocity = 0;
  queueState();
}
function setViewToLocalSky(animate) {
  const az = observer.lat >= 0 ? 180 : 0;
  const v = altAzToView(45, az);
  if (animate) navigateTo(v.lon, v.lat, 60, 900);
  else { nav = null; view.lon = v.lon; view.lat = v.lat; view.fov = 60; }
}
function setHorizonLock(enabled) {
  if (horizonLock === enabled) return;
  const eq = viewEquatorial(), aa = viewAltAz();   // keep looking at the same piece of sky
  horizonLock = enabled;
  if (enabled) { const v = localViewFromAltAz(aa.alt, aa.az); view.lon = v.lon; view.lat = v.lat; }
  else { view.lon = eq.ra * Math.PI / 12; view.lat = eq.dec * DEG; }
  nav = null;
  if (window._syncSettingsUI) window._syncSettingsUI();
  queueState();
}

// ---- Markers (labelled rings) ----
function eqOfRef(ref) {
  if (ref.kind === 'star' || ref.kind === 'dso') return { ra: ref.raN, dec: ref.decN };
  if (ref.kind === 'sun') return sunEquatorial(nowMs());
  if (ref.kind === 'figure') { const c = figureCentroid(ref.fig); if (!c) return null; const ll = sphereToLonLat(c[0], c[1], c[2]); return { ra: norm360(ll.lon / DEG) / 15, dec: ll.lat / DEG }; }
  if (ref.kind === 'altaz') return equatorialFromAltAz(ref.alt, ref.az, nowMs());
  return null;
}
function markerSphere(m) { const q = eqOfRef(m.ref); return q ? raDecToSphere(q.ra, q.dec) : null; }
function markerTitle(m) {
  const r = m.ref;
  if (r.kind === 'star') return starZh(r) || r.name;
  if (r.kind === 'dso') return (r.zh && r.zh[0]) || r.common;
  if (r.kind === 'figure') return r.fig.zh[0] || r.fig.display;
  if (r.kind === 'sun') return '太陽';
  return m.labelZh || m.label;
}
function markerLabel(m) {
  const q = eqOfRef(m.ref);
  if (!q) return [markerTitle(m), ''];
  const aa = altAzAt(q.ra, q.dec, nowMs());
  m.below = aa.alt < 0;
  return [markerTitle(m), `仰角 ${Math.round(aa.alt)}° ${compassZh(aa.az)}${m.below ? '，在地平線下' : ''}`];
}
function addMarker(key, ref, label, seconds, color, labelZh) {
  markers.set(key, { ref, label, labelZh, start: performance.now(), duration: seconds ? seconds * 1000 : 0, color });
}
// The AI's marks are highlighter yellow; the person's own selection is ink-light (the sky is always dark).
const callerColor = (ai) => (ai ? '#FFD84A' : '#E9EDF2');

// ---- Info card ----
const infoCard = document.getElementById('infoCard'), infoTitle = document.getElementById('infoTitle'), infoText = document.getElementById('infoText'), infoActions = document.getElementById('infoActions');
function showInfo(title, text, actions) {
  infoTitle.textContent = title; infoText.textContent = text; infoActions.innerHTML = '';
  (actions || []).forEach(({ label, handler }) => {
    const btn = document.createElement('button'); btn.className = 'btn sm'; btn.type = 'button'; btn.innerHTML = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg><span></span>'; btn.lastChild.textContent = label; btn.addEventListener('click', handler); infoActions.appendChild(btn);
  });
  infoCard.classList.remove('hidden');
}
function hideInfo() { infoCard.classList.add('hidden'); }

// ---- Constellations on/off ----
function hideAllConstellations() { const now = performance.now(); activeConstellations.forEach((v) => { if (!v.fadeOutStart) v.fadeOutStart = now; }); }
function showFigure(key, ai) {
  const now = performance.now();
  activeConstellations.forEach((v, k) => { if (k !== key && !v.fadeOutStart) v.fadeOutStart = now; });
  activeConstellations.set(key, { revealStart: now, fadeOutStart: null, ai: !!ai });
}

// =====================================================================
// Name resolution
// =====================================================================
const plain = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '');
const lc = (s) => plain(String(s).trim().toLowerCase().replace(/[‘’“”]/g, "'")).replace(/\s+/g, ' ');
const hasCJK = (s) => /[㐀-鿿]/.test(s);
const starIdx = new Map(), dsoIdx = new Map(), figIdx = new Map(), regionIdx = new Map();
const greekName = (s) => s.replace(/[α-ω]/g, (c) => ' ' + (GREEK[c] || c) + ' ').replace(/\s+/g, ' ').trim();
stars.forEach((s) => { starIdx.set(lc(s.name), s); });
for (const [n, st] of Object.entries(STAR_ALIASES)) { const s = starByName[st.toLowerCase()]; if (s) starIdx.set(lc(n), s); }
for (const [n, zh] of Object.entries(STAR_ZH)) { const s = starByName[n.toLowerCase()]; if (s) zh.forEach((z) => starIdx.set(z, s)); }
for (const [n, b] of Object.entries(BAYER)) { const s = starByName[n.toLowerCase()]; if (s) starIdx.set(b, s); }
dsos.forEach((d) => {
  dsoIdx.set(lc(d.name), d); dsoIdx.set(lc(d.name).replace(/\s/g, ''), d); dsoIdx.set(lc(d.common), d);
  const info = DSO_INFO[d.name] || { aliases: [], zh: [] };
  info.aliases.forEach((a) => dsoIdx.set(lc(a), d)); info.zh.forEach((z) => dsoIdx.set(z, d));
  d.zh = info.zh;
});
for (const f of Object.values(figures)) {
  figIdx.set(lc(f.key), f); figIdx.set(lc(f.display), f);
  if (f.abbr) figIdx.set(lc(f.abbr), f);
  f.zh.forEach((z) => figIdx.set(z, f));
  if (f.asterism) (ASTERISMS[f.key].aliases || []).forEach((a) => figIdx.set(lc(a), f));
}
for (const [n, key] of Object.entries(CON_ALIASES)) { const f = figures[key]; if (f) figIdx.set(lc(n), f); }
for (const [abbr, [en]] of Object.entries(IAU)) {
  if (figures[en] && !figures[en].asterism) continue;
  regionIdx.set(lc(en), abbr); regionIdx.set(lc(abbr), abbr);
}
const conName = (abbr) => (IAU[abbr] ? IAU[abbr][0] : abbr);
const conZh = (abbr) => { const en = conName(abbr); return CON_ZH[en] ? CON_ZH[en][0] : ''; };
const starZh = (s) => (STAR_ZH[s.name] ? STAR_ZH[s.name][0] : '');
const bayerOf = (s) => { const b = BAYER[s.name]; if (!b) return ''; const [g, c] = b.split(' '); const sym = Object.keys(GREEK).find((k) => GREEK[k] === g) || g; return `${sym} ${c.charAt(0).toUpperCase()}${c.slice(1)}`; };

const PLANETS = { mercury: 'Mercury', venus: 'Venus', mars: 'Mars', jupiter: 'Jupiter', saturn: 'Saturn', uranus: 'Uranus', neptune: 'Neptune', pluto: 'Pluto', '水星': 'Mercury', '金星': 'Venus', '火星': 'Mars', '木星': 'Jupiter', '土星': 'Saturn', '天王星': 'Uranus', '海王星': 'Neptune', '冥王星': 'Pluto' };
const DIRS = { north: 0, '北': 0, '北方': 0, northeast: 45, '東北': 45, east: 90, '東': 90, '東方': 90, southeast: 135, '東南': 135, south: 180, '南': 180, '南方': 180, southwest: 225, '西南': 225, west: 270, '西': 270, '西方': 270, northwest: 315, '西北': 315 };

function editDistance(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 3) return 9;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
const POPULAR = ['Sirius', 'Betelgeuse', 'Vega', 'Polaris', 'Orion', 'Ursa Major', 'M42', 'Pleiades'];
function suggest(q) {
  const cands = [];
  const add = (name, key) => { const d = editDistance(q, key); const lim = key.length <= 3 ? 1 : Math.max(2, Math.floor(key.length * 0.34)); if (d <= lim || (q.length >= 3 && key.indexOf(q) >= 0)) cands.push([d, name]); };
  stars.forEach((s) => add(s.name, lc(s.name)));
  Object.values(figures).forEach((f) => add(f.display, lc(f.display)));
  dsos.forEach((d) => { add(d.name, lc(d.name)); add(d.common, lc(d.common)); });
  cands.sort((a, b) => a[0] - b[0] || a[1].length - b[1].length);
  const out = []; cands.forEach(([, n]) => { if (!out.includes(n) && out.length < 5) out.push(n); });
  return out;
}

// Returns { kind: 'star'|'dso'|'figure'|'region'|'sun'|'direction'|'zenith'|'unsupported'|'ambiguous'|'none', ... }
function resolve(raw, prefer) {
  if (typeof raw !== 'string' || !raw.trim()) return { kind: 'none', empty: true, suggestions: [] };
  const text = raw.trim();
  let q = lc(text);
  q = q.replace(/^(the|a|an)\s+/, '').replace(/\s+(constellation|constellations)$/, '').replace(/^(constellation|star|planet)\s+(of\s+)?/, '');
  const cjk = hasCJK(text);
  if (/^(sun|sol)$/.test(q) || text === '太陽' || text === '日' || text === '太阳') return { kind: 'sun' };
  if (/^(moon|luna|full moon|new moon)$/.test(q) || /^(月亮|月球|月)$/.test(text)) return { kind: 'unsupported', what: 'the Moon' };
  if (PLANETS[q] || PLANETS[text]) return { kind: 'unsupported', what: PLANETS[q] || PLANETS[text], planet: true };
  if (/^(zenith|overhead|straight up|directly overhead|up)$/.test(q) || /^(天頂|頭頂|正上方)$/.test(text)) return { kind: 'zenith' };
  const dirKey = q.replace(/^(due\s+)?/, '').replace(/\s*(horizon|sky|direction)$/, '').replace(/[-\s]/g, '');
  if (DIRS[dirKey] !== undefined) return { kind: 'direction', name: dirKey, az: DIRS[dirKey] };
  if (DIRS[text] !== undefined) return { kind: 'direction', name: text, az: DIRS[text] };
  if (/^(milky way|milkyway|galaxy)$/.test(q) || text === '銀河' || text === '銀河系') return { kind: 'unsupported', what: 'the Milky Way as a target', milky: true };
  let m = /^(?:m|messier)\s*0*(\d{1,3})$/.exec(q);
  if (m) { const d = dsoIdx.get('m' + m[1]); return d ? { kind: 'dso', obj: d } : { kind: 'unsupported', what: `Messier ${m[1]}`, catalog: true }; }
  m = /^ngc\s*0*(\d{1,4})$/.exec(q);
  if (m) { const d = dsoIdx.get('ngc' + m[1]) || dsoIdx.get('ngc ' + m[1]); return d ? { kind: 'dso', obj: d } : { kind: 'unsupported', what: `NGC ${m[1]}`, catalog: true }; }
  m = /^(hr|hd|hip|hipparcos|sao|bsc)\s*\d+$/.exec(q);
  if (m) return { kind: 'unsupported', what: raw.trim(), catalog: true };
  const key = cjk ? text : q;
  if (starIdx.has(key)) return { kind: 'star', obj: starIdx.get(key) };
  if (dsoIdx.has(key)) return { kind: 'dso', obj: dsoIdx.get(key) };
  if (figIdx.has(key)) return { kind: 'figure', fig: figIdx.get(key) };
  if (regionIdx.has(key)) return { kind: 'region', abbr: regionIdx.get(key) };
  if (!cjk) {
    const g = greekName(q);
    const bm = /^(\w+)\s+(.+)$/.exec(g);
    if (bm && Object.values(GREEK).includes(bm[1])) {
      const rest = bm[2];
      const ab = Object.keys(IAU).find((a) => lc(a) === rest || lc(IAU[a][1]) === rest || lc(IAU[a][0]) === rest);
      if (ab) {
        const s = starIdx.get(`${bm[1]} ${lc(ab)}`);
        if (s) return { kind: 'star', obj: s };
        return { kind: 'none', suggestions: stars.filter((x) => x.con === ab).sort((a, b) => a.mag - b.mag).slice(0, 4).map((x) => x.name), note: `${bm[1]} ${ab} is not in this map's star list.` };
      }
    }
  }
  if (cjk) {
    if (figIdx.has(text + '座')) return { kind: 'figure', fig: figIdx.get(text + '座') };
    let best = null;
    const consider = (idx, kind) => idx.forEach((v, k) => { if (hasCJK(k) && k.length >= 2 && text.includes(k) && (!best || k.length > best.len)) best = { len: k.length, res: kind === 'figure' ? { kind, fig: v } : { kind, obj: v } }; });
    consider(starIdx, 'star'); consider(dsoIdx, 'dso'); consider(figIdx, 'figure');
    if (best) return best.res;
  } else if (q.length >= 3) {
    const hits = new Map();
    const take = (idx, kind) => idx.forEach((v, k) => { if (!hasCJK(k) && k.startsWith(q)) hits.set(kind + ':' + (v.name || v.key), { kind, v }); });
    take(starIdx, 'star'); take(dsoIdx, 'dso'); take(figIdx, 'figure');
    if (prefer === 'figure' && hits.size > 1) { const figs = [...hits.values()].filter((h) => h.kind === 'figure'); if (figs.length === 1) { hits.clear(); hits.set('f', figs[0]); } }
    if (hits.size === 1) { const h = [...hits.values()][0]; return h.kind === 'figure' ? { kind: 'figure', fig: h.v } : { kind: h.kind, obj: h.v }; }
    if (hits.size > 1 && hits.size <= 8) return { kind: 'ambiguous', options: [...hits.values()].map((h) => h.v.display || h.v.name) };
    let best = null;
    const scan = (idx, kind) => idx.forEach((v, k) => { if (!hasCJK(k) && k.length >= 4 && new RegExp('(^|[^a-z])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z]|$)').test(q) && (!best || k.length > best.len)) best = { len: k.length, res: kind === 'figure' ? { kind, fig: v } : { kind, obj: v } }; });
    scan(starIdx, 'star'); scan(dsoIdx, 'dso'); scan(figIdx, 'figure');
    if (best) return best.res;
  }
  return { kind: 'none', suggestions: suggest(q) };
}

function notFoundMessage(raw, r, what) {
  if (r.kind === 'ambiguous') return `"${raw}" matches several names: ${r.options.join(', ')}. Use one of them.`;
  if (r.kind === 'unsupported') {
    if (r.planet) return `${r.what} is not in this map's data (it has the Sun, 325 stars, 39 constellations and 17 deep-sky objects, but no planets or Moon), so it cannot be shown or located here. The planets lie close to the ecliptic: toggleOverlay {"overlay":"ecliptic","visible":true} draws that line. Try a star such as Sirius or Betelgeuse, or a constellation such as Orion, instead.`;
    if (r.catalog) return `${r.what} is not in this map's data (only 17 deep-sky objects are catalogued: M7, M8, M13, M20, M22, M27, M31, M42, M44, M45, M51, M57, NGC 869, NGC 884, NGC 5139, the Large and Small Magellanic Clouds). Try one of those, a named star, or a constellation.`;
    if (r.milky) return 'The Milky Way is a band overlay, not an object: toggleOverlay {"overlay":"milkyway","visible":true} shows it. For a target try a constellation along it such as Cygnus, Sagittarius or Scorpius.';
    return `${r.what} is not in this map's data (no Moon or planets; the Sun is available as "Sun"). Try a named star, a constellation or a deep-sky object such as M31.`;
  }
  const sug = (r.suggestions && r.suggestions.length ? r.suggestions : POPULAR);
  return `${r.note ? r.note + ' ' : ''}"${raw}" is not in this map's data${what ? ` as ${what}` : ''}. ${r.suggestions && r.suggestions.length ? 'Did you mean' : 'Try for example'}: ${sug.join(', ')}. Names can be English or Chinese (e.g. 'Rigel', '織女星', 'Ursa Major', '獵戶座', 'M31').`;
}

// =====================================================================
// Facts
// =====================================================================
const fmtMag = (m) => m.toFixed(2);
const eqText = (ra, dec) => `RA ${ra.toFixed(2)}h Dec ${dec >= 0 ? '+' : ''}${dec.toFixed(1)}°`;
function dayNote(aa, sun) { return aa.alt > 0 && sun.alt > -6 ? ' The Sun is up or nearly up, so in a real sky it would be hidden by daylight.' : ''; }
function positionFacts(q) {
  const t = nowMs(), aa = altAzAt(q.ra, q.dec, t), sun = sunState(t), rs = riseSetTransit(q.ra, q.dec, t);
  const above = aa.alt >= 0;
  let s = `At ${placeText()} on ${formatLocal(t)}: altitude ${aa.alt.toFixed(0)}°, azimuth ${aa.az.toFixed(0)}° (${compassName(aa.az)}), ${above ? 'ABOVE the horizon' : 'BELOW the horizon (not visible)'}.`;
  if (rs.alwaysUp) s += ' It stays above the horizon all day (circumpolar here).';
  else if (rs.neverUp) s += ' It never rises at this latitude.';
  else {
    const bits = [];
    if (rs.rise) bits.push(`rises ${formatClock(rs.rise)}`);
    bits.push(`highest ${formatClock(rs.transit)} (altitude ${rs.maxAlt.toFixed(0)}°)`);
    if (rs.set) bits.push(`sets ${formatClock(rs.set)}`);
    s += ` Next 24 h (local time): ${bits.join(', ')}.`;
  }
  s += dayNote(aa, sun);
  return { text: s, data: { altitude: +aa.alt.toFixed(1), azimuth: +aa.az.toFixed(1), direction: compassName(aa.az), aboveHorizon: above, rise: rs.rise ? formatClock(rs.rise) : null, set: rs.set ? formatClock(rs.set) : null } };
}
function describeStar(s) {
  const b = bayerOf(s), zh = starZh(s);
  const names = [s.name, zh, b && b !== s.name ? b : ''].filter(Boolean);
  const pf = positionFacts({ ra: s.raN, dec: s.decN });
  const text = `${names.join(' / ')} is a star in ${conName(s.con)}${conZh(s.con) ? ' (' + conZh(s.con) + ')' : ''}, magnitude ${fmtMag(s.mag)}${s.spectral ? `, spectral class ${s.spectral}` : ''}, ${eqText(s.ra, s.dec)} (J2000). ${pf.text}`;
  return { text, data: Object.assign({ type: 'star', name: s.name, chinese: zh || null, constellation: conName(s.con), magnitude: s.mag, spectral: s.spectral, ra: s.ra, dec: s.dec }, pf.data), pf };
}
function describeDso(d) {
  const pf = positionFacts({ ra: d.raN, dec: d.decN });
  const zh = d.zh && d.zh[0] ? ` / ${d.zh[0]}` : '';
  const text = `${d.name} ${d.common}${zh} is a ${DSO_TYPE[d.type] || d.type} in ${conName(d.con)}${conZh(d.con) ? ' (' + conZh(d.con) + ')' : ''}, magnitude ${fmtMag(d.mag)}, ${eqText(d.ra, d.dec)} (J2000). ${pf.text}`;
  return { text, data: Object.assign({ type: d.type, name: d.name, commonName: d.common, constellation: conName(d.con), magnitude: d.mag, ra: d.ra, dec: d.dec }, pf.data), pf };
}
function nearestFigure(ra, dec, maxDeg) {
  const v = raDecToSphere(ra, dec); let best = null, bd = 1e9;
  for (const f of Object.values(figures)) {
    if (f.asterism) continue;
    const c = figureCentroid(f); if (!c) continue;
    const d = Math.acos(Math.max(-1, Math.min(1, v[0] * c[0] + v[1] * c[1] + v[2] * c[2]))) / DEG;
    if (d < bd) { bd = d; best = f; }
  }
  return best && bd <= (maxDeg || 40) ? { fig: best, deg: bd } : null;
}
function describeSun() {
  const t = nowMs(), eq = sunEquatorial(t), ss = sunState(t), rs = riseSetTransit(eq.ra, eq.dec, t);
  const n = nearestFigure(eq.ra, eq.dec, 30);
  const text = `The Sun at ${placeText()} on ${formatLocal(t)}: altitude ${ss.alt.toFixed(0)}°, azimuth ${ss.az.toFixed(0)}° (${compassName(ss.az)}), ${ss.alt > 0 ? 'above' : 'below'} the horizon (${ss.phase}). It is currently in the direction of ${n ? n.fig.display : 'the zodiac band'}${rs.rise ? `; sunrise about ${formatClock(rs.rise)}` : ''}${rs.set ? `, sunset about ${formatClock(rs.set)}` : ''}.`;
  return { text, data: { type: 'sun', altitude: +ss.alt.toFixed(1), azimuth: +ss.az.toFixed(1), phase: ss.phase, aboveHorizon: ss.alt > 0 } };
}
function describeFigure(f) {
  const t = nowMs(), c = figureCentroid(f);
  const ll = sphereToLonLat(c[0], c[1], c[2]), ra = norm360(ll.lon / DEG) / 15, dec = ll.lat / DEG;
  const pf = positionFacts({ ra, dec });
  const up = f.stars.filter((s) => altAzAt(s.raN, s.decN, t).alt > 0).length;
  const sorted = f.stars.slice().sort((a, b) => a.mag - b.mag);
  const bright = sorted.slice(0, 4).map((s) => `${s.name}${starZh(s) ? ' ' + starZh(s) : ''} (${fmtMag(s.mag)})`).join(', ');
  const zh = f.zh[0] ? ` (${f.zh[0]})` : '';
  const title = f.asterism ? `${f.display}${zh}, an ${f.note}` : `${f.display}${zh}${f.abbr ? ` [${f.abbr}]` : ''}`;
  const text = `${title}: ${f.stars.length} catalogued stars joined by ${f.lines.length} lines; brightest ${bright}. Its centre is at ${eqText(ra, dec)}; ${up} of its ${f.stars.length} stars are above the horizon now. ${pf.text.replace(/^At /, 'Centre: at ')}`;
  return { text, data: Object.assign({ type: f.asterism ? 'asterism' : 'constellation', name: f.display, chinese: f.zh[0] || null, abbreviation: f.abbr || null, stars: f.stars.length, starsAboveHorizon: up, brightest: sorted.slice(0, 4).map((s) => s.name) }, pf.data), pf, ra, dec };
}
function describeRegion(abbr) {
  const st = stars.filter((s) => s.con === abbr).sort((a, b) => a.mag - b.mag);
  const name = conName(abbr);
  if (!st.length) return { text: `${name} is a constellation, but no stars of it are in this map's data.`, data: { type: 'constellation', name, stars: 0 }, none: true };
  let ax = 0, ay = 0, az = 0; st.forEach((s) => { ax += s.sx; ay += s.sy; az += s.sz; });
  const len = Math.hypot(ax, ay, az), c = [ax / len, ay / len, az / len], ll = sphereToLonLat(c[0], c[1], c[2]);
  const ra = norm360(ll.lon / DEG) / 15, dec = ll.lat / DEG, pf = positionFacts({ ra, dec });
  const text = `${name}${conZh(abbr) ? ' (' + conZh(abbr) + ')' : ''} [${abbr}]: this map has no line figure for it, only ${st.length} catalogued star${st.length > 1 ? 's' : ''} (brightest ${st.slice(0, 3).map((s) => `${s.name} ${fmtMag(s.mag)}`).join(', ')}). ${pf.text.replace(/^At /, 'Centre of those stars: at ')}`;
  return { text, data: Object.assign({ type: 'constellation', name, abbreviation: abbr, stars: st.length, lineFigure: false }, pf.data), pf, c, ra, dec, stars: st };
}
function describeResolved(r) {
  if (r.kind === 'star') return describeStar(r.obj);
  if (r.kind === 'dso') return describeDso(r.obj);
  if (r.kind === 'figure') return describeFigure(r.fig);
  if (r.kind === 'region') return describeRegion(r.abbr);
  if (r.kind === 'sun') return describeSun();
  return null;
}

// =====================================================================
// State reporting (updateState / notifyInteraction)
// =====================================================================
const onOff = (b) => (b ? 'on' : 'off');
function viewSnapshot() {
  const vt = viewTarget(), aa = viewAltAz(vt), eq = viewEquatorial(vt), t = nowMs();
  const near = nearestFigure(eq.ra, eq.dec, 45);
  const cv = raDecToSphere(eq.ra, eq.dec), rad = Math.max(8, vt.fov / 2 * 0.85) * DEG;
  const ang = (o) => Math.acos(Math.max(-1, Math.min(1, o.sx * cv[0] + o.sy * cv[1] + o.sz * cv[2])));
  const inView = stars.filter((s) => s.mag < 3.2 && ang(s) < rad).sort((a, b) => a.mag - b.mag).slice(0, 8).map((s) => s.name);
  const dsoIn = dsos.filter((d) => ang(d) < rad).map((d) => d.name);
  return { aa, eq, fov: vt.fov, near, inView, dsoIn, sun: sunState(t) };
}
const activeNames = () => [...activeConstellations.entries()].filter(([, x]) => !x.fadeOutStart).map(([k]) => k);
function stateSummary() {
  const v = viewSnapshot(), act = activeNames();
  return `${placeText()}, ${formatLocal(nowMs())}${simTime === null ? ' (live)' : ' (frozen)'}; Sun ${v.sun.phase} (alt ${v.sun.alt.toFixed(0)}°). Looking ${compassName(v.aa.az)} (az ${v.aa.az.toFixed(0)}°) at altitude ${v.aa.alt.toFixed(0)}°, FOV ${v.fov.toFixed(0)}°${v.near ? `, near ${v.near.fig.display}` : ''}${v.inView.length ? `; bright stars in view: ${v.inView.slice(0, 5).join(', ')}` : ''}.` +
    (act.length ? ` Showing: ${act.join(', ')}.` : '') + (selectedObj ? ` User selected: ${selectedObj.name}.` : '');
}
function stateData() {
  const v = viewSnapshot();
  return { observer: { name: observer.name, lat: observer.lat, lon: observer.lon, timeZone: observer.tz || offsetLabel(observerOffsetMin()) }, timeUtc: isoUtc(nowMs()), timeLocal: formatLocal(nowMs()), clock: simTime === null ? 'live' : 'frozen', sun: { altitude: +v.sun.alt.toFixed(1), phase: v.sun.phase }, center: { ra: +v.eq.ra.toFixed(2), dec: +v.eq.dec.toFixed(2), altitude: +v.aa.alt.toFixed(1), azimuth: +v.aa.az.toFixed(1), direction: compassName(v.aa.az) }, fov: +v.fov.toFixed(1), horizonLock, overlays: { ...overlays }, activeConstellations: activeNames(), selected: selectedObj ? selectedObj.name : null };
}
function stateBrief() { const s = sunState(nowMs()); return { place: placeText(), timeLocal: formatLocal(nowMs()), timeUtc: isoUtc(nowMs()), clock: simTime === null ? 'live' : 'frozen', sunAltitude: +s.alt.toFixed(1), sunPhase: s.phase }; }
let stateTimer = null;
function queueState() { clearTimeout(stateTimer); stateTimer = setTimeout(() => { mup.updateState(stateSummary(), stateData()); }, 250); }

// User-driven changes are reported to the model (never the model's own calls)
let viewTimer = null, viewKind = null;
function flushViewActivity() { if (viewTimer) { clearTimeout(viewTimer); viewTimer = null; reportView(); } }
function userViewActivity(kind) {
  viewKind = viewKind && viewKind !== kind ? 'both' : kind;
  clearTimeout(viewTimer);
  viewTimer = setTimeout(() => { viewTimer = null; reportView(); }, 700);
}
function reportView() {
  {
    const k = viewKind; viewKind = null;
    if (!k) return;
    const v = viewSnapshot();
    mup.notifyInteraction('view', `User ${k === 'zoom' ? 'zoomed' : k === 'both' ? 'panned and zoomed' : 'panned'} the sky: now looking ${compassName(v.aa.az)} (az ${v.aa.az.toFixed(0)}°) at altitude ${v.aa.alt.toFixed(0)}°, FOV ${v.fov.toFixed(0)}°${v.near ? `, near ${v.near.fig.display}` : ''}${v.inView.length ? `; bright stars in view: ${v.inView.slice(0, 5).join(', ')}` : ''}.`, { center: { altitude: +v.aa.alt.toFixed(1), azimuth: +v.aa.az.toFixed(1), ra: +v.eq.ra.toFixed(2), dec: +v.eq.dec.toFixed(2) }, fov: +v.fov.toFixed(1), constellation: v.near ? v.near.fig.display : null, inView: v.inView });
    queueState();
  }
}
function notifyUser(action, text, data) { flushViewActivity(); mup.notifyInteraction(action, text, data); queueState(); }

// =====================================================================
// MUP functions
// =====================================================================
class UserError extends Error {}
const bad = (m) => { throw new UserError(m); };
const ok = (text, data) => ({ content: [{ type: 'text', text }].concat(data ? [{ type: 'data', data }] : []), isError: false });
const fail = (text) => ({ content: [{ type: 'text', text: 'Error: ' + text }], isError: true });
const argsOf = (raw) => {
  if (raw == null) return {};
  if (typeof raw === 'string') { try { const v = JSON.parse(raw); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch (e) { /* plain string */ } return { _text: raw }; }
  return (typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
};
const pick = (a, keys) => { for (const k of keys) if (a[k] !== undefined && a[k] !== null && a[k] !== '') return a[k]; return undefined; };
function reg(name, example, handler) {
  mup.registerFunction(name, async (raw, source) => {
    try { const res = await handler(argsOf(raw), source !== 'user'); if (source !== 'user') document.getElementById('hint').classList.add('hidden'); return res; }
    catch (e) {
      if (e instanceof UserError) return fail(e.message + (e.plain || !example ? '' : ' Example: ' + example));
      console.warn('star-map: unexpected failure in ' + name, e);
      return fail(`${name} could not be completed because of an unexpected problem; the map was left as it was. Check the arguments against the schema. Example: ${example}`);
    }
  });
}
const strArg = (a, keys, label) => {
  let v = pick(a, keys.concat(['_text']));
  if (v === undefined) bad(`${label} is required: a non-empty string.`);
  if (typeof v !== 'string') { if (typeof v === 'number') v = String(v); else bad(`${label} must be a string, but got ${JSON.stringify(v)}.`); }
  return v;
};
function numArg(v, label, min, max) {
  let n = v;
  if (typeof n === 'string') {
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*°?\s*([NSEWnsew])?\s*$/.exec(n);
    if (!m) bad(`${label} must be a number in degrees, but got ${JSON.stringify(v)}.`);
    n = parseFloat(m[1]); if (m[2] && /[SsWw]/.test(m[2])) n = -n;
  }
  if (typeof n !== 'number' || !isFinite(n)) bad(`${label} must be a number in degrees, but got ${JSON.stringify(v)}.`);
  if (n < min || n > max) bad(`${label} must be between ${min} and ${max}, but got ${n}.`);
  return n;
}

// a marker + target view for a resolved object
function pointAt(r, zoom) {
  let ref, label, fov;
  if (r.kind === 'star') { ref = r.obj; label = r.obj.name + (starZh(r.obj) ? ' ' + starZh(r.obj) : ''); fov = 22; }
  else if (r.kind === 'dso') { ref = r.obj; label = r.obj.common + ' (' + r.obj.name + ')'; fov = 20; }
  else if (r.kind === 'sun') { ref = { kind: 'sun' }; label = 'Sun'; fov = 45; }
  else if (r.kind === 'figure') { ref = { kind: 'figure', fig: r.fig }; label = r.fig.display + (r.fig.zh[0] ? ' ' + r.fig.zh[0] : ''); fov = figureFov(r.fig); }
  const q = eqOfRef(ref), v = raDecToSphere(q.ra, q.dec);
  const lv = targetViewCoords(v[0], v[1], v[2]);
  if (zoom) fov = 60 / zoom;
  return { ref, label, lv, fov };
}

reg('showConstellation', '{"name":"Orion"}', (a, ai) => {
  const raw = strArg(a, ['name', 'constellation', 'target'], 'name');
  const r = resolve(raw, 'figure');
  if (r.kind === 'star' || r.kind === 'dso') {
    const con = conName(r.obj.con);
    bad(`"${raw}" is ${r.kind === 'star' ? 'a star' : 'a deep-sky object'}, not a constellation (it lies in ${con}${conZh(r.obj.con) ? ' / ' + conZh(r.obj.con) : ''}). Call showConstellation with "${con}" to draw that figure, or navigate / highlightStar to point at "${r.obj.name}".`);
  }
  if (r.kind === 'figure') {
    const d = describeFigure(r.fig), c = figureCentroid(r.fig);
    showFigure(r.fig.key, ai);
    const lv = targetViewCoords(c[0], c[1], c[2]);
    navigateTo(lv.lon, lv.lat, figureFov(r.fig));
    if (ai) aiNote(`顯示${r.fig.zh[0] || r.fig.display}`);
    return ok(`Showing ${d.text}`, d.data);
  }
  if (r.kind === 'region') {
    const d = describeRegion(r.abbr);
    if (d.none) bad(d.text);
    const lv = targetViewCoords(d.c[0], d.c[1], d.c[2]);
    navigateTo(lv.lon, lv.lat, 40);
    addMarker('region', { kind: 'altaz', ...altAzAt(d.ra, d.dec, nowMs()) }, conName(r.abbr), 6, callerColor(ai), conZh(r.abbr) || conName(r.abbr));
    if (ai) aiNote(`顯示${conZh(r.abbr) || conName(r.abbr)}`);
    return ok(`No line figure exists for ${conName(r.abbr)} in this map, so no lines are drawn; the view is centred on its catalogued stars instead. ${d.text}`, d.data);
  }
  bad(notFoundMessage(raw, r, 'a constellation'));
});

reg('navigate', '{"target":"Betelgeuse","zoom":3}', (a, ai) => {
  const raw = strArg(a, ['target', 'name', 'object', 'query'], 'target');
  let zoom;
  const zv = pick(a, ['zoom']);
  if (zv !== undefined) { zoom = Number(zv); if (!isFinite(zoom) || zoom <= 0) bad(`zoom must be a positive number (field of view = 60 degrees / zoom), but got ${JSON.stringify(zv)}.`); }
  const r = resolve(raw);
  if (r.kind === 'direction' || r.kind === 'zenith') {
    const az = r.kind === 'zenith' ? (observer.lat >= 0 ? 180 : 0) : r.az, alt = r.kind === 'zenith' ? 89.5 : 30;
    const lv = altAzToView(alt, az);
    navigateTo(lv.lon, lv.lat, zoom ? 60 / zoom : 85);
    const nm = r.kind === 'zenith' ? 'Zenith' : compassName(az);
    addMarker('dir', { kind: 'altaz', alt: r.kind === 'zenith' ? 90 : 0, az }, nm, 6, callerColor(ai), r.kind === 'zenith' ? '天頂' : compassZh(az));
    if (ai) aiNote(`望向${r.kind === 'zenith' ? '天頂' : compassZh(az)}`);
    const sun = sunState(nowMs());
    return ok(`Looking ${r.kind === 'zenith' ? 'straight up (zenith)' : `${compassName(az)} (azimuth ${az}°), altitude ${alt}°`} from ${placeText()} at ${formatLocal(nowMs())}. Sun: ${sun.phase}. Use findObject or whatsVisible to learn what is there.`, { direction: nm, azimuth: az, altitude: alt });
  }
  if (r.kind === 'region') {
    const d = describeRegion(r.abbr);
    if (d.none) bad(d.text);
    const lv = targetViewCoords(d.c[0], d.c[1], d.c[2]);
    navigateTo(lv.lon, lv.lat, zoom ? 60 / zoom : 40);
    return ok(`Turning to ${conName(r.abbr)} (no line figure in this map). ${d.text}`, d.data);
  }
  const d = describeResolved(r);
  if (!d) bad(notFoundMessage(raw, r));
  const p = pointAt(r, zoom);
  navigateTo(p.lv.lon, p.lv.lat, p.fov);
  const already = r.kind === 'figure' && activeConstellations.has(r.fig.key) && !activeConstellations.get(r.fig.key).fadeOutStart;
  if (!already) addMarker('target', p.ref, p.label, 9, callerColor(ai));
  if (ai) aiNote(`注視${markerTitle({ ref: p.ref })}`);
  if (r.kind === 'figure') return ok(`Turning to ${d.text} (marked on the sky; showConstellation draws its lines).`, d.data);
  return ok(`Turning to ${d.text} It is marked with a ring and label on the sky.`, d.data);
});

reg('findObject', '{"query":"Vega"}', (a) => {
  const raw = strArg(a, ['query', 'name', 'target', 'object'], 'query');
  const r = resolve(raw);
  if (r.kind === 'direction' || r.kind === 'zenith') bad(`"${raw}" is a direction, not an object. Use navigate to look that way, or whatsVisible to list what is up.`);
  const d = describeResolved(r);
  if (!d) bad(notFoundMessage(raw, r));
  return ok(d.text, d.data);
});

reg('highlightStar', '{"name":"Polaris","duration":8}', (a, ai) => {
  const raw = strArg(a, ['name', 'star', 'target', 'object'], 'name');
  let dur = 5;
  const dv = pick(a, ['duration', 'seconds']);
  if (dv !== undefined) { dur = Number(dv); if (!isFinite(dur) || dur < 1 || dur > 120) bad(`duration must be a number of seconds from 1 to 120, but got ${JSON.stringify(dv)}.`); }
  const r = resolve(raw);
  if (r.kind === 'figure' || r.kind === 'region') bad(`"${raw}" is a constellation, not a star or object. Use showConstellation to draw it.`);
  if (!(r.kind === 'star' || r.kind === 'dso' || r.kind === 'sun')) bad(notFoundMessage(raw, r, 'a star or deep-sky object'));
  const d = describeResolved(r), p = pointAt(r);
  addMarker('hl-' + (r.obj ? r.obj.name : 'sun'), p.ref, p.label, dur, callerColor(ai));
  if (ai) aiNote(`標示了${markerTitle({ ref: p.ref })}`);
  const vt = viewTarget(), ve = viewEquatorial(vt), c = raDecToSphere(ve.ra, ve.dec), qe = eqOfRef(p.ref), v = raDecToSphere(qe.ra, qe.dec);
  const inView = Math.acos(Math.max(-1, Math.min(1, v[0] * c[0] + v[1] * c[1] + v[2] * c[2]))) < vt.fov / 2 * DEG;
  return ok(`Marked ${p.label} for ${dur} s. ${d.text}${inView ? '' : ' It is outside the current field of view; call navigate to turn to it.'}`, d.data);
});

reg('hideConstellation', '{"name":"all"}', (a) => {
  const raw = strArg(a, ['name', 'constellation'], 'name');
  if (/^(all|everything|全部|所有)$/i.test(raw.trim())) {
    const n = activeNames().length;
    hideAllConstellations();
    return ok(n ? `Fading out ${n} highlighted constellation${n === 1 ? '' : 's'}.` : 'No constellation was highlighted. The faint background figures stay (toggleOverlay "constellations" hides those).');
  }
  const r = resolve(raw, 'figure');
  if (r.kind !== 'figure') bad(`"${raw}" is not a constellation name${r.kind === 'none' && r.suggestions.length ? ` (did you mean ${r.suggestions.join(', ')}?)` : ''}. Use a constellation name or "all".`);
  const act = activeConstellations.get(r.fig.key);
  if (!act || act.fadeOutStart) bad(`${r.fig.display} is not currently highlighted.${activeNames().length ? ' Highlighted now: ' + activeNames().join(', ') + '.' : ' Nothing is highlighted.'}`);
  act.fadeOutStart = performance.now(); queueState();
  return ok(`Fading out ${r.fig.display}.${activeNames().length > 1 ? '' : ' No constellation is highlighted now.'}`);
});

reg('setInfo', '{"title":"Orion","text":"The Hunter, easy to find by his three-star belt."}', (a) => {
  const t = pick(a, ['title']), x = pick(a, ['text', 'body']);
  if (t !== undefined && typeof t !== 'string') bad(`title must be a string, but got ${JSON.stringify(t)}.`);
  if (x !== undefined && typeof x !== 'string') bad(`text must be a string, but got ${JSON.stringify(x)}.`);
  if (!t && !x) { hideInfo(); return ok('Info card hidden.'); }
  showInfo(t || '', x || '');
  return ok(t ? `Info card shown: "${t}".` : 'Info card shown (no title).');
});

reg('toggleOverlay', '{"overlay":"ecliptic","visible":true}', (a) => {
  const raw = strArg(a, ['overlay', 'name'], 'overlay');
  const n = lc(raw).replace(/[\s_-]+/g, '');
  const map = { horizon: 'horizon', ecliptic: 'ecliptic', milkyway: 'milkyway', constellations: 'constellations', constellation: 'constellations', figures: 'constellations', lines: 'constellations', labels: 'labels', starnames: 'labels', names: 'labels', horizonlock: 'horizonlock', lock: 'horizonlock' };
  const name = map[n];
  if (!name) bad(`Unknown overlay "${raw}". Use one of: horizon, ecliptic, milkyway, constellations, labels, horizonlock.`);
  const vv = pick(a, ['visible', 'show', 'on']);
  if (vv !== undefined && typeof vv !== 'boolean') bad(`visible must be true or false (or omitted to toggle), but got ${JSON.stringify(vv)}.`);
  if (name === 'horizonlock') setHorizonLock(vv !== undefined ? vv : !horizonLock);
  else { overlays[name] = vv !== undefined ? vv : !overlays[name]; if (window._syncSettingsUI) window._syncSettingsUI(); queueState(); }
  const now = name === 'horizonlock' ? horizonLock : overlays[name];
  return ok(`${name} is now ${now ? 'shown' : 'hidden'}. Overlays: ${Object.entries(overlays).map(([k, v]) => `${k} ${onOff(v)}`).join(', ')}; horizon lock ${onOff(horizonLock)}.`, { overlays: { ...overlays }, horizonLock });
});

function findPlace(raw) {
  const q = lc(raw), cj = hasCJK(raw);
  let best = null;
  for (const p of PLACES) for (const n of p[0]) {
    const k = cj ? n : lc(n);
    if ((cj ? raw.trim() : q) === k) return p;
    if (!best && ((cj && raw.includes(n) && n.length >= 2) || (!cj && q.length >= 3 && (k.startsWith(q) || q.startsWith(k + ' ') || q.startsWith(k + ',') || q.endsWith(', ' + k))))) best = p;
  }
  return best;
}
const placeNames = () => PLACES.map((p) => p[0][0]).join(', ');
function applyPlace(name, lat, lon, tz) { observer = { name, lat, lon, tz: tz || null }; refreshCoords(true); updateCaption(); if (window._syncSettingsUI) window._syncSettingsUI(); }
function placeFacts() {
  const t = nowMs(), sun = sunState(t), lat = observer.lat;
  const tzNote = observer.tz ? `Time zone ${observer.tz} (${offsetLabel(observerOffsetMin())})` : `No known time zone for these coordinates, so local time is solar time ${offsetLabel(observerOffsetMin())} (longitude / 15)`;
  const pole = lat === 0 ? 'The celestial poles are on the horizon at the equator.' : `The ${lat > 0 ? 'north' : 'south'} celestial pole${lat > 0 ? ' (Polaris is within 1° of it)' : ''} is ${Math.abs(lat).toFixed(0)}° above the ${lat > 0 ? 'north' : 'south'} horizon; stars within ${Math.abs(90 - Math.abs(lat)).toFixed(0)}° of it never set.`;
  return `${tzNote}. Local time ${formatLocal(t)}${simTime === null ? ' (live)' : ' (frozen)'}; Sun ${sun.phase} (altitude ${sun.alt.toFixed(0)}°). ${pole}`;
}
reg('setLocation', '{"place":"Tokyo"} or {"latitude":35.68,"longitude":139.69}', (a, ai) => {
  const pl = pick(a, ['place', 'city', 'location', 'name', 'where', '_text']);
  const la = pick(a, ['latitude', 'lat']), lo = pick(a, ['longitude', 'lon', 'lng', 'long']);
  let name, lat, lon, tz = null, found = null;
  if (la !== undefined || lo !== undefined) {
    if (la === undefined || lo === undefined) bad(`Give both latitude and longitude (got only ${la !== undefined ? 'latitude' : 'longitude'}), or use place instead.`);
    lat = numArg(la, 'latitude', -90, 90); lon = numArg(lo, 'longitude', -180, 180);
    const near = PLACES.find((p) => Math.abs(p[1] - lat) < 0.06 && Math.abs(p[2] - lon) < 0.06);
    if (near) { found = near; name = near[0][0]; tz = near[3]; } else name = '';
  } else if (pl !== undefined) {
    if (typeof pl !== 'string') bad(`place must be a string such as "Taipei", but got ${JSON.stringify(pl)}.`);
    const coord = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(pl);
    if (coord) { lat = numArg(coord[1], 'latitude', -90, 90); lon = numArg(coord[2], 'longitude', -180, 180); name = ''; }
    else {
      found = findPlace(pl);
      if (!found) bad(`Unknown place "${pl}". Known places: ${placeNames()}. For anywhere else give latitude and longitude, e.g. {"latitude":48.2,"longitude":16.4}.`);
      name = found[0][0]; lat = found[1]; lon = found[2]; tz = found[3];
    }
  } else bad('Give a place name (place) or both latitude and longitude.');
  applyPlace(name, lat, lon, tz);
  setViewToLocalSky(true);
  if (ai) aiNote(`地點改為${placeZhName() || placeZh()}`);
  return ok(`Observer set to ${placeText()}. ${placeFacts()} The view is turning to the local ${observer.lat >= 0 ? 'southern' : 'northern'} sky.`, stateBrief());
});

reg('setTime', '{"time":"2026-12-21T21:00"} or {"time":"tonight"}', (a, ai) => {
  const raw = pick(a, ['time', 'datetime', 'date', 'when', '_text']);
  if (raw === undefined) bad('time is required: an ISO date-time such as "2026-12-21T21:00", or a phrase such as "now", "tonight", "tomorrow 9pm", "sunset".');
  if (typeof raw !== 'string') bad(`time must be a string such as "2026-12-21T21:00" or "tonight", but got ${JSON.stringify(raw)}.`);
  const r = parseTimeInput(raw);
  if (r.error) bad(`${r.error} Use an ISO date-time such as "2026-12-21T21:00" (local time at the observer), "2026-12-21T13:00:00Z" (absolute), or a phrase: "now", "tonight", "this evening", "tomorrow 9pm", "midnight", "sunset", "sunrise", "in 3 hours", "今晚".`);
  simTime = r.live ? null : r.ms;
  refreshCoords(true); updateCaption(); queueState();
  const t = nowMs(), sun = sunState(t);
  if (ai) aiNote(r.live ? '改回即時時間' : `時間改為 ${timeZh(t, false)}`);
  const notes = [];
  if (r.localAssumed) notes.push(`no UTC offset was given, so it was read as local time at ${observer.name || 'the observer'} (${offsetLabel(observerOffsetMin(t))})`);
  if (r.defaultedHour) notes.push('no time of day was given, so 21:00 was used');
  if (r.phrase) notes.push(r.phrase);
  return ok(`Sky clock ${r.live ? 'is live again' : 'set (frozen)'}: ${formatLocal(t)} at ${placeText()} = ${isoUtc(t)}. Sun altitude ${sun.alt.toFixed(0)}° (${sun.phase.toUpperCase()}).${sun.alt > -12 ? ' Stars are hard or impossible to see at this hour; try a later time.' : ''}${notes.length ? ' Note: ' + notes.join('; ') + '.' : ''} The view was not moved; use navigate {"target":"south"} or whatsVisible.`, stateBrief());
});

reg('whatsVisible', '{"limit":10,"minAltitude":10}', (a) => {
  const lv = pick(a, ['limit', 'count', 'n']);
  const limit = lv === undefined ? 12 : Math.round(Number(lv));
  if (!isFinite(limit) || limit < 1 || limit > 50) bad(`limit must be a whole number from 1 to 50, but got ${JSON.stringify(lv)}.`);
  const mv = pick(a, ['minAltitude', 'min_altitude', 'altitude']);
  const minAlt = mv === undefined ? 5 : Number(mv);
  if (!isFinite(minAlt) || minAlt < 0 || minAlt > 90) bad(`minAltitude must be a number of degrees from 0 to 90, but got ${JSON.stringify(mv)}.`);
  let conAbbr = null;
  const cv = pick(a, ['constellation', 'con']);
  if (cv !== undefined) {
    if (typeof cv !== 'string') bad(`constellation must be a name string, but got ${JSON.stringify(cv)}.`);
    const rr = resolve(cv, 'figure');
    conAbbr = rr.kind === 'figure' ? rr.fig.abbr : rr.kind === 'region' ? rr.abbr : null;
    if (!conAbbr) bad(notFoundMessage(cv, rr.kind === 'none' || rr.kind === 'ambiguous' ? rr : { kind: 'none', suggestions: [] }, 'a constellation'));
  }
  const t = nowMs(), sun = sunState(t);
  const withAA = (o) => ({ o, aa: altAzAt(o.raN, o.decN, t) });
  const up = stars.filter((s) => !conAbbr || s.con === conAbbr).map(withAA).filter((x) => x.aa.alt >= minAlt).sort((x, y) => x.o.mag - y.o.mag);
  const list = up.slice(0, limit);
  const dsoUp = dsos.filter((d) => !conAbbr || d.con === conAbbr).map(withAA).filter((x) => x.aa.alt >= minAlt).sort((x, y) => x.o.mag - y.o.mag);
  const cons = Object.values(figures).filter((f) => !f.asterism && (!conAbbr || f.abbr === conAbbr)).map((f) => {
    const n = f.stars.filter((s) => altAzAt(s.raN, s.decN, t).alt > 0).length, c = figureCentroid(f), ll = sphereToLonLat(c[0], c[1], c[2]);
    return { f, frac: n / f.stars.length, c: altAzAt(norm360(ll.lon / DEG) / 15, ll.lat / DEG, t) };
  }).filter((x) => x.frac >= 0.6 && x.c.alt >= minAlt).sort((x, y) => y.c.alt - x.c.alt);
  const star = (x) => `${x.o.name}${starZh(x.o) ? ' ' + starZh(x.o) : ''} (mag ${fmtMag(x.o.mag)}, ${conName(x.o.con)}, alt ${x.aa.alt.toFixed(0)}° ${compassName(x.aa.az)})`;
  const text = `${placeText()}, ${formatLocal(t)}: Sun ${sun.phase} (altitude ${sun.alt.toFixed(0)}°)${sun.alt > -6 ? ' - too bright to see stars in a real sky' : sun.alt > -18 ? ' - twilight, only the brightest stars show yet' : ' - dark sky'}. ` +
    `Stars above ${minAlt}°${conAbbr ? ' in ' + conName(conAbbr) : ''}: ${up.length} catalogued; brightest ${list.length}: ${list.map(star).join('; ') || 'none'}. ` +
    `Deep-sky objects up: ${dsoUp.map((x) => `${x.o.common} (${x.o.name}, alt ${x.aa.alt.toFixed(0)}° ${compassName(x.aa.az)})`).join('; ') || 'none'}. ` +
    `Constellations mostly above the horizon: ${cons.map((x) => `${x.f.display}${x.f.zh[0] ? ' ' + x.f.zh[0] : ''} (alt ${x.c.alt.toFixed(0)}° ${compassName(x.c.az)})`).join(', ') || 'none of the 39 with figures'}. The Moon and planets are not in this map.`;
  return ok(text, { time: formatLocal(t), sun: { altitude: +sun.alt.toFixed(1), phase: sun.phase }, stars: list.map((x) => ({ name: x.o.name, chinese: starZh(x.o) || null, magnitude: x.o.mag, constellation: conName(x.o.con), altitude: +x.aa.alt.toFixed(1), azimuth: +x.aa.az.toFixed(1), direction: compassName(x.aa.az) })), deepSky: dsoUp.map((x) => ({ name: x.o.name, commonName: x.o.common, altitude: +x.aa.alt.toFixed(1), azimuth: +x.aa.az.toFixed(1) })), constellations: cons.map((x) => x.f.display) });
});

reg('getView', '{}', () => {
  const d = stateData(), v = viewSnapshot();
  const mk = [...markers.values()].map((m) => m.label);
  const text = `${stateSummary()} UTC ${isoUtc(nowMs())}. Centre: RA ${v.eq.ra.toFixed(1)}h Dec ${v.eq.dec.toFixed(1)}°.${v.dsoIn.length ? ' Deep-sky objects in view: ' + v.dsoIn.join(', ') + '.' : ''} Overlays: ${Object.entries(overlays).filter(([, x]) => x).map(([k]) => k).join(', ') || 'none'}${horizonLock ? '; horizon lock on' : ''}.${mk.length ? ' Marked: ' + mk.join(', ') + '.' : ''}`;
  return ok(text, Object.assign(d, { nearestConstellation: v.near ? v.near.fig.display : null, brightStarsInView: v.inView, deepSkyInView: v.dsoIn, markers: mk }));
});

reg('reset', '{}', () => {
  hideAllConstellations(); markers.clear(); selectedObj = null; nav = null; simTime = null;
  overlays = defaultOverlays(); horizonLock = false;
  applyPlace(DEFAULT_PLACE.name, DEFAULT_PLACE.lat, DEFAULT_PLACE.lon, DEFAULT_PLACE.tz);
  setViewToLocalSky(false); hideInfo(); refreshCoords(true); updateCaption();
  if (window._syncSettingsUI) window._syncSettingsUI();
  queueState();
  return ok(`Map reset: ${placeText()}, live clock, default overlays, local sky in view. ${placeFacts()}`, stateBrief());
});

// ---- MUP lifecycle ----
mup.onReady(({ theme } = {}) => {
  if (theme === 'dark') document.body.classList.add('dark');
  setViewToLocalSky(false); updateCaption();
  mup.updateState(stateSummary(), stateData());
});
mup.onThemeChange((theme) => { document.body.classList.toggle('dark', theme === 'dark'); });

// ---- Boot ----
refreshCoords(true);
setViewToLocalSky(false);
initInteraction();
initSettings();
updateCaption();
requestAnimationFrame(render);
