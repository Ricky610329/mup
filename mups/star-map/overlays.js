// ============================================================
// Star Map — overlays.js — Horizon, ecliptic, Milky Way helpers
// ============================================================
// Depends on globals: observer, overlays, ctx (app.js); computeLST, precessToDate, nowMs (astro.js);
// raDecToSphere, sphereToScreen (projection.js)

// ---- Ecliptic line points (ecliptic of date, in equatorial coordinates of date) ----
function getEclipticPoints(n = 72) {
  const epsilon = 23.4393 * Math.PI / 180;
  const points = [];
  for (let i = 0; i < n; i++) {
    const lon = i * 2 * Math.PI / n;
    const ra = Math.atan2(Math.cos(epsilon) * Math.sin(lon), Math.cos(lon));
    const dec = Math.asin(Math.sin(epsilon) * Math.sin(lon));
    const [x, y, z] = raDecToSphere(ra * 24 / (2 * Math.PI), dec * 180 / Math.PI);
    points.push({ x, y, z });
  }
  return points;
}

// ---- Horizon circle points (great circle 90 degrees from the zenith) ----
function getHorizonPoints(n = 120) {
  const zenithRA = computeLST() * Math.PI / 180;
  const zenithDec = observer.lat * Math.PI / 180;
  const zx = Math.cos(zenithDec) * Math.cos(zenithRA);
  const zy = Math.sin(zenithDec);
  const zz = Math.cos(zenithDec) * Math.sin(zenithRA);
  const ex = -zz, ez = zx;
  const elen = Math.sqrt(ex * ex + ez * ez);
  let ux, uy, uz;
  if (elen < 0.0001) { ux = 1; uy = 0; uz = 0; } else { ux = ex / elen; uy = 0; uz = ez / elen; }
  const vx = zy * uz - zz * uy;
  const vy = zz * ux - zx * uz;
  const vz = zx * uy - zy * ux;
  const points = [];
  for (let i = 0; i < n; i++) {
    const angle = i * 2 * Math.PI / n;
    const c = Math.cos(angle), s = Math.sin(angle);
    points.push({ x: ux * c + vx * s, y: uy * c + vy * s, z: uz * c + vz * s });
  }
  return points;
}

// ---- Milky Way band (deterministic speckle so it does not flicker) ----
let milkyWayPts = null, milkyWayEpoch = NaN;
function buildMilkyWay() {
  const t = nowMs();
  const [gra, gdec] = precessToDate(12.85, 27.13, t);
  const gnpRA = gra * 2 * Math.PI / 24, gnpDec = gdec * Math.PI / 180;
  const gx = Math.cos(gnpDec) * Math.cos(gnpRA), gy = Math.sin(gnpDec), gz = Math.cos(gnpDec) * Math.sin(gnpRA);
  const ref = Math.abs(gy) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const u = { x: gy * ref.z - gz * ref.y, y: gz * ref.x - gx * ref.z, z: gx * ref.y - gy * ref.x };
  const ul = Math.sqrt(u.x * u.x + u.y * u.y + u.z * u.z); u.x /= ul; u.y /= ul; u.z /= ul;
  const v = { x: gy * u.z - gz * u.y, y: gz * u.x - gx * u.z, z: gx * u.y - gy * u.x };
  const pts = [];
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const n = 180;
  for (let i = 0; i < n; i++) {
    const a = i * 2 * Math.PI / n, c = Math.cos(a), s = Math.sin(a);
    const px = u.x * c + v.x * s, py = u.y * c + v.y * s, pz = u.z * c + v.z * s;
    for (let off = -14; off <= 14; off += 2) {
      const sp = (off + (rnd() - 0.5) * 2) * Math.PI / 180;
      pts.push({ x: px * Math.cos(sp) + gx * Math.sin(sp), y: py * Math.cos(sp) + gy * Math.sin(sp), z: pz * Math.cos(sp) + gz * Math.sin(sp), w: 1 - Math.abs(off) / 17, r: 2 + rnd() * 2.5 });
    }
  }
  milkyWayPts = pts; milkyWayEpoch = t;
}
function drawMilkyWay() {
  if (!milkyWayPts || Math.abs(nowMs() - milkyWayEpoch) > 20 * 86400000) buildMilkyWay();
  ctx.fillStyle = '#c8d0f0';
  const k = Math.max(0.6, Math.min(2, 60 / view.fov));
  for (const p of milkyWayPts) {
    const proj = sphereToScreen(p.x, p.y, p.z);
    if (!proj) continue;
    ctx.globalAlpha = p.w * 0.07;
    ctx.beginPath(); ctx.arc(proj[0], proj[1], p.r * k, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// ---- Draw a closed path of sphere points as a line ----
function drawSpherePath(points, color, lineWidth, dashed) {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.setLineDash(dashed ? [6, 4] : []);
  const projected = points.map((p) => sphereToScreen(p.x, p.y, p.z));
  ctx.beginPath();
  let penDown = false, prev = null;
  for (let i = 0; i <= points.length; i++) {
    const proj = projected[i % points.length];
    if (proj) {
      // do not join points that wrapped around the back of the sphere
      if (!penDown || (prev && Math.hypot(proj[0] - prev[0], proj[1] - prev[1]) > Math.max(canvas.clientWidth, canvas.clientHeight) * 1.5)) { ctx.moveTo(proj[0], proj[1]); penDown = true; }
      else ctx.lineTo(proj[0], proj[1]);
      prev = proj;
    } else { penDown = false; prev = null; }
  }
  ctx.stroke();
  ctx.setLineDash([]);
}
