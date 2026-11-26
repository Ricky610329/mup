// ---- Dashboard shell: chat dock visibility and width, header busy indicator, host info, empty canvas ----

const SHELL_NARROW_QUERY = '(max-width: 899px)';
const SHELL_CHAT_MIN = 300;
const SHELL_CHAT_MAX = 640;
let shellHost = null; // the host-info message (agent host only)

function shellIsNarrow() { return window.matchMedia(SHELL_NARROW_QUERY).matches; }

function shellChatVisible() {
  return shellIsNarrow() ? document.body.classList.contains('chat-open') : !document.body.classList.contains('chat-hidden');
}

function shellSyncChatToggle() {
  const btn = document.getElementById('chatToggleBtn');
  if (!btn) return;
  const vis = shellChatVisible();
  btn.classList.toggle('active', vis);
  btn.setAttribute('aria-pressed', String(vis));
  btn.title = vis ? '隱藏對話' : '顯示對話';
  btn.setAttribute('aria-label', btn.title);
}

function shellSetChatVisible(visible) {
  if (shellIsNarrow()) document.body.classList.toggle('chat-open', !!visible);
  else {
    document.body.classList.toggle('chat-hidden', !visible);
    try { localStorage.setItem('mup-chat-hidden', visible ? '' : '1'); } catch {}
  }
  shellSyncChatToggle();
  if (visible) setTimeout(() => document.getElementById('chatInput')?.focus(), 80);
}

function shellRevealChat() { if (!shellChatVisible()) shellSetChatVisible(true); }

function shellSetChatWidth(px, persist) {
  const max = Math.min(SHELL_CHAT_MAX, Math.round(window.innerWidth * 0.6));
  const w = Math.max(SHELL_CHAT_MIN, Math.min(max, Math.round(px)));
  document.documentElement.style.setProperty('--chat-w', w + 'px');
  if (persist) { try { localStorage.setItem('mup-chat-width', String(w)); } catch {} }
  return w;
}

function initShell() {
  try {
    const w = Number(localStorage.getItem('mup-chat-width'));
    if (w) shellSetChatWidth(w, false);
    if (localStorage.getItem('mup-chat-hidden') === '1' && !shellIsNarrow()) document.body.classList.add('chat-hidden');
  } catch {}

  const splitter = document.getElementById('chatSplitter');
  const app = document.getElementById('app');
  if (splitter && app) {
    splitter.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      splitter.setPointerCapture(e.pointerId);
      document.body.classList.add('resizing-chat');
      const left = app.getBoundingClientRect().left;
      const move = (ev) => shellSetChatWidth(ev.clientX - left, false);
      const up = (ev) => {
        splitter.removeEventListener('pointermove', move);
        splitter.removeEventListener('pointerup', up);
        splitter.removeEventListener('pointercancel', up);
        document.body.classList.remove('resizing-chat');
        shellSetChatWidth(ev.clientX - left, true);
      };
      splitter.addEventListener('pointermove', move);
      splitter.addEventListener('pointerup', up);
      splitter.addEventListener('pointercancel', up);
    });
    splitter.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const cur = document.getElementById('chatDock').getBoundingClientRect().width;
      shellSetChatWidth(cur + (e.key === 'ArrowRight' ? 16 : -16), true);
    });
  }

  document.getElementById('chatToggleBtn')?.addEventListener('click', () => shellSetChatVisible(!shellChatVisible()));
  document.getElementById('libToggleBtn')?.addEventListener('click', () => setLibraryOpen(!libOpen));
  window.matchMedia(SHELL_NARROW_QUERY).addEventListener('change', shellSyncChatToggle);
  shellSyncChatToggle();
}

// ---- Header busy indicator ----

const shellAi = { thinking: false, calls: new Map() }; // callId -> label

function shellAiLabel(m) {
  const name = (id) => (typeof panelDisplayName === 'function' ? panelDisplayName(id) : id);
  if (m.tool === 'get_panel_authoring_guide') return '讀取面板撰寫指南';
  if (m.tool === 'create_panel') return '建立新面板';
  if (m.tool === 'open_panel') return m.mupId ? `開啟「${name(m.mupId)}」` : '開啟面板';
  if (m.tool === 'read_panel_source') return m.mupId ? `讀取「${name(m.mupId)}」的原始碼` : '讀取面板原始碼';
  if (m.mupId && m.fn) return `操作「${name(m.mupId)}」`;
  return m.tool;
}

function shellAiRender() {
  const chip = document.getElementById('aiChip');
  const text = document.getElementById('aiChipText');
  if (!chip || !text) return;
  const labels = [...shellAi.calls.values()];
  if (typeof chatBuild !== 'undefined' && chatBuild && chatBuild.working) labels.push('建立新面板');
  const on = shellAi.thinking || labels.length > 0;
  chip.classList.toggle('show', on);
  if (on) text.textContent = labels.length > 0 ? 'AI 正在' + labels[labels.length - 1] : (typeof chatStream !== 'undefined' && chatStream ? 'AI 正在回覆' : 'AI 正在思考');
}

function shellAiThinking(active) {
  shellAi.thinking = !!active;
  if (!active) shellAi.calls.clear();
  shellAiRender();
}

function shellAiActivity(m) {
  if (m.phase === 'start') shellAi.calls.set(m.callId, shellAiLabel(m));
  else if (m.phase === 'end') shellAi.calls.delete(m.callId);
  shellAiRender();
}

function shellAiIdle() {
  shellAi.thinking = false;
  shellAi.calls.clear();
  shellAiRender();
}

// ---- Host info (agent host only) ----

function shellHostInfo(msg) {
  shellHost = msg;
  const model = document.getElementById('chatModel');
  if (model && msg.model) { model.textContent = msg.model; model.title = `模型供應商：${msg.provider || '未知'}`; model.hidden = false; }
  libSetReadOnlyPath(msg.mode === 'agent');
  updateEmptyState();
}

// ---- Empty canvas ----

// Example requests for the empty canvas. Each works with the panel named in `need` (the panel ids of mups/); an example is only offered when that panel exists.
const SHELL_EXAMPLES = [
  { need: 'mup-slides', text: '幫我做三頁關於再生能源的簡報' },
  { need: 'mup-timer', text: '設定一個 25 分鐘的專注計時器' },
  { need: 'mup-chess', text: '開一盤西洋棋，我執白先走，你用黑棋回應我的每一步' },
  { need: 'mup-star-map', text: '現在台北的夜空看得到哪些星座？' },
  { need: 'mup-progress', text: '開啟進度面板，新增三個規劃旅行的任務' },
  { need: 'mup-diagram', text: '畫一張法案如何成為法律的流程圖' },
  { need: 'mup-notes', text: '用便利貼整理週末登山要帶的東西' },
];
const SHELL_BUILD_EXAMPLE = '幫我做一個新面板：五題的台灣地理小測驗';

function shellExamples() {
  const have = new Set(catalog.map((c) => c.id));
  const list = catalog.length === 0 ? SHELL_EXAMPLES.slice(0, 3) : SHELL_EXAMPLES.filter((e) => have.has(e.need));
  // One or two requests to try (the standard's empty state), and the one that builds a new panel when the host can.
  const out = list.slice(0, 2).map((e) => ({ text: e.text, need: e.need, build: false }));
  if (shellHost && shellHost.authoring) out.push({ text: SHELL_BUILD_EXAMPLE, need: '', build: true });
  return out;
}

function updateEmptyState() {
  const el = document.getElementById('emptyState');
  if (!el) return;
  const empty = !grid || grid.getGridItems().length === 0;
  el.classList.toggle('show', empty);
  if (!empty) return;
  const examples = shellExamples();
  const key = JSON.stringify(examples);
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.innerHTML = `
    <div class="empty-card">
      <div class="empty-tile">${uiIcon('layout-dashboard')}</div>
      <p class="empty-text">你和 AI 共用的小工具</p>
      <div class="empty-lines">${examples.map((e, i) => `<button type="button" class="empty-line" data-i="${i}">${panelTile(e.need, 18)}<span>「${escapeHtml(e.text)}」</span></button>`).join('')}</div>
    </div>`;
  el.querySelectorAll('.empty-line').forEach((btn) => {
    btn.addEventListener('click', () => chatSendText(examples[Number(btn.dataset.i)].text));
  });
}
