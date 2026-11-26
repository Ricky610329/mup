// ---- Dashboard shell: chat dock visibility and width, header AI chip, host info, empty canvas ----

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
  btn.classList.toggle('on', vis);
  btn.setAttribute('aria-pressed', String(vis));
  btn.title = vis ? 'Hide chat' : 'Show chat';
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

// ---- Header AI chip ----

const shellAi = { thinking: false, calls: new Map() }; // callId -> label

function shellAiLabel(m) {
  const name = (id) => (typeof panelDisplayName === 'function' ? panelDisplayName(id) : id);
  if (m.tool === 'get_panel_authoring_guide') return 'Reading the panel guide';
  if (m.tool === 'create_panel') return 'Building a new panel';
  if (m.tool === 'open_panel') return `Opening ${m.mupId ? name(m.mupId) : 'a panel'}`;
  if (m.tool === 'read_panel_source') return `Reading ${m.mupId ? name(m.mupId) : 'a panel'}`;
  if (m.mupId && m.fn) return `${name(m.mupId)} · ${m.fn}`;
  return m.tool;
}

function shellAiRender() {
  const chip = document.getElementById('aiChip');
  const text = document.getElementById('aiChipText');
  if (!chip || !text) return;
  const labels = [...shellAi.calls.values()];
  if (typeof chatBuild !== 'undefined' && chatBuild && chatBuild.working) labels.push('Building a new panel');
  const on = shellAi.thinking || labels.length > 0;
  chip.classList.toggle('show', on);
  if (on) text.textContent = labels.length > 0 ? 'AI · ' + labels[labels.length - 1] : (typeof chatStream !== 'undefined' && chatStream ? 'AI is replying' : 'AI is thinking');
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
  if (model && msg.model) { model.textContent = msg.model; model.title = `Provider: ${msg.provider || 'unknown'}`; model.hidden = false; }
  libSetReadOnlyPath(msg.mode === 'agent');
  updateEmptyState();
}

// ---- Empty canvas ----

const SHELL_EXAMPLES = [
  { need: 'mup-progress', text: 'Open the Progress panel and add three tasks for planning a trip' },
  { need: 'mup-slides', text: 'Make a 3-slide deck about renewable energy' },
  { need: 'mup-timer', text: 'Start a 25 minute focus timer' },
  { need: 'mup-diagram', text: 'Draw a flowchart of how a bill becomes law' },
  { need: 'mup-notes', text: 'Open Notes and write a packing list for a weekend hike' },
];
const SHELL_BUILD_EXAMPLE = 'Build me a new panel: a 5-question quiz about Taiwan geography';
const SHELL_ARROW = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>';
const SHELL_SPARK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 17v4M17 19h4"/></svg>';

function shellExamples() {
  const have = new Set(catalog.map((c) => c.id));
  const list = catalog.length === 0 ? SHELL_EXAMPLES.slice(0, 3) : SHELL_EXAMPLES.filter((e) => have.has(e.need));
  const out = list.slice(0, shellHost && shellHost.authoring ? 3 : 4).map((e) => ({ text: e.text, build: false }));
  if (shellHost && shellHost.authoring) out.push({ text: SHELL_BUILD_EXAMPLE, build: true });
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
      <div class="empty-mark"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="18" rx="2"/><rect x="14" y="3" width="7" height="8" rx="2"/><rect x="14" y="15" width="7" height="6" rx="2"/></svg></div>
      <div class="empty-title">Your canvas is empty</div>
      <div class="empty-text">Panels are small live tools that you and the AI operate together: you both click, type and see the same state.</div>
      ${examples.length > 0 ? '<div class="empty-label">Ask the AI for one, for example</div>' : ''}
      <div class="empty-chips">${examples.map((e, i) => `<button type="button" class="empty-chip${e.build ? ' build' : ''}" data-i="${i}">${e.build ? SHELL_SPARK : SHELL_ARROW}<span>${escapeHtml(e.text)}</span></button>`).join('')}</div>
    </div>`;
  el.querySelectorAll('.empty-chip').forEach((btn) => {
    btn.addEventListener('click', () => chatSendText(examples[Number(btn.dataset.i)].text));
  });
}
