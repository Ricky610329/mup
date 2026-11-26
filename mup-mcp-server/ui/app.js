// ---- Theme ----
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('mup-theme', theme);
  const btn = document.getElementById('themeToggleBtn');
  btn.textContent = theme === 'dark' ? '淺色' : '深色';
  btn.title = theme === 'dark' ? '切換為淺色模式' : '切換為深色模式';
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
  badge.textContent = label ? `${label}：${text}` : String(text);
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
// Column count and row height follow the canvas size (see layout.js); a panel's size comes from its manifest.grid.
const GS_MARGIN = 6;
let grid;
let currentGeo = { cols: 4, rows: 3, cellW: 240, cellH: 240 };
let currentCols = 4;
let _restoring = true; // true from connect until workspace-restored has been applied: no entrance animation for restored panels
const _savedSlots = new Map(); // mupId -> { x, y, w, h }; consumed once, when the widget exists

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

function initGrid() {
  currentGeo = measureGeometry();
  currentCols = currentGeo.cols;
  grid = GridStack.init({
    column: currentGeo.cols,
    cellHeight: currentGeo.cellH,
    margin: GS_MARGIN,
    float: false,
    animate: false,
    sizeToContent: false,
    draggable: { handle: '.mup-card-header' },
    resizable: { handles: 'se' },
    minRow: 1,
  }, '#grid');
  grid.on('dragstart resizestart', () => document.body.classList.add('grid-stack-dragging'));
  grid.on('dragstop resizestop', (event, el) => {
    document.body.classList.remove('grid-stack-dragging');
    if (event.type === 'resizestop' && el) clearFit(el.getAttribute('gs-id'));
    debouncedSaveGrid();
  });
  const dashboard = document.getElementById('dashboard');
  if (typeof ResizeObserver === 'function') {
    let raf = 0;
    new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(relayoutGrid); }).observe(dashboard);
  } else {
    window.addEventListener('resize', relayoutGrid);
  }
}

function relayoutGrid() {
  if (!grid) return;
  const geo = measureGeometry();
  const colsChanged = geo.cols !== currentGeo.cols;
  currentGeo = geo;
  currentCols = geo.cols;
  if (colsChanged) grid.column(geo.cols, 'compact');
  grid.cellHeight(geo.cellH);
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

function currentLayoutItems() {
  const layout = [];
  if (!grid) return layout;
  for (const item of grid.getGridItems()) {
    const id = item.getAttribute('gs-id');
    if (id) layout.push({ id, ...gridItemBox(item) });
  }
  return layout;
}

function findWidget(mupId) {
  if (!grid) return null;
  for (const item of grid.getGridItems()) if (item.getAttribute('gs-id') === mupId) return item;
  return null;
}

function saveGridLayout() {
  if (!grid || !ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({ type: "save-grid-layout", layout: currentLayoutItems() }));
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

function rememberSavedLayout(layout) {
  const { layout: items } = normalizeSavedLayout(layout, currentGeo.cols);
  _savedSlots.clear();
  for (const l of items) _savedSlots.set(l.id, { x: l.x, y: l.y, w: l.w, h: l.h });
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
      if (msg.gridLayout) {
        rememberSavedLayout(msg.gridLayout);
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
        for (const saved of msg.layout) {
          const item = findWidget(saved.id);
          clearFit(saved.id);
          if (item) grid.update(item, { x: saved.x, y: saved.y, w: saved.w, h: saved.h });
          else _savedSlots.set(saved.id, { x: saved.x, y: saved.y, w: saved.w, h: saved.h });
        }
      }
      break;
    case "get-layout":
      if (grid) {
        ws.send(JSON.stringify({
          type: "grid-layout-info",
          cols: currentGeo.cols,
          cellSize: currentGeo.cellH,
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

  // Size and position: a saved slot (used once), else the manifest's hints placed in the first free spot on screen.
  const size = panelGridSize(manifest.grid, currentGeo);
  const saved = _savedSlots.get(mupId);
  let box;
  if (saved) { box = saved; _savedSlots.delete(mupId); }
  else box = placePanel(currentLayoutItems(), size, currentGeo);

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
        <span class="mup-name" title="點擊重新命名">${escapeHtml(displayName)}</span>
        <span class="mup-header-spacer"></span>
        <button class="mup-close-btn" data-mup-id="${escapeHtml(mupId)}" title="關閉面板" aria-label="關閉面板"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg></button>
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

  const animate = !_restoring;
  const widget = grid.makeWidget(el);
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
  mups.set(mupId, { iframe, port: null, manifest, customName: null, html, loaded: false, fit });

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
      gridAllocation: { width: box.w, height: box.h },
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

// Grow a host-placed panel (never shrink, never beyond the visible rows) when its page is taller than the space it got,
// e.g. a generated quiz whose answer buttons would otherwise be cut off. Pages that size themselves to the viewport report no overflow.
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
  const extra = needed - view;
  const box = gridItemBox(item);
  const rowPx = currentGeo.cellH + 2 * GS_MARGIN;
  const maxH = Math.max(box.h, currentGeo.rows);
  const h = Math.min(maxH, box.h + Math.ceil(extra / rowPx));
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
  debouncedSaveGrid();
  mups.get(mupId)?.port?.close();
  mups.delete(mupId);
  _savedSlots.delete(mupId);
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "deactivate-mup", mupId }));
  }
  const entry = catalog.find(c => c.id === mupId);
  if (entry) entry.active = false;
  renderLibrary();
  updateEmptyState();
}

// ---- Workspace Name ----
const headerTitle = document.getElementById('headerTitle');
let workspaceName = '';

function setWorkspaceName(name) {
  workspaceName = name || '';
  if (headerTitle) headerTitle.textContent = workspaceName || 'MUP 工作區';
  document.title = workspaceName ? `${workspaceName} - MUP` : 'MUP 面板';
}

if (headerTitle) {
  headerTitle.addEventListener('click', () => {
    inlineRename(headerTitle, workspaceName || 'MUP 工作區', (name) => {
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
