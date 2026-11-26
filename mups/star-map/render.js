// ============================================================
// Star Map — render.js — Main render loop, labels, horizon, HUD
// ============================================================
// Depends on globals (app.js): stars, dsos, BG_STARS, figures, activeConstellations, markers, view, canvas, ctx,
//   overlays, observer, horizonLock, hoveredObj, selectedObj, nav
// Depends on functions: sphereToScreen, raDecToSphere, getProjectionScale (projection.js);
//   altAzAt, nowMs, sunEquatorial, sunState, equatorialFromAltAz, compassName (astro.js);
//   getEclipticPoints, getHorizonPoints, drawMilkyWay, drawSpherePath (overlays.js);
//   animateNav, refreshCoords, viewAltAz, figureCentroid, markerSphere, markerLabel (app.js); applyMomentum (interaction.js)

const INK = '#E9EDF2', MARK = '#FFD84A';   // the person's ink and the AI's highlighter, as they read on the always-dark sky
const FONT = '"Segoe UI Variable Text", "Segoe UI", -apple-system, "PingFang TC", "Microsoft JhengHei UI", "Microsoft JhengHei", "Noto Sans TC", sans-serif';
// names shown on the sky: the Chinese name where the data has one
const starLabel = (s) => starZh(s) || s.name;
const dsoLabel = (d) => (d.zh && d.zh[0]) || d.common;
const CARD_ZH = { N: '北', E: '東', S: '南', W: '西', NE: '東北', SE: '東南', SW: '西南', NW: '西北' };

function starRadius(mag) { return Math.max(1, 3.5 - mag * 0.6); }
function starColor(mag, spectral) {
  if (spectral) {
    switch (spectral) {
      case 'O': case 'B': return '#aac8ff';
      case 'A': return '#eef0ff';
      case 'F': return '#fff8e8';
      case 'G': return '#fff2cc';
      case 'K': return '#ffc870';
      case 'M': return '#ff9060';
    }
  }
  if (mag < 0.5) return '#fffbe6';
  if (mag < 1.5) return '#fff4d6';
  if (mag < 2.5) return '#e8ecf8';
  return '#c8d0e0';
}

// ---- Label layer: greedy placement without overlaps ----
let labelRects = [], LBL = 1;
function placeLabel(text, x, y, opts) {
  const o = opts || {};
  const size = Math.round((o.size || 12) * LBL * 10) / 10;
  ctx.font = `${o.weight || 500} ${size}px ${FONT}`;
  const w = ctx.measureText(text).width, h = size + 2;
  const tries = o.centered ? (o.force ? [[x - w / 2, y - h / 2], [x - w / 2, y - h / 2 - h - 6], [x - w / 2, y + h / 2 + 6]] : [[x - w / 2, y - h / 2]]) : [[x + 7, y - h - 1], [x + 7, y + 3], [x - w - 7, y - h - 1], [x - w - 7, y + 3], [x - w / 2, y - h - 8]];
  const W = canvas.clientWidth, H = canvas.clientHeight;
  const fits = (lx, ly) => lx >= 2 && ly >= 2 && lx + w <= W - 2 && ly + h <= H - 2;
  const free = (lx, ly) => { for (const r of labelRects) { if (lx < r.x + r.w + 2 && lx + w + 2 > r.x && ly < r.y + r.h && ly + h > r.y) return false; } return true; };
  // prefer a free slot; a forced label (highlights) falls back to the first slot that fits on screen
  let pos = null;
  for (const [lx, ly] of tries) if (fits(lx, ly) && free(lx, ly)) { pos = [lx, ly]; break; }
  if (!pos && o.force) for (const [lx, ly] of tries) if (fits(lx, ly)) { pos = [lx, ly]; break; }
  if (pos) {
    const [lx, ly] = pos;
    labelRects.push({ x: lx, y: ly, w, h });
    ctx.save();
    ctx.globalAlpha = o.alpha === undefined ? 0.9 : o.alpha;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    if (o.halo !== false) { ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(4,6,15,0.75)'; ctx.lineJoin = 'round'; ctx.strokeText(text, lx, ly + 1); }
    ctx.fillStyle = o.color || '#c8d4f0';
    ctx.fillText(text, lx, ly + 1);
    ctx.restore();
    return true;
  }
  return false;
}

// ---- Deep sky objects ----
const DSO_COLORS = { galaxy: [180, 160, 255], nebula: [255, 120, 140], cluster: [200, 220, 255], planetary: [100, 220, 200], globular: [255, 220, 160] };
function drawDeepSky(baseScale) {
  const W = canvas.clientWidth, H = canvas.clientHeight;
  dsos.forEach((obj) => {
    obj._screen = null;
    const proj = sphereToScreen(obj.sx, obj.sy, obj.sz);
    if (!proj) return;
    const [px, py] = proj;
    if (px < -50 || px > W + 50 || py < -50 || py > H + 50) return;
    let dim = 1;
    if (overlays.horizon && altAzAt(obj.raN, obj.decN, nowMs()).alt < 0) dim = 0.18;
    obj._below = dim < 1;
    const rgb = DSO_COLORS[obj.type] || DSO_COLORS.cluster;
    const r = Math.max(8, obj.size * baseScale * 4);
    const grad = ctx.createRadialGradient(px, py, 0, px, py, r);
    grad.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${0.3 * dim})`);
    grad.addColorStop(0.4, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${0.12 * dim})`);
    grad.addColorStop(1, 'transparent');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
    if (view.fov < 75 && dim === 1) {
      ctx.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.55)`; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.stroke();
      obj._screen = [px, py, 4];
    }
  });
}

// ---- Compass letters on the horizon ----
function drawCardinals() {
  const W = canvas.clientWidth, H = canvas.clientHeight, t = nowMs();
  const dirs = [['N', 0], ['E', 90], ['S', 180], ['W', 270]];
  const sub = [['NE', 45], ['SE', 135], ['SW', 225], ['NW', 315]];
  const draw = (label, az, major) => {
    const q = equatorialFromAltAz(0, az, t), v = raDecToSphere(q.ra, q.dec), proj = sphereToScreen(v[0], v[1], v[2]);
    if (!proj) return;
    const [px, py] = proj;
    const m = 14;
    if (px < m || px > W - m || py < m || py > H - m) return;
    const r = major ? 11 : 10;
    ctx.globalAlpha = major ? 0.88 : 0.65;
    ctx.fillStyle = 'rgba(30, 20, 14, 0.8)'; ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = label === 'N' ? 'rgba(255, 130, 110, 0.9)' : 'rgba(255, 190, 130, 0.6)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = label === 'N' ? '#ff9c8a' : '#ffd2a0';
    ctx.font = `700 ${major ? 12 : 9}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(CARD_ZH[label] || label, px, py + 0.5);
    labelRects.push({ x: px - r, y: py - r, w: 2 * r, h: 2 * r });
  };
  dirs.forEach(([l, a]) => draw(l, a, true));
  if (view.fov < 95) sub.forEach(([l, a]) => draw(l, a, false));
}

function drawCompassRose(w, h) {
  if (w < 300 || h < 200) return;
  const r = Math.max(16, Math.min(24, Math.min(w, h) * 0.08)), cx = w - r - 12, cy = r + 14;
  const A = viewAltAz().az;
  ctx.save();
  ctx.globalAlpha = 0.92;
  ctx.fillStyle = 'rgba(8, 12, 30, 0.6)'; ctx.beginPath(); ctx.arc(cx, cy, r + 4, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(200, 208, 225, 0.35)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([l, d]) => {
    const th = (d - A) * Math.PI / 180, x = cx + (r - 7) * Math.sin(th), y = cy - (r - 7) * Math.cos(th);
    ctx.fillStyle = l === 'N' ? '#ff9c8a' : '#aebfdc'; ctx.font = `700 ${l === 'N' ? 10 : 8}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(CARD_ZH[l], x, y + 0.5);
  });
  ctx.fillStyle = INK; ctx.beginPath(); ctx.moveTo(cx, cy - r - 5); ctx.lineTo(cx - 3.5, cy - r + 1); ctx.lineTo(cx + 3.5, cy - r + 1); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function altAzToDome(alt, az, cx, cy, radius) {
  const r = (1 - Math.max(0, alt) / 90) * radius, a = (az - 90) * Math.PI / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}
function drawSkyDome(w, h) {
  if (w < 400 || h < 300) return;
  const radius = 34, cx = radius + 16, cy = h - radius - 16;
  ctx.save();
  ctx.globalAlpha = 0.55; ctx.fillStyle = '#0a0e28'; ctx.beginPath(); ctx.arc(cx, cy, radius + 4, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(255, 190, 130, 0.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = 'rgba(150, 165, 195, 0.22)'; ctx.setLineDash([2, 3]);
  [30, 60].forEach((a) => { ctx.beginPath(); ctx.arc(cx, cy, radius * (1 - a / 90), 0, Math.PI * 2); ctx.stroke(); });
  ctx.setLineDash([]);
  ctx.font = `700 8px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([l, az]) => {
    const p = altAzToDome(-10, az, cx, cy, radius + 9);
    ctx.fillStyle = l === 'N' ? '#ff9c8a' : '#aab6d0'; ctx.fillText(CARD_ZH[l], p.x, p.y + 0.5);
  });
  const ss = sunState(nowMs());
  if (ss.alt > -10) { const sp = altAzToDome(ss.alt, ss.az, cx, cy, radius); ctx.globalAlpha = ss.alt < 0 ? 0.35 : 0.9; ctx.fillStyle = '#ffe6cf'; ctx.beginPath(); ctx.arc(sp.x, sp.y, 3, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; }
  const va = viewAltAz(), vp = altAzToDome(va.alt, va.az, cx, cy, radius), fr = Math.max(4, view.fov / 180 * radius);
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.clip();
  ctx.globalAlpha = 0.22; ctx.fillStyle = '#c8d4f0'; ctx.beginPath(); ctx.arc(vp.x, vp.y, fr, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 0.8; ctx.strokeStyle = '#c8d4f0'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(vp.x, vp.y, fr, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
  ctx.restore();
}

// ---- Main render loop ----
function render(timestamp) {
  animateNav(timestamp);
  applyMomentum();
  refreshCoords();
  labelRects = [];

  const w = canvas.clientWidth, h = canvas.clientHeight, nowT = nowMs();
  LBL = Math.max(0.78, Math.min(1, Math.min(w, h) / 520));
  ctx.clearRect(0, 0, w, h);
  const sun = sunState(nowT);
  // background: slightly lighter blue when the Sun is up or near the horizon
  const twi = Math.max(0, Math.min(1, (sun.alt + 12) / 14));
  const grad = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
  grad.addColorStop(0, `rgb(${13 + 24 * twi | 0}, ${17 + 38 * twi | 0}, ${48 + 70 * twi | 0})`);
  grad.addColorStop(1, `rgb(${4 + 10 * twi | 0}, ${6 + 18 * twi | 0}, ${15 + 36 * twi | 0})`);
  ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);

  const baseScale = getProjectionScale() / 400;
  const horizonOn = overlays.horizon;

  if (overlays.milkyway) drawMilkyWay();

  const zen = raDecToSphere(computeLST() / 15, observer.lat);
  BG_STARS.forEach((s) => {
    const proj = sphereToScreen(s.x, s.y, s.z);
    if (!proj) return;
    const dim = horizonOn && (s.x * zen[0] + s.y * zen[1] + s.z * zen[2]) < 0 ? 0.15 : 1;
    ctx.globalAlpha = dim * s.alpha * (0.6 + 0.4 * Math.sin(timestamp * 0.001 * s.speed + s.phase));
    ctx.fillStyle = '#c8d4f0';
    ctx.beginPath(); ctx.arc(proj[0], proj[1], s.r, 0, Math.PI * 2); ctx.fill();
  });
  ctx.globalAlpha = 1;

  drawDeepSky(baseScale);

  // constellation figures: faint background set, bright highlighted ones
  const conToRemove = [];
  if (overlays.constellations) {
    ctx.strokeStyle = 'rgba(170, 186, 216, 0.22)'; ctx.lineWidth = 1; ctx.beginPath();
    for (const key of Object.keys(figures)) {
      const f = figures[key];
      if (f.asterism || activeConstellations.has(key)) continue;
      f.lines.forEach(([a, b]) => {
        const sa = starByName[a.toLowerCase()], sb = starByName[b.toLowerCase()];
        if (!sa || !sb) return;
        const pa = sphereToScreen(sa.sx, sa.sy, sa.sz), pb = sphereToScreen(sb.sx, sb.sy, sb.sz);
        if (!pa || !pb) return;
        ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]);
      });
    }
    ctx.stroke();
  }
  activeConstellations.forEach(({ revealStart, fadeOutStart, ai }, key) => {
    const f = figures[key];
    if (!f) return;
    let alpha;
    if (fadeOutStart) { alpha = 1 - Math.min(1, (timestamp - fadeOutStart) / 500); if (alpha <= 0) { conToRemove.push(key); return; } }
    else alpha = Math.min(1, (timestamp - revealStart) / 500);
    ctx.strokeStyle = ai ? `rgba(255, 216, 74, ${0.95 * alpha})` : `rgba(226, 232, 245, ${0.85 * alpha})`; ctx.lineWidth = 2;
    ctx.beginPath();
    f.lines.forEach(([a, b]) => {
      const sa = starByName[a.toLowerCase()], sb = starByName[b.toLowerCase()];
      if (!sa || !sb) return;
      const pa = sphereToScreen(sa.sx, sa.sy, sa.sz), pb = sphereToScreen(sb.sx, sb.sy, sb.sz);
      if (!pa || !pb) return;
      ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]);
    });
    ctx.stroke();
    f.stars.forEach((s) => {
      const p = sphereToScreen(s.sx, s.sy, s.sz);
      if (!p) return;
      ctx.globalAlpha = 0.6 * alpha; ctx.strokeStyle = ai ? MARK : '#c8d0e0'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(p[0], p[1], starRadius(s.mag) * Math.max(1, baseScale * 0.4) + 3, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
    });
  });
  conToRemove.forEach((k) => activeConstellations.delete(k));

  if (overlays.ecliptic) drawSpherePath(getEclipticPoints(96), 'rgba(190, 198, 215, 0.45)', 1.3, true);
  if (horizonOn) drawSpherePath(getHorizonPoints(180), 'rgba(255, 170, 110, 0.7)', 2, false);

  // catalog stars
  const labelMag = view.fov > 100 ? 1.0 : view.fov > 75 ? 1.6 : view.fov > 50 ? 2.2 : view.fov > 30 ? 2.9 : view.fov > 18 ? 3.6 : 4.6;
  const visibleStars = [];
  stars.forEach((s) => {
    s._screen = null;
    const proj = sphereToScreen(s.sx, s.sy, s.sz);
    if (!proj) return;
    const [px, py] = proj;
    if (px < -20 || px > w + 20 || py < -20 || py > h + 20) return;
    const r = starRadius(s.mag) * Math.max(1, baseScale * 0.4);
    const twinkle = 0.75 + 0.25 * Math.sin(timestamp * 0.001 * s.speed + s.phase);
    const below = horizonOn && altAzAt(s.raN, s.decN, nowT).alt < 0;
    s._below = below;
    ctx.globalAlpha = below ? twinkle * 0.14 : twinkle;
    const col = starColor(s.mag, s.spectral);
    ctx.fillStyle = col;
    if (s.mag < 1.5 && !below) { ctx.shadowColor = col; ctx.shadowBlur = r * 3; }
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0; ctx.globalAlpha = 1;
    s._screen = [px, py, r];
    if (!below) visibleStars.push(s);
  });

  // markers first, so that ordinary labels are placed around them
  drawMarkers(timestamp);

  // labels: highlighted constellation names first, then stars (bright first), then deep sky, then faint constellation names
  activeConstellations.forEach(({ fadeOutStart }, key) => {
    const f = figures[key];
    if (!f || fadeOutStart) return;
    const c = figureCentroid(f);
    const p = c && sphereToScreen(c[0], c[1], c[2]);
    if (p) placeLabel(f.zh[0] || f.display, p[0], p[1] - 16, { size: 15, centered: true, color: '#f2f5fb', alpha: 1, weight: 700, force: true });
  });
  const marked = new Set([...markers.values()].map((m) => m.ref));
  if (overlays.labels) {
    visibleStars.filter((s) => s.mag <= labelMag && !marked.has(s)).sort((a, b) => a.mag - b.mag).forEach((s) => {
      placeLabel(starLabel(s), s._screen[0] + s._screen[2], s._screen[1], { size: s.mag < 1.2 ? 13 : 12, color: '#d6e0f5', alpha: s.mag < 1.2 ? 0.95 : 0.8, weight: s.mag < 1.2 ? 600 : 500 });
    });
    dsos.forEach((d) => { if (d._screen && !marked.has(d)) placeLabel(dsoLabel(d), d._screen[0] + 4, d._screen[1], { size: 11, color: '#b4bdd0', alpha: 0.85 }); });
  }
  if (overlays.constellations && view.fov <= 110) {
    for (const key of Object.keys(figures)) {
      const f = figures[key];
      if (f.asterism || activeConstellations.has(key)) continue;
      const c = figureCentroid(f);
      const p = c && sphereToScreen(c[0], c[1], c[2]);
      if (p && p[0] > 0 && p[0] < w && p[1] > 0 && p[1] < h) placeLabel(f.zh[0] || f.display, p[0], p[1], { size: 11, centered: true, color: '#9aa8c4', alpha: 0.6, halo: false });
    }
  }

  // Sun
  const sunEq = sunEquatorial(nowT), sv = raDecToSphere(sunEq.ra, sunEq.dec), sp = sphereToScreen(sv[0], sv[1], sv[2]);
  if (sp) {
    const [sx, sy] = sp;
    const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, 22);
    glow.addColorStop(0, 'rgba(255, 236, 214, 0.45)'); glow.addColorStop(0.5, 'rgba(255, 200, 160, 0.12)'); glow.addColorStop(1, 'rgba(255, 180, 130, 0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(sx, sy, 22, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff1e0'; ctx.globalAlpha = 0.95; ctx.beginPath(); ctx.arc(sx, sy, 6, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
    labelRects.push({ x: sx - 10, y: sy - 10, w: 20, h: 20 });
    placeLabel('太陽', sx + 6, sy, { size: 12, color: '#ffe6cf', weight: 600 });
  }

  if (horizonOn) drawCardinals();

  if (hoveredObj && hoveredObj._screen && !hoveredObj._below) {
    const sc = hoveredObj._screen;
    placeLabel(hoveredObj.kind === 'dso' ? dsoLabel(hoveredObj) : starLabel(hoveredObj), sc[0] + 6, sc[1], { size: 12, color: '#ffffff', force: true, weight: 600 });
  }


  // hemisphere boundary (when zoomed far out)
  const projScale = getProjectionScale();
  if (projScale < Math.max(w, h) * 0.8) {
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.arc(w / 2, h / 2, projScale, 0, Math.PI * 2, true);
    ctx.fillStyle = 'rgba(4, 6, 15, 0.85)'; ctx.fill(); ctx.restore();
    ctx.beginPath(); ctx.arc(w / 2, h / 2, projScale, 0, Math.PI * 2);
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(150, 165, 195, 0.35)'; ctx.stroke();
  }

  drawCompassRose(w, h);
  drawSkyDome(w, h);
  drawFacing();

  requestAnimationFrame(render);
}

// ---- Markers: the object the model pointed at, and the user's selection ----
function drawMarkers(timestamp) {
  const gone = [];
  markers.forEach((m, key) => {
    const el = timestamp - m.start;
    if (m.duration && el > m.duration) { gone.push(key); return; }
    const pos = markerSphere(m);
    if (!pos) return;
    const proj = sphereToScreen(pos[0], pos[1], pos[2]);
    if (!proj) return;
    const [px, py] = proj;
    const life = Math.max(0, m.duration ? Math.min(1, el / 250, (m.duration - el) / 400) : Math.min(1, el / 250));
    const r = 14;
    ctx.save();
    ctx.globalAlpha = life;
    ctx.strokeStyle = m.color || INK; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
    labelRects.push({ x: px - r - 4, y: py - r - 4, w: 2 * r + 8, h: 2 * r + 8 });
    const lines = markerLabel(m);
    placeLabel(lines[0], px + r + 4, py - 6, { size: 14, color: '#ffffff', weight: 700, force: true, alpha: life });
    if (lines[1] && canvas.clientHeight >= 240) placeLabel(lines[1], px + r + 4, py + 11, { size: 11, color: m.below ? '#ffb4a8' : '#c8d0e0', force: true, alpha: life * 0.95, weight: 400 });
  });
  gone.forEach((k) => markers.delete(k));
}

// view readout in the status line (throttled): where the view points, how high, how wide
let lastFacing = 0;
function drawFacing() {
  const now = performance.now();
  if (now - lastFacing < 150) return;
  lastFacing = now;
  const va = viewAltAz(), n = (v) => `<span class="num">${Math.round(v)}</span>`;
  document.getElementById('statusView').innerHTML = `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg><span>${compassZh(va.az)} ${n(va.az)}°</span><span class="dot">·</span><span>仰角 ${n(va.alt)}°</span><span class="dot">·</span><span>視野 ${n(view.fov)}°</span>`;
}
function roundRect(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
