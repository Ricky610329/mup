// ---- Theme ----
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('mup-theme', theme);
  const btn = document.getElementById('themeToggleBtn');
  const label = theme === 'dark' ? '切換為淺色模式' : '切換為深色模式';
  btn.innerHTML = uiIcon(theme === 'dark' ? 'sun' : 'moon'); // the icon shows the mode the button switches to
  btn.title = label;
  btn.setAttribute('aria-label', label);
}
applyTheme(localStorage.getItem('mup-theme') || 'light');
document.getElementById('themeToggleBtn').addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  const newTheme = current === 'dark' ? 'light' : 'dark';
  applyTheme(newTheme);
  for (const [, m] of mups) {
    if (m.manifest.darkMode && m.port) {
      m.port.postMessage({ jsonrpc: "2.0", method: "notifications/theme", params: { theme: newTheme } });
    }
  }
});

// ---- State ----
const mups = new Map();
const initResolvers = new Map();
const callMap = new Map();
const systemRequestMap = new Map(); // requestId → { mupId, jsonrpcId }
let nextMsgId = 1;
let ws = null;

const statusDot = document.getElementById("statusDot");
const eventBadges = document.getElementById("eventBadges");

// ---- Message Batching ----
// Batch state/interaction/event messages to reduce WebSocket traffic
const MSG_BATCH_MS = 100;
let msgBatch = [];
let batchTimer = null;

function queueMsg(msg) {
  msgBatch.push(msg);
  if (!batchTimer) {
    batchTimer = setTimeout(flushBatch, MSG_BATCH_MS);
  }
}

function flushBatch() {
  batchTimer = null;
  if (!msgBatch.length || !ws || ws.readyState !== WebSocket.OPEN) { msgBatch = []; return; }
  // Deduplicate state updates: keep only latest per mupId
  const stateByMup = new Map();
  const others = [];
  for (const m of msgBatch) {
    if (m.type === 'state') stateByMup.set(m.mupId, m);
    else others.push(m);
  }
  const toSend = [...stateByMup.values(), ...others];
  for (const m of toSend) ws.send(JSON.stringify(m));
  msgBatch = [];
}

function escapeHtml(text) { return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }

// ---- Notices (errors, warnings, and a note when a message is sent while the chat is hidden) ----
// kind: 'error' draws the text in the error colour and keeps it a little longer.
function addEventBadge(label, text, kind) {
  const badge = document.createElement('div');
  const isError = kind === 'error';
  badge.className = isError ? 'event-badge error' : 'event-badge';
  const message = document.createElement('span');
  message.textContent = label ? `${label}：${text}` : String(text);
  badge.innerHTML = uiIcon(isError ? 'circle-alert' : 'info');
  badge.appendChild(message);
  eventBadges.appendChild(badge);
  setTimeout(() => badge.remove(), isError ? 6000 : 4000);
}

// Rename in place (the sandbox-free dashboard could use prompt(), but an inline field is quieter).
function inlineRename(el, current, commit, inputClass, allowEmpty) {
  if (el.querySelector('input')) return;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = inputClass;
  input.value = current;
  input.setAttribute('aria-label', '重新命名');
  el.textContent = '';
  el.appendChild(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (ok) => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    const changed = ok && v !== current && (allowEmpty || v);
    el.textContent = changed ? v : current;
    if (changed) commit(v);
  };
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.isComposing) finish(true); else if (e.key === 'Escape') finish(false); });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('pointerdown', (e) => e.stopPropagation());
  input.addEventListener('click', (e) => e.stopPropagation());
}

// ---- Save Indicator ----
let _saveTimer = null;
function showSaveIndicator() {
  const el = document.getElementById('saveIndicator');
  el.classList.add('show');
  clearTimeout(_saveTimer);
  _saveTimer = setTimeout(() => el.classList.remove('show'), 1500);
}

// ---- GridStack ----
// The canvas is a grid of units (a quarter of a cell, see layout.js). While the arrangement is automatic ('auto') the
// open panels tile the visible canvas by arrangePanels(); when the person drags or resizes a panel, or the model sets a
// layout, the arrangement becomes theirs ('manual') and is only changed by them until they choose 自動排列.
const GS_MARGIN = LAYOUT_GAP_PX / 2;
let grid;
let currentGeo = layoutGeometry(960, 640);
let layoutMode = 'auto';
const _panelOrder = []; // panel ids in the order they were opened: the order automatic arrangement keeps
let _restoring = true; // true from connect until workspace-restored has been applied: no entrance animation for restored panels
const _savedSlots = new Map(); // mupId -> { x, y, w, h } in units; consumed once, when the widget exists

function canvasSize() {
  const d = document.getElementById('dashboard');
  const cs = getComputedStyle(d);
  return {
    w: d.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
    h: d.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom),
  };
}

function measureGeometry() {
  const s = canvasSize();
  return layoutGeometry(s.w, s.h);
}

// GridStack ships position rules for up to 12 columns only; the grid has 4 columns per cell, so write them for the current count.
function ensureColumnCss(n) {
  let el = document.getElementById('mup-gs-columns');
  if (!el) { el = document.createElement('style'); el.id = 'mup-gs-columns'; document.head.appendChild(el); }
  const base = `.grid-stack.gs-${n} > .grid-stack-item`;
  const pct = (k) => `calc(100% * ${k} / ${n})`;
  const rules = [`${base} { width: ${pct(1)}; }`];
  for (let k = 1; k <= n; k++) rules.push(`${base}[gs-w="${k}"] { width: ${pct(k)}; }`);
  for (let k = 1; k < n; k++) rules.push(`${base}[gs-x="${k}"] { left: ${pct(k)}; }`);
  el.textContent = rules.join('\n');
}

function initGrid() {
  currentGeo = measureGeometry();
  ensureColumnCss(currentGeo.ucols);
  grid = GridStack.init({
    column: currentGeo.ucols,
    cellHeight: currentGeo.unitH,
    margin: GS_MARGIN,
    float: true,
    animate: false,
    sizeToContent: false,
    draggable: { handle: '.mup-card-header' },
    resizable: { handles: 'se' },
    minRow: 1,
  }, '#grid');
  let before = null;
  grid.on('dragstart resizestart', (event, el) => {
    document.body.classList.add('grid-stack-dragging');
    before = el ? JSON.stringify(gridItemBox(el)) : null;
  });
  grid.on('dragstop resizestop', (event, el) => {
    document.body.classList.remove('grid-stack-dragging');
    if (event.type === 'resizestop' && el) clearFit(el.getAttribute('gs-id'));
    // Only a panel that really moved or changed size becomes the person's arrangement (a click on the name bar does not).
    if (el && before !== null && JSON.stringify(gridItemBox(el)) !== before) setLayoutMode(layoutModeAfter(layoutMode, event.type === 'dragstop' ? 'user-moved' : 'user-resized'));
    debouncedSaveGrid();
  });
  const dashboard = document.getElementById('dashboard');
  if (typeof ResizeObserver === 'function') {
    let raf = 0;
    new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(relayoutGrid); }).observe(dashboard);
  } else {
    window.addEventListener('resize', relayoutGrid);
  }
  const autoBtn = document.getElementById('autoLayoutBtn');
  if (autoBtn) autoBtn.addEventListener('click', () => setLayoutMode(layoutModeAfter(layoutMode, 'choose-auto')));
  syncLayoutButton();
}

// The canvas or the chat dock changed size: the units follow, and an automatic arrangement is worked out again.
function relayoutGrid() {
  if (!grid) return;
  const geo = measureGeometry();
  const prev = currentGeo;
  const colsChanged = geo.ucols !== prev.ucols;
  const boxes = colsChanged && layoutMode === 'manual' ? currentLayoutUnits() : null;
  currentGeo = geo;
  if (colsChanged) { ensureColumnCss(geo.ucols); grid.column(geo.ucols, 'none'); }
  grid.cellHeight(geo.unitH);
  refreshMinSizes();
  if (layoutMode === 'auto') arrangeAuto(false);
  else if (boxes) {
    grid.batchUpdate();
    for (const b of boxes) {
      const item = findWidget(b.id);
      if (item) grid.update(item, layoutRescaleColumns(b, prev.ucols, geo.ucols));
    }
    grid.batchUpdate(false);
  }
}

function refreshMinSizes() {
  if (!grid) return;
  grid.batchUpdate();
  for (const item of grid.getGridItems()) {
    const mup = mups.get(item.getAttribute('gs-id'));
    if (!mup) continue;
    const size = panelGridSize(mup.manifest.grid, currentGeo);
    grid.update(item, { minW: size.minW, minH: size.minH });
  }
  grid.batchUpdate(false);
}

// ---- Arrangement ----
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');
let _flowTimer = null;

// A short transition for the changes the person can watch (a panel opened or closed, 自動排列). Not for restoring,
// and not while the window or the chat dock is being resized (that fires every frame).
function beginFlow(animate) {
  const el = document.getElementById('grid');
  if (!el) return;
  clearTimeout(_flowTimer);
  if (animate && !_restoring && !REDUCED_MOTION.matches) {
    el.classList.add('grid-stack-animate');
    _flowTimer = setTimeout(() => el.classList.remove('grid-stack-animate'), 320);
  } else {
    el.classList.remove('grid-stack-animate');
  }
}

function autoPanelList(extra) {
  const list = [];
  for (const id of _panelOrder) {
    const mup = extra && extra.id === id ? extra : mups.get(id);
    if (mup) list.push({ id, grid: mup.manifest.grid, contentH: mup.contentH || 0 });
  }
  return list;
}

// Every box is set inside one batch so that no panel is pushed aside by another one that has not moved yet; a box that
// GridStack still moved (it keeps each panel's minimum size) is set once more.
function applyArrangement(items, animate) {
  if (!grid) return;
  beginFlow(animate);
  for (let pass = 0; pass < 2; pass++) {
    grid.batchUpdate();
    for (const it of items) {
      const item = findWidget(it.id);
      if (!item) continue;
      const b = gridItemBox(item);
      if (pass === 0 || b.x !== it.x || b.y !== it.y || b.w !== it.w || b.h !== it.h) grid.update(item, { x: it.x, y: it.y, w: it.w, h: it.h });
    }
    grid.batchUpdate(false);
    if (items.every((it) => { const item = findWidget(it.id); if (!item) return true; const b = gridItemBox(item); return b.x === it.x && b.y === it.y && b.w === it.w && b.h === it.h; })) break;
  }
}

function arrangeAuto(animate) {
  const plan = arrangePanels(autoPanelList(), currentGeo);
  applyArrangement(plan.items, animate);
  return plan;
}

function setLayoutMode(mode, opts) {
  const was = layoutMode;
  layoutMode = mode;
  syncLayoutButton();
  if (mode === 'auto' && was !== 'auto') arrangeAuto(!(opts && opts.quiet));
  if (!(opts && opts.nosave)) debouncedSaveGrid();
}

function syncLayoutButton() {
  const btn = document.getElementById('autoLayoutBtn');
  if (!btn) return;
  const auto = layoutMode === 'auto';
  btn.classList.toggle('active', auto);
  btn.setAttribute('aria-pressed', String(auto));
  btn.title = auto ? '目前由系統自動排列；拖曳或調整面板後會改為手動' : '恢復自動排列，面板會自動鋪滿畫面';
}

let _gridSaveTimer = null;
function debouncedSaveGrid() {
  clearTimeout(_gridSaveTimer);
  _gridSaveTimer = setTimeout(saveGridLayout, 500);
}

// An explicit size (saved layout, setLayout, user resize) ends the one-time fit to content.
function clearFit(mupId) {
  const m = mups.get(mupId);
  if (m) m.fit = false;
}

function gridItemBox(item) {
  const n = item.gridstackNode || {};
  return { x: n.x ?? 0, y: n.y ?? 0, w: n.w ?? 1, h: n.h ?? 1 };
}

// Boxes in units (what GridStack holds).
function currentLayoutUnits() {
  const layout = [];
  if (!grid) return layout;
  for (const item of grid.getGridItems()) {
    const id = item.getAttribute('gs-id');
    if (id) layout.push({ id, ...gridItemBox(item) });
  }
  return layout;
}

// Boxes in cells (what is saved and what the model sees), to a quarter cell.
function currentLayoutItems() {
  return currentLayoutUnits().map((l) => ({ id: l.id, ...layoutUnitsToCells(l) }));
}

function findWidget(mupId) {
  if (!grid) return null;
  for (const item of grid.getGridItems()) if (item.getAttribute('gs-id') === mupId) return item;
  return null;
}

// An automatic arrangement is saved as no layout at all, so that it is worked out again for the next session's canvas;
// a manual one is marked `manual`: a saved layout without that mark (written before automatic arrangement existed) is not kept.
function saveGridLayout() {
  if (!grid || !ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({ type: "save-grid-layout", layout: layoutMode === 'auto' ? [] : currentLayoutItems().map((l) => ({ ...l, manual: true })) }));
}

// Apply saved slots to the widgets that exist; each slot is used once (a panel that is closed and opened again is placed afresh).
function applySavedSlots() {
  if (!grid || _savedSlots.size === 0) return;
  grid.batchUpdate();
  for (const [id, slot] of [..._savedSlots]) {
    const item = findWidget(id);
    if (!item) continue;
    grid.update(item, { x: slot.x, y: slot.y, w: slot.w, h: slot.h });
    _savedSlots.delete(id);
    clearFit(id);
  }
  grid.batchUpdate(false);
}

// Slots are kept in units; a saved layout is in cells.
function cellsToSlot(box) { return layoutCellsToUnits(box, currentGeo.ucols); }

function rememberSavedLayout(layout) {
  const { layout: items } = normalizeSavedLayout(layout, currentGeo.cols);
  _savedSlots.clear();
  for (const l of items) _savedSlots.set(l.id, cellsToSlot(l));
  return items.length;
}

window.addEventListener('beforeunload', () => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    saveGridLayout();
    for (const [mupId, mup] of mups) {
      if (mup.customName) {
        ws.send(JSON.stringify({ type: "rename-mup", mupId, customName: mup.customName }));
      }
    }
  }
});

// ---- WebSocket (with exponential backoff) ----
let _reconnectDelay = 1000;
const _maxReconnectDelay = 30000;

function setConnectionStatus(state) {
  statusDot.className = "status-sq " + state;
  statusDot.title = state === 'connected' ? '已連線' : state === 'connecting' ? '連線中' : '連線中斷';
}

function connect() {
  const wsUrl = `ws://${location.host}`;
  ws = new WebSocket(wsUrl);
  ws.onopen = () => {
    setConnectionStatus("connected");
    _reconnectDelay = 1000;
    callMap.clear();
    _restoring = true;
    if (grid) {
      ws.send(JSON.stringify({ type: "ready" }));
      for (const [mupId] of mups) {
        ws.send(JSON.stringify({ type: "mup-loaded", mupId }));
      }
    }
  };
  ws.onclose = (event) => {
    setConnectionStatus("disconnected");
    aiResetAll();
    shellAiIdle();
    if (event.code !== 4001) setTimeout(connect, _reconnectDelay);
    _reconnectDelay = Math.min(_reconnectDelay * 2, _maxReconnectDelay);
  };
  ws.onerror = () => { setConnectionStatus("disconnected"); };
  ws.onmessage = (e) => {
    try { handleServerMessage(JSON.parse(e.data)); }
    catch (err) { console.error("Invalid message:", err); }
  };
}

// ---- Server Message Handling ----
let catalog = [];
const loadingBar = document.getElementById('loadingBar');

function clearAllMupWidgets() {
  if (grid) {
    for (const item of grid.getGridItems()) {
      const gid = item.getAttribute('gs-id');
      if (gid !== '__manager__' && gid !== 'mup-chat') grid.removeWidget(item);
    }
  }
  for (const mup of mups.values()) mup.port?.close();
  mups.clear();
  _panelOrder.length = 0;
  updateEmptyState();
}

function handleServerMessage(msg) {
  switch (msg.type) {
    case "mup-catalog": catalog = msg.catalog; renderLibrary(); updateEmptyState(); break;
    case "error": addEventBadge("錯誤", msg.message || "發生未知的錯誤", 'error'); break;
    case "folder-tree":
      folderTree = msg.tree || [];
      if (msg.path) setLibraryPath(msg.path);
      break;
    case "load-mup": loadMup(msg.mupId, msg.html, msg.manifest); break;
    case "call":
      loadingBar.classList.add('active');
      callMupFunction(msg.callId, msg.mupId, msg.fn, msg.args);
      break;
    case "auto-saved": showSaveIndicator(); break;
    case "workspace-restored":
      if (msg.customNames) window._pendingCustomNames = msg.customNames;
      // A saved manual layout is kept as it is; one from before the automatic arrangement (no `manual` mark) falls back to automatic.
      if (layoutSavedIsManual(msg.gridLayout) && rememberSavedLayout(msg.gridLayout) > 0) {
        setLayoutMode(layoutModeAfter(layoutMode, 'restored', 1), { nosave: true });
        applySavedSlots();
      }
      if (msg.name) setWorkspaceName(msg.name);
      _restoring = false;
      break;
    case "mups-path-changed": setLibraryPath(msg.path); break;
    case "mups-path-error":
      addEventBadge("錯誤", (msg.errors || []).join("；"), 'error');
      break;
    case "mups-path-warnings":
      addEventBadge("提醒", (msg.warnings || []).join("；"));
      break;
    case "set-layout":
      if (grid && msg.layout) {
        setLayoutMode(layoutModeAfter(layoutMode, 'model-layout'), { nosave: true }); // an explicit arrangement is the model's, and stays until 自動排列
        beginFlow(true);
        grid.batchUpdate();
        for (const saved of msg.layout) {
          const item = findWidget(saved.id);
          const slot = cellsToSlot(saved);
          clearFit(saved.id);
          if (item) grid.update(item, slot);
          else _savedSlots.set(saved.id, slot);
        }
        grid.batchUpdate(false);
        debouncedSaveGrid();
      }
      break;
    case "get-layout":
      if (grid) {
        ws.send(JSON.stringify({
          type: "grid-layout-info",
          cols: currentGeo.cols,
          cellSize: Math.round(currentGeo.cellH),
          cellGap: 2 * GS_MARGIN,
          viewportWidth: window.innerWidth,
          layout: currentLayoutItems(),
        }));
      }
      break;
    case "mup-deactivated":
      removeMup(msg.mupId);
      break;
    case "permission-request":
      showPermissionRequest(msg.requestId, msg.toolName, msg.description, msg.inputPreview);
      break;
    case "thinking":
      setThinkingIndicator(msg.active);
      shellAiThinking(msg.active);
      break;
    case "agent-activity":
      handleAgentActivity(msg);
      break;
    case "agent-compose":
      chatHandleCompose(msg);
      break;
    case "agent-trigger":
      chatHandleTrigger(msg);
      break;
    case "chat-delta": chatHandleDelta(msg.text); break;
    case "chat-commit": chatHandleCommit(); break;
    case "chat-discard": chatHandleDiscard(); break;
    case "host-info": shellHostInfo(msg); break;
    case "system-response": {
      const req = systemRequestMap.get(msg.requestId);
      if (req) {
        systemRequestMap.delete(msg.requestId);
        const mup = mups.get(req.mupId);
        if (mup && mup.port) {
          if (msg.result?.error) {
            mup.port.postMessage({ jsonrpc: "2.0", id: req.jsonrpcId, error: { code: -32603, message: msg.result.error } });
          } else {
            mup.port.postMessage({ jsonrpc: "2.0", id: req.jsonrpcId, result: msg.result });
          }
        }
      }
      break;
    }
  }
}

// ---- AI activity on panels ----
// While the AI has a call in flight on a panel, its widget carries .ai-operating (the highlighter on the panel's edge).
// A call can finish in milliseconds, so the mark stays visible for a minimum time.
const AI_MARK_MIN_MS = 800;
const aiOperating = new Map(); // mupId -> { count, since, timer }

function panelDisplayName(mupId) {
  const mup = mups.get(mupId);
  if (mup) {
    const el = findWidget(mupId)?.querySelector('.mup-name');
    return (el && el.textContent) || mup.customName || mup.manifest.name || mupId;
  }
  const entry = catalog.find((c) => c.id === mupId);
  return entry ? entry.name : mupId;
}

function applyOperatedClass(mupId, on) {
  const item = findWidget(mupId);
  if (item) item.classList.toggle('ai-operating', on);
}

function markPanelOperated(mupId, on) {
  if (!mupId) return;
  let s = aiOperating.get(mupId);
  if (on) {
    if (!s) { s = { count: 0, since: Date.now(), timer: null }; aiOperating.set(mupId, s); }
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    if (s.count === 0) s.since = Date.now();
    s.count++;
    if (maximizedId && maximizedId !== mupId) setPanelMaximized(maximizedId, false); // the panel the AI works on must not be hidden behind this one
    applyOperatedClass(mupId, true);
    ensurePanelVisible(mupId);
    return;
  }
  if (!s) return;
  s.count = Math.max(0, s.count - 1);
  if (s.count > 0) return;
  const wait = Math.max(0, s.since + AI_MARK_MIN_MS - Date.now());
  s.timer = setTimeout(() => { aiOperating.delete(mupId); applyOperatedClass(mupId, false); }, wait);
}

// Bring a panel into view when it is mostly off screen (the dashboard scrolls vertically).
function ensurePanelVisible(mupId, flash) {
  const item = findWidget(mupId);
  if (!item) return;
  const d = document.getElementById('dashboard').getBoundingClientRect();
  const r = item.getBoundingClientRect();
  const visible = Math.max(0, Math.min(r.bottom, d.bottom) - Math.max(r.top, d.top));
  if (visible < Math.min(r.height, d.height) * 0.7) item.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  if (flash) flashPanel(item, 'mup-locate', 1500);
}

// A short mark on a panel's edge: 'mup-new' (yellow) for what the AI just opened, 'mup-locate' (ink) when the person asked to see a panel.
function flashPanel(item, cls, ms) {
  const content = item.querySelector('.grid-stack-item-content');
  if (!content) return;
  content.classList.remove('mup-new', 'mup-locate');
  void content.offsetWidth;
  content.classList.add(cls);
  setTimeout(() => content.classList.remove(cls), ms);
}

const aiCalls = new Map(); // callId -> mupId (so "end" marks the same panel "start" did)

function aiResetAll() {
  aiCalls.clear();
  for (const [mupId, s] of aiOperating) { if (s.timer) clearTimeout(s.timer); applyOperatedClass(mupId, false); }
  aiOperating.clear();
}

function handleAgentActivity(msg) {
  if (msg.phase === 'start') {
    aiCalls.set(msg.callId, msg.mupId || null);
    if (msg.mupId) markPanelOperated(msg.mupId, true);
  } else if (msg.phase === 'end') {
    const started = aiCalls.get(msg.callId);
    aiCalls.delete(msg.callId);
    // Panels that were opened or created by this very call exist only now; make sure they are marked and then released.
    if (started) markPanelOperated(started, false);
    else if (msg.mupId && findWidget(msg.mupId)) { markPanelOperated(msg.mupId, true); markPanelOperated(msg.mupId, false); }
  }
  chatHandleActivity(msg);
  shellAiActivity(msg);
}

// ---- MUP Loading ----
const pendingMups = [];

function loadMup(mupId, html, manifest) {
  if (mupId === 'mup-chat') { initChatWidget(); return; }
  if (grid) {
    for (const item of grid.getGridItems()) {
      if (item.getAttribute('gs-id') === mupId) {
        const current = mups.get(mupId);
        if (current) {
          current.port?.close();
          current.html = html;
          current.manifest = manifest;
          current.loaded = true;
          setupMupIframe(mupId, manifest, current.iframe, html);
        }
        return;
      }
    }
  }
  if (!grid) { pendingMups.push({ mupId, html, manifest }); return; }
  createPanelWidget(mupId, html, manifest);
}

function createPanelWidget(mupId, html, manifest) {
  const displayName = (window._pendingCustomNames && window._pendingCustomNames[mupId]) || manifest.name;
  // Security: filter manifest permissions through allowlist
  const ALLOWED_PERMS = ['microphone', 'camera', 'clipboard-read', 'clipboard-write'];
  const safePerms = (manifest.permissions || []).filter(p => ALLOWED_PERMS.includes(p));
  const allowAttr = safePerms.length ? ` allow="${safePerms.map(p => p + " 'src'").join('; ')}"` : '';

  // Size and position: a saved slot (used once); else, in an automatic arrangement, the tile the new tiling gives it
  // (the others move to their new tiles at the same time); else, next to the person's arrangement, the first free spot on screen.
  const size = panelGridSize(manifest.grid, currentGeo);
  const saved = _savedSlots.get(mupId);
  const animate = !_restoring;
  _panelOrder.push(mupId);
  let box;
  let moves = null;
  if (saved) { box = saved; _savedSlots.delete(mupId); }
  else {
    const placed = layoutForOpen(layoutMode, currentLayoutUnits(), autoPanelList({ id: mupId, manifest }), mupId, currentGeo);
    box = placed.box;
    moves = placed.others;
  }

  const el = document.createElement('div');
  el.classList.add('grid-stack-item');
  el.setAttribute('gs-x', String(box.x));
  el.setAttribute('gs-y', String(box.y));
  el.setAttribute('gs-w', String(box.w));
  el.setAttribute('gs-h', String(box.h));
  el.setAttribute('gs-min-w', String(size.minW));
  el.setAttribute('gs-min-h', String(size.minH));
  el.setAttribute('gs-id', mupId);
  el.innerHTML = `
    <div class="grid-stack-item-content">
      <div class="mup-card-header">
        ${panelTile(mupId, 24)}
        <span class="mup-name" title="點擊重新命名">${escapeHtml(displayName)}</span>
        <span class="mup-header-spacer"></span>
        <button class="icon-btn sm mup-max-btn" title="放大面板" aria-label="放大面板">${uiIcon('maximize-2')}</button>
        <button class="icon-btn sm mup-close-btn" data-mup-id="${escapeHtml(mupId)}" title="關閉面板" aria-label="關閉面板">${uiIcon('x')}</button>
      </div>
      <div class="mup-card-body"${manifest.darkMode ? ' data-dark-mode' : ''}>
        <iframe title="${escapeHtml(displayName)}" sandbox="allow-scripts allow-same-origin allow-popups allow-downloads"${allowAttr}></iframe>
      </div>
    </div>`;

  const closeBtn = el.querySelector('.mup-close-btn');
  closeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    removeMup(mupId, el);
  });

  const maxBtn = el.querySelector('.mup-max-btn');
  maxBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
  maxBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setPanelMaximized(mupId, maximizedId !== mupId);
  });

  const nameEl = el.querySelector('.mup-name');
  nameEl.addEventListener('pointerdown', (e) => e.stopPropagation());
  nameEl.addEventListener('click', () => {
    inlineRename(nameEl, nameEl.textContent, (newName) => {
      const mup = mups.get(mupId);
      if (mup) mup.customName = newName;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "rename-mup", mupId, customName: newName }));
      }
    }, 'mup-name-input');
  });

  const widget = grid.makeWidget(el);
  if (moves && moves.length) applyArrangement(moves, animate);
  debouncedSaveGrid();
  // A panel the AI opened or built gets the highlighter on its edge; one the person opened from the drawer does not (they saw their own hand).
  if (animate) {
    if (typeof libConsumeUserOpen === 'function' && libConsumeUserOpen()) flashPanel(widget, 'mup-locate', 1500);
    else flashPanel(widget, 'mup-new', 2800);
  }
  if (aiOperating.has(mupId)) applyOperatedClass(mupId, true);

  // Store blueprint for lazy iframe creation
  // iframe is NOT created until first function call or user interaction
  const iframe = widget.querySelector('iframe');
  // A panel that was placed by the host (not restored, no preferred height in its manifest) may grow once to fit its content.
  const fit = !saved && !_restoring && !layoutPositiveInt(manifest.grid && manifest.grid.preferredHeight);
  mups.set(mupId, { iframe, port: null, manifest, customName: null, html, loaded: false, fit, contentH: 0 });

  // Lazy: use IntersectionObserver to load iframe when visible
  const observer = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) {
      observer.disconnect();
      ensureMupLoaded(mupId);
    }
  }, { threshold: 0.1 });
  observer.observe(el);

  updateEmptyState();
  renderLibrary();
  if (animate) ensurePanelVisible(mupId);
}

// Load iframe on-demand (lazy)
function ensureMupLoaded(mupId) {
  const mup = mups.get(mupId);
  if (!mup || mup.loaded) return;
  mup.loaded = true;
  setupMupIframe(mupId, mup.manifest, mup.iframe, mup.html);
}

function setupMupIframe(mupId, manifest, iframe, html) {
  const sdkScript = `<script>${MUP_SDK_SOURCE}<\/script>`;
  let injected = html;
  if (injected.includes("</head>")) {
    injected = injected.replace("</head>", sdkScript + "\n</head>");
  } else if (injected.includes("<body")) {
    injected = injected.replace(/<body([^>]*)>/, `<body$1>\n${sdkScript}`);
  } else {
    injected = sdkScript + "\n" + injected;
  }
  injected = injected.replace(/<script[^>]*src="[^"]*mup-sdk\.js"[^>]*><\/script>/g, "");

  const blob = new Blob([injected], { type: "text/html" });
  const blobUrl = URL.createObjectURL(blob);

  const channel = new MessageChannel();
  const port = channel.port1;
  port.onmessage = (e) => { if (mups.get(mupId)?.port === port) handleMupMessage(mupId, manifest.name, e.data); };

  iframe.onload = () => {
    URL.revokeObjectURL(blobUrl);
    iframe.contentWindow.postMessage({ type: "mup:init" }, "*", [channel.port2]);
    const initId = nextMsgId++;
    initResolvers.set(initId, mupId);
    const box = gridItemBox(findWidget(mupId) || { gridstackNode: { w: 1, h: 1 } });
    const initParams = {
      protocolVersion: "mup/2026-03-17",
      hostInfo: { name: "MUP MCP Panel", version: "0.1.0" },
      gridAllocation: { width: Math.max(1, Math.round(box.w / LAYOUT_SUB)), height: Math.max(1, Math.round(box.h / LAYOUT_SUB)) },
      theme: document.documentElement.getAttribute('data-theme') || 'light',
    };
    port.postMessage({ jsonrpc: "2.0", id: initId, method: "initialize", params: initParams });
  };
  iframe.onerror = () => {
    URL.revokeObjectURL(blobUrl);
    const body = iframe.parentElement;
    if (body) body.innerHTML = '<div class="mup-load-error">面板載入失敗</div>';
  };

  iframe.src = blobUrl;
  // Update existing mup entry with port (lazy loading stores mup before iframe is ready)
  const existing = mups.get(mupId);
  if (existing) {
    existing.port = port;
  } else {
    mups.set(mupId, { iframe, port, manifest, customName: null, html, loaded: true });
  }
}

function handleMupMessage(mupId, mupName, data) {
  if (!data || data.jsonrpc !== "2.0") return;

  if ("id" in data && !("method" in data)) {
    if (initResolvers.has(data.id)) {
      initResolvers.delete(data.id);
      const catEntry = catalog.find(c => c.id === mupId);
      if (catEntry) catEntry.active = true;
      renderLibrary();
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "mup-loaded", mupId }));
      if (mups.get(mupId)?.fit) { setTimeout(() => fitPanelToContent(mupId), 700); setTimeout(() => fitPanelToContent(mupId), 2500); }
      return;
    }
    if (callMap.has(data.id)) {
      const callId = callMap.get(data.id);
      callMap.delete(data.id);
      const result = data.error
        ? { content: [{ type: "text", text: data.error.message || "Error" }], isError: true }
        : (data.result || { content: [{ type: "text", text: "No result" }], isError: false });
      loadingBar.classList.remove('active');
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "result", callId, result }));
      return;
    }
    return;
  }

  // MUP-to-host requests (have both id and method, e.g. system/request)
  if ("id" in data && "method" in data) {
    if (data.method === "system/request" && ws && ws.readyState === WebSocket.OPEN) {
      const requestId = `sys_${mupId}_${data.id}`;
      systemRequestMap.set(requestId, { mupId, jsonrpcId: data.id });
      ws.send(JSON.stringify({
        type: "system-request", requestId, mupId,
        action: data.params?.action || "", args: data.params?.params || {}
      }));
    }
    return;
  }

  if ("method" in data && !("id" in data)) {
    if (data.method === "notifications/state/update") {
      queueMsg({ type: "state", mupId, summary: data.params?.summary || "", data: data.params?.data });
    } else if (data.method === "notifications/interaction") {
      queueMsg({ type: "interaction", mupId, action: data.params?.action || "", summary: data.params?.summary || "", data: data.params?.data });
    } else if (data.method === "notifications/event") {
      queueMsg({ type: "mup-event", mupId, event: data.params?.event || "", data: data.params?.data });
    }
  }
}

// A host-placed panel whose page is taller than the space it got (e.g. a generated quiz whose answer buttons would
// otherwise be cut off) asks for more height, once: in an automatic arrangement that raises its minimum height (the
// tiling is worked out again), next to a hand-made arrangement it grows by whole units, never beyond the visible rows.
// Pages that size themselves to the viewport report no overflow.
function fitPanelToContent(mupId) {
  const mup = mups.get(mupId);
  const item = findWidget(mupId);
  if (!mup || !mup.fit || !item || !mup.iframe) return;
  let doc;
  try { doc = mup.iframe.contentDocument; } catch { return; }
  if (!doc || !doc.documentElement) return;
  const view = mup.iframe.clientHeight;
  const needed = Math.max(doc.documentElement.scrollHeight, doc.body ? doc.body.scrollHeight : 0);
  if (!view || needed <= view + 8) return;
  if (layoutMode === 'auto') {
    if (needed > (mup.contentH || 0)) { mup.contentH = needed; arrangeAuto(true); }
    return;
  }
  const box = gridItemBox(item);
  const h = Math.min(Math.max(box.h, currentGeo.vrows), box.h + Math.ceil((needed - view) / currentGeo.unitH));
  if (h > box.h) { grid.update(item, { h }); debouncedSaveGrid(); }
}

function callMupFunction(callId, mupId, fn, args) {
  if (mupId === 'mup-chat') {
    const result = handleChatFunctionCall(fn, args || {});
    loadingBar.classList.remove('active');
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "result", callId, result }));
    return;
  }
  const mup = mups.get(mupId);
  if (!mup) {
    loadingBar.classList.remove('active');
    if (ws && ws.readyState === WebSocket.OPEN)
      ws.send(JSON.stringify({ type: "result", callId, result: { content: [{ type: "text", text: `MUP not loaded: ${mupId}` }], isError: true } }));
    return;
  }
  // Lazy load: ensure iframe is created before calling
  if (!mup.loaded) {
    ensureMupLoaded(mupId);
    // Wait for iframe to initialize, then retry
    const onLoaded = () => {
      const msgId = nextMsgId++;
      callMap.set(msgId, callId);
      mup.port.postMessage({ jsonrpc: "2.0", id: msgId, method: "functions/call", params: { name: fn, arguments: args || {}, source: "llm" } });
    };
    // The mup-loaded event from server confirms initialization
    const checkReady = setInterval(() => {
      if (mup.port) { clearInterval(checkReady); onLoaded(); }
    }, 50);
    setTimeout(() => clearInterval(checkReady), 30000); // 30s timeout
    return;
  }
  const msgId = nextMsgId++;
  callMap.set(msgId, callId);
  mup.port.postMessage({ jsonrpc: "2.0", id: msgId, method: "functions/call", params: { name: fn, arguments: args || {}, source: "llm" } });
}

function removeMup(mupId, widgetEl) {
  if (widgetEl) {
    try { grid.removeWidget(widgetEl); } catch {}
  } else {
    const item = findWidget(mupId);
    if (item) grid.removeWidget(item);
  }
  mups.get(mupId)?.port?.close();
  mups.delete(mupId);
  _savedSlots.delete(mupId);
  if (maximizedId === mupId) maximizedId = null;
  const at = _panelOrder.indexOf(mupId);
  if (at >= 0) _panelOrder.splice(at, 1);
  // The others re-flow into the space. An arrangement belongs to the panels in it: with none left, automatic returns.
  if (_panelOrder.length === 0) setLayoutMode(layoutModeAfter(layoutMode, 'all-closed'), { quiet: true });
  else applyArrangement(layoutForClose(layoutMode, autoPanelList(), currentGeo), true);
  debouncedSaveGrid();
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "deactivate-mup", mupId }));
  }
  const entry = catalog.find(c => c.id === mupId);
  if (entry) entry.active = false;
  renderLibrary();
  updateEmptyState();
}

// ---- Maximise: one panel can cover the canvas; the arrangement underneath is not touched ----
let maximizedId = null;

// The canvas box (inside its padding) in viewport coordinates: the maximised panel is fixed to it.
function placeMaximized() {
  if (!maximizedId) return;
  const item = findWidget(maximizedId);
  const content = item && item.querySelector('.grid-stack-item-content');
  if (!content) return;
  const d = document.getElementById('dashboard');
  const r = d.getBoundingClientRect();
  const cs = getComputedStyle(d);
  const pl = parseFloat(cs.paddingLeft), pt = parseFloat(cs.paddingTop);
  const w = d.clientWidth - pl - parseFloat(cs.paddingRight);
  const h = d.clientHeight - pt - parseFloat(cs.paddingBottom);
  Object.assign(content.style, { position: 'fixed', inset: 'auto', margin: '0', left: (r.left + pl) + 'px', top: (r.top + pt) + 'px', width: w + 'px', height: h + 'px' });
}

function setPanelMaximized(mupId, on) {
  if (on && maximizedId && maximizedId !== mupId) setPanelMaximized(maximizedId, false);
  const item = findWidget(mupId);
  if (!item) { if (!on && maximizedId === mupId) maximizedId = null; return; }
  const content = item.querySelector('.grid-stack-item-content');
  item.classList.toggle('mup-max', on);
  if (on) {
    maximizedId = mupId;
    placeMaximized();
  } else {
    if (maximizedId === mupId) maximizedId = null;
    if (content) for (const p of ['position', 'inset', 'margin', 'left', 'top', 'width', 'height']) content.style.removeProperty(p);
  }
  try { grid.movable(item, !on); grid.resizable(item, !on); } catch {}
  const btn = item.querySelector('.mup-max-btn');
  if (btn) {
    const label = on ? '還原面板大小' : '放大面板';
    btn.innerHTML = uiIcon(on ? 'minimize-2' : 'maximize-2');
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }
}

if (typeof ResizeObserver === 'function') new ResizeObserver(placeMaximized).observe(document.getElementById('dashboard'));
window.addEventListener('resize', placeMaximized);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && maximizedId && !libOpen) setPanelMaximized(maximizedId, false); });

// ---- Workspace Name ----
const headerTitle = document.getElementById('headerTitle');
let workspaceName = '';

function setWorkspaceName(name) {
  workspaceName = name || '';
  if (headerTitle) headerTitle.textContent = workspaceName || '工作區';
  document.title = workspaceName ? `${workspaceName} - MUP` : 'MUP 面板';
}

if (headerTitle) {
  headerTitle.addEventListener('click', () => {
    inlineRename(headerTitle, workspaceName || '工作區', (name) => {
      setWorkspaceName(name);
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "rename-workspace", name }));
      }
    }, 'header-title-input', false);
  });
}

// ---- Save Button ----
const flushSaveBtn = document.getElementById('flushSaveBtn');
if (flushSaveBtn) {
  flushSaveBtn.addEventListener('click', () => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "flush-save" }));
      showSaveIndicator();
    }
  });
}
