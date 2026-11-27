// ---- Dashboard shell: chat dock visibility and width, the header menu, the header's transient status, host info, empty canvas ----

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
  shellInitMenu();
}

// ---- Header menu (ellipsis): 自動排列, 立即儲存, the theme. Each row keeps its own handler (app.js); the menu only opens and closes. ----

function shellSetMenuOpen(open) {
  const btn = document.getElementById('headerMoreBtn');
  const menu = document.getElementById('headerMenu');
  if (!btn || !menu) return;
  menu.hidden = !open;
  btn.setAttribute('aria-expanded', String(!!open));
}

function shellInitMenu() {
  const btn = document.getElementById('headerMoreBtn');
  const menu = document.getElementById('headerMenu');
  if (!btn || !menu) return;
  btn.addEventListener('click', (e) => { e.stopPropagation(); shellSetMenuOpen(menu.hidden); });
  // A row does its work and closes the menu, except 自動排列, whose check mark is worth seeing change.
  menu.addEventListener('click', (e) => { const row = e.target.closest('.menu-item'); if (row && row.id !== 'autoLayoutBtn') shellSetMenuOpen(false); });
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && !btn.contains(e.target)) shellSetMenuOpen(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { shellSetMenuOpen(false); btn.focus(); } });
}

// ---- The header's transient status: the one quiet place for passing information ----
// In order of precedence: a notice (an error, 已儲存, a note while the chat is hidden), what the AI is doing right now,
// a connection that is not up. When there is nothing to say the place is empty.

const shellAi = { thinking: false, calls: new Map() }; // callId -> label
const shellStatus = { notice: null, timer: null, conn: 'connecting' };

function shellAiLabel(m) {
  const name = (id) => (typeof panelDisplayName === 'function' ? panelDisplayName(id) : id);
  if (m.tool === 'wait') return '等待';
  if (m.tool === 'get_panel_authoring_guide') return '讀取 MUP 撰寫指南';
  if (m.tool === 'create_panel') return '建立新的 MUP';
  if (m.tool === 'open_panel') return m.mupId ? `開啟「${name(m.mupId)}」` : '開啟 MUP';
  if (m.tool === 'read_panel_source') return m.mupId ? `讀取「${name(m.mupId)}」的原始碼` : '讀取 MUP 原始碼';
  if (m.mupId && m.fn) return `操作「${name(m.mupId)}」`;
  return m.tool;
}

function shellAiText() {
  const labels = [...shellAi.calls.values()];
  if (typeof chatBuild !== 'undefined' && chatBuild && chatBuild.working) labels.push('建立新的 MUP');
  if (!shellAi.thinking && labels.length === 0) return '';
  return 'AI ' + (labels.length > 0 ? '正在' + labels[labels.length - 1] : (typeof chatStream !== 'undefined' && chatStream ? '正在回覆' : '正在思考'));
}

function shellStatusRender() {
  const box = document.getElementById('headerStatus');
  if (!box) return;
  let sq = '', text = '', bad = false;
  const ai = shellAiText();
  if (shellStatus.notice) { text = shellStatus.notice.text; bad = shellStatus.notice.kind === 'error'; }
  else if (ai) { sq = '<i class="mark-sq blink"></i>'; text = ai; }
  else if (shellStatus.conn !== 'connected') {
    const lost = shellStatus.conn === 'disconnected';
    sq = `<i class="hs-sq${lost ? '' : ' wait'}"></i>`;
    text = lost ? '連線中斷，正在重新連線' : '連線中';
  }
  box.classList.toggle('bad', bad);
  if (!text) { if (box.innerHTML) box.innerHTML = ''; box.removeAttribute('title'); return; }
  const html = `${sq}<span class="hs-text">${escapeHtml(text)}</span>`;
  if (box.innerHTML !== html) box.innerHTML = html;
  box.title = text;
}

function shellNotice(text, kind, ms) {
  clearTimeout(shellStatus.timer);
  shellStatus.notice = { text: String(text), kind: kind || '' };
  shellStatus.timer = setTimeout(() => { shellStatus.notice = null; shellStatusRender(); }, ms || 4000);
  shellStatusRender();
}

function shellSetConnection(state) {
  shellStatus.conn = state;
  shellStatusRender();
}

// app.js and chat.js call these when the AI's state changes.
function shellAiRender() { shellStatusRender(); }

function shellAiThinking(active) {
  shellAi.thinking = !!active;
  if (!active) shellAi.calls.clear();
  shellAiRender();
}

// A call often ends within milliseconds: its label stays as long as the MUP's yellow ring does (AI_MARK_MIN_MS in app.js).
const SHELL_AI_LABEL_MIN_MS = 800;
const shellAiSince = new Map(); // callId -> when it started

function shellAiActivity(m) {
  if (m.phase === 'start') { shellAi.calls.set(m.callId, shellAiLabel(m)); shellAiSince.set(m.callId, Date.now()); }
  else if (m.phase === 'end') {
    const wait = Math.max(0, (shellAiSince.get(m.callId) || 0) + SHELL_AI_LABEL_MIN_MS - Date.now());
    shellAiSince.delete(m.callId);
    const done = () => { shellAi.calls.delete(m.callId); shellAiRender(); };
    if (wait > 0) setTimeout(done, wait); else done();
  }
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
  // The model's name is not shown at rest: it is the tooltip of the chat column's title.
  const title = document.getElementById('chatTitle');
  if (title && msg.model) title.title = `對話（模型：${msg.model}，供應商：${msg.provider || '未知'}）`;
  libSetReadOnlyPath(msg.mode === 'agent');
  updateEmptyState();
}

// ---- Empty canvas ----

// Example requests for the empty canvas. Each works with the MUP named in `need` (the ids of mups/); an example is only offered when that MUP exists.
const SHELL_EXAMPLES = [
  { need: 'mup-slides', text: '幫我做三頁關於再生能源的簡報' },
  { need: 'mup-timer', text: '設定一個 25 分鐘的專注計時器' },
  { need: 'mup-chess', text: '開一盤西洋棋，我執白先走，你用黑棋回應我的每一步' },
  { need: 'mup-star-map', text: '現在台北的夜空看得到哪些星座？' },
  { need: 'mup-progress', text: '用進度追蹤列出規劃旅行的三個任務' },
  { need: 'mup-diagram', text: '畫一張法案如何成為法律的流程圖' },
  { need: 'mup-notes', text: '用便利貼整理週末登山要帶的東西' },
];
const SHELL_BUILD_EXAMPLE = '幫我做一個新的 MUP：五題的台灣地理小測驗';

function shellExamples() {
  const have = new Set(catalog.map((c) => c.id));
  const list = catalog.length === 0 ? SHELL_EXAMPLES.slice(0, 3) : SHELL_EXAMPLES.filter((e) => have.has(e.need));
  // One or two requests to try (the standard's empty state), and the one that builds a new MUP when the host can.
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
      <div class="empty-lines">${examples.map((e, i) => `<button type="button" class="empty-line" data-i="${i}">${panelTile(e.need, 16)}<span>「${escapeHtml(e.text)}」</span></button>`).join('')}</div>
    </div>`;
  el.querySelectorAll('.empty-line').forEach((btn) => {
    btn.addEventListener('click', () => chatSendText(examples[Number(btn.dataset.i)].text));
  });
}
