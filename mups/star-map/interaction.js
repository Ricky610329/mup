// ============================================================
// Star Map — interaction.js — Mouse/touch/momentum interaction
// ============================================================
// Depends on globals (app.js): view, canvas, nav, FOV_MIN, FOV_MAX, stars, dsos, figures, markers, selectedObj,
//   showInfo, hideInfo, setViewToLocalSky, userViewActivity, notifyUser, describeStar, describeDso, ...
// The sky is seen from the inside: dragging moves the sky with the pointer (east, larger RA, is to the left).

let hoveredObj = null;

let dragging = false, dragStart = null, dragViewStart = null, didDrag = false;
let velocity = { dLon: 0, dLat: 0 };
let lastMouse = null, lastMoveTime = 0;
const FRICTION = 0.94;
let zoomVelocity = 0;
const ZOOM_FRICTION = 0.92;
let touches = [], lastTouchDist = null;

function applyMomentum() {
  if (dragging || nav) return;
  if (Math.abs(velocity.dLon) > 0.0001 || Math.abs(velocity.dLat) > 0.0001) {
    view.lon += velocity.dLon;
    view.lat += velocity.dLat;
    const latMin = horizonLock ? -0.05 : -Math.PI / 2;
    view.lat = Math.max(latMin, Math.min(Math.PI / 2, view.lat));
    velocity.dLon *= FRICTION;
    velocity.dLat *= FRICTION;
    userViewActivity('pan');
  } else { velocity.dLon = 0; velocity.dLat = 0; }
  if (Math.abs(zoomVelocity) > 0.001) {
    view.fov = Math.max(FOV_MIN, Math.min(FOV_MAX, view.fov * (1 + zoomVelocity)));
    zoomVelocity *= ZOOM_FRICTION;
    userViewActivity('zoom');
  } else zoomVelocity = 0;
}

// ---- Nearest star or deep-sky object to a screen point ----
function findNearestObject(sx, sy, maxDist) {
  let best = null, bestDist = maxDist;
  const test = (o) => {
    const proj = sphereToScreen(o.sx, o.sy, o.sz);
    if (!proj) return;
    const d = Math.hypot(proj[0] - sx, proj[1] - sy);
    // prefer brighter stars when two are about as close
    const score = d - (o.kind === 'star' ? Math.max(0, 3 - o.mag) * 1.5 : 2);
    if (score < bestDist) { bestDist = score; best = o; }
  };
  stars.forEach(test); dsos.forEach(test);
  return best;
}

const compassGeom = () => { const w = canvas.clientWidth, h = canvas.clientHeight, r = Math.max(16, Math.min(24, Math.min(w, h) * 0.08)); return { cx: w - r - 12, cy: r + 14, r, show: w >= 300 && h >= 200 }; };

function selectObject(o) {
  selectedObj = o;
  markers.set('user-select', { ref: o, label: o.kind === 'star' ? o.name : o.common, start: performance.now(), duration: 0, color: callerColor(false) });
  document.getElementById('hint').classList.add('hidden');
  const d = o.kind === 'star' ? describeStar(o) : describeDso(o);
  const actions = [];
  if (o.kind === 'star') {
    for (const f of Object.values(figures)) {
      if (f.asterism || !f.stars.includes(o)) continue;
      actions.push({ label: `顯示${f.zh[0] || f.display}`, handler: () => {
        showFigure(f.key);
        const c = figureCentroid(f), lv = targetViewCoords(c[0], c[1], c[2]);
        navigateTo(lv.lon, lv.lat, figureFov(f));
        notifyUser('show-constellation', `User chose to show ${f.display} (from the info card of ${o.name}).`, { constellation: f.display });
      } });
    }
  }
  const dd = d.data;
  const DSO_ZH = { galaxy: '星系', nebula: '星雲', cluster: '星團', planetary: '行星狀星雲', globular: '球狀星團' };
  const conLabel = conZh(o.con) || conName(o.con);
  const head = o.kind === 'star'
    ? `${conLabel}\n視星等 ${o.mag.toFixed(2)}${o.spectral ? '，光譜型 ' + o.spectral : ''}`
    : `${DSO_ZH[o.type] || o.type}，位於${conLabel}\n視星等 ${o.mag.toFixed(1)}`;
  const title = o.kind === 'star' ? (starZh(o) || o.name) : ((o.zh && o.zh[0]) || o.common) + `（${o.name}）`;
  showInfo(title, `${head}\n仰角 ${dd.altitude.toFixed(0)}°，方位 ${dd.azimuth.toFixed(0)}° ${compassZh(dd.azimuth)}，${dd.aboveHorizon ? '在地平線上方' : '在地平線下方'}`, actions);
  notifyUser('star-tap', `User clicked ${o.kind === 'star' ? o.name : o.common + ' (' + o.name + ')'} in ${conName(o.con)}: magnitude ${o.mag}, altitude ${dd.altitude.toFixed(0)}° azimuth ${dd.azimuth.toFixed(0)}° ${dd.direction}, ${dd.aboveHorizon ? 'above' : 'below'} the horizon, as seen from ${placeText()} at ${formatLocal(nowMs())}.`, { star: o.name, constellation: conName(o.con), magnitude: o.mag, altitude: dd.altitude, azimuth: dd.azimuth, aboveHorizon: dd.aboveHorizon });
}

function initInteraction() {
  const sensitivity = () => view.fov * Math.PI / 180;

  canvas.addEventListener('mousedown', (e) => {
    dragging = true; didDrag = false;
    dragStart = { x: e.clientX, y: e.clientY };
    dragViewStart = { lon: view.lon, lat: view.lat };
    lastMouse = { x: e.clientX, y: e.clientY }; lastMoveTime = performance.now();
    velocity.dLon = 0; velocity.dLat = 0;
    document.body.classList.add('dragging');
  });

  window.addEventListener('mousemove', (e) => {
    if (dragging) {
      const dx = e.clientX - dragStart.x, dy = e.clientY - dragStart.y;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) didDrag = true;
      if (!didDrag) return;
      const s = sensitivity();
      view.lon = dragViewStart.lon + dx / canvas.clientWidth * s;
      view.lat = dragViewStart.lat + dy / canvas.clientHeight * s;
      view.lat = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, view.lat));
      nav = null;
      const now = performance.now(), dt = now - lastMoveTime;
      if (dt > 0) {
        velocity.dLon = (e.clientX - lastMouse.x) / canvas.clientWidth * s * (16 / dt);
        velocity.dLat = (e.clientY - lastMouse.y) / canvas.clientHeight * s * (16 / dt);
      }
      lastMouse = { x: e.clientX, y: e.clientY }; lastMoveTime = now;
      userViewActivity('pan');
    } else {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      if (mx < 0 || my < 0 || mx > rect.width || my > rect.height) { hoveredObj = null; return; }
      hoveredObj = findNearestObject(mx, my, 18);
      const cg = compassGeom();
      const overCompass = cg.show && Math.hypot(mx - cg.cx, my - cg.cy) <= cg.r + 6;
      canvas.style.cursor = (hoveredObj || overCompass) ? 'pointer' : 'grab';
    }
  });

  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    if (performance.now() - lastMoveTime > 50) { velocity.dLon = 0; velocity.dLat = 0; }
    dragging = false;
    document.body.classList.remove('dragging');
    if (!hoveredObj) canvas.style.cursor = 'grab';
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomVelocity += e.deltaY > 0 ? 0.025 : -0.025; // scroll down = zoom out = larger FOV
    nav = null;
    userViewActivity('zoom');
  }, { passive: false });

  // ---- Touch: drag to pan, pinch to zoom ----
  canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    touches = [...e.touches];
    if (touches.length === 1) {
      dragging = true; didDrag = false;
      dragStart = { x: touches[0].clientX, y: touches[0].clientY };
      dragViewStart = { lon: view.lon, lat: view.lat };
      lastMouse = { x: touches[0].clientX, y: touches[0].clientY }; lastMoveTime = performance.now();
      velocity.dLon = 0; velocity.dLat = 0;
    } else if (touches.length === 2) {
      lastTouchDist = Math.hypot(touches[1].clientX - touches[0].clientX, touches[1].clientY - touches[0].clientY);
    }
  }, { passive: false });
  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    touches = [...e.touches];
    if (touches.length === 1 && dragging) {
      const dx = touches[0].clientX - dragStart.x, dy = touches[0].clientY - dragStart.y;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) didDrag = true;
      const s = sensitivity();
      view.lon = dragViewStart.lon + dx / canvas.clientWidth * s;
      view.lat = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, dragViewStart.lat + dy / canvas.clientHeight * s));
      nav = null;
      const now = performance.now(), dt = now - lastMoveTime;
      if (dt > 0) {
        velocity.dLon = (touches[0].clientX - lastMouse.x) / canvas.clientWidth * s * (16 / dt);
        velocity.dLat = (touches[0].clientY - lastMouse.y) / canvas.clientHeight * s * (16 / dt);
      }
      lastMouse = { x: touches[0].clientX, y: touches[0].clientY }; lastMoveTime = now;
      userViewActivity('pan');
    } else if (touches.length === 2 && lastTouchDist) {
      const dist = Math.hypot(touches[1].clientX - touches[0].clientX, touches[1].clientY - touches[0].clientY);
      const scale = dist / lastTouchDist;
      view.fov = Math.max(FOV_MIN, Math.min(FOV_MAX, view.fov / scale));
      zoomVelocity = (1 / scale - 1) * 0.3;
      lastTouchDist = dist; nav = null;
      userViewActivity('zoom');
    }
  }, { passive: false });
  canvas.addEventListener('touchend', (e) => {
    if (e.touches.length === 0) {
      if (performance.now() - lastMoveTime > 50) { velocity.dLon = 0; velocity.dLat = 0; }
      // a tap (no drag) selects like a click
      if (dragging && !didDrag && dragStart) handleClick(dragStart.x, dragStart.y);
      dragging = false; lastTouchDist = null;
    }
    touches = [...e.touches];
  });

  // ---- Click: compass, object or empty sky ----
  function handleClick(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left, my = clientY - rect.top;
    const cg = compassGeom();
    if (cg.show && Math.hypot(mx - cg.cx, my - cg.cy) <= cg.r + 6) {
      setViewToLocalSky(true);
      notifyUser('recenter', 'User clicked the compass: the view turned back to the local sky.', {});
      return;
    }
    const o = findNearestObject(mx, my, 18);
    if (o) selectObject(o);
    else if (selectedObj) { selectedObj = null; markers.delete('user-select'); queueState(); }
  }
  canvas.addEventListener('click', (e) => { if (didDrag) return; handleClick(e.clientX, e.clientY); });
}
