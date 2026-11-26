// ---- Built-in Chat: the docked conversation column (system panel "mup-chat", not an iframe) ----
// Nothing at the top level of this file may touch window, localStorage, ws or marked: tests evaluate it with a bare context.
const CHAT_MAX_HISTORY = 20;
let chatMessages = [];
let chatHistory = [];
let chatRenderedCount = 0;
let chatWidget = null;        // the dock element (#chatDock) once rendered
let _chatDataLoaded = false;

let chatPin = null;           // the user's latest message row: it stays in view while the reply grows
let chatStick = true;         // the user is at the bottom of the conversation: new content keeps it there
let chatStream = null;        // the assistant message that is being streamed: { row, content, text, committed, raf }
let chatThinking = false;
let chatActGroup = null;      // the activity group that new tool rows join (null once something else was appended)
const chatCalls = new Map();  // callId -> row element
let chatBuild = null;         // the "building a panel" card of the current turn
let _chatTick = null;

const CHAT_ICON_CHECK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>';
const CHAT_ICON_X = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12"/></svg>';
const CHAT_ICON_DOT = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="3" opacity="0.35"/></svg>';
const CHAT_SPINNER = '<span class="spinner"></span>';

function chatEsc(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function chatFormatTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function chatFormatDate(ts) {
  return new Date(ts).toLocaleString([], {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit'
  });
}
function chatAutoLink(text) {
  return text.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}
function chatFormatMs(ms) {
  if (typeof ms !== 'number' || !isFinite(ms)) return '';
  if (ms < 100) return '<0.1s';
  if (ms < 10000) return (ms / 1000).toFixed(1) + 's';
  return Math.round(ms / 1000) + 's';
}
const chatRaf = (fn) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 16));
const chatCancelRaf = (id) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id));

// ---- Markdown ----

// Markdown renderers leave "**重要：**今天" as literal asterisks (CJK punctuation next to the closing marker is not
// "right-flanking"), so bold that survived as text is turned into <strong> afterwards.
function chatFixEmphasis(root) {
  const walker = document.createTreeWalker(root, 4 /* SHOW_TEXT */);
  const nodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeValue.indexOf('**') === -1) continue;
    if (n.parentElement && n.parentElement.closest('code, pre')) continue;
    nodes.push(n);
  }
  for (const n of nodes) {
    const text = n.nodeValue;
    const re = /\*\*([^*\n]+?)\*\*/g;
    let m, last = 0, hit = false;
    const frag = document.createDocumentFragment();
    while ((m = re.exec(text))) {
      hit = true;
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const strong = document.createElement('strong');
      strong.textContent = m[1];
      frag.appendChild(strong);
      last = m.index + m[0].length;
    }
    if (!hit) continue;
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    n.parentNode.replaceChild(frag, n);
  }
}

function chatEnhance(el) {
  el.querySelectorAll('a').forEach(a => { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); });
  el.querySelectorAll('table').forEach(t => {
    if (t.parentElement && t.parentElement.classList.contains('chat-table')) return;
    const wrap = document.createElement('div');
    wrap.className = 'chat-table';
    t.parentNode.insertBefore(wrap, t);
    wrap.appendChild(t);
  });
  chatFixEmphasis(el);
}

function chatMarkdownInto(el, text) {
  try {
    const html = marked.parse(text, { breaks: true, gfm: true });
    el.innerHTML = DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ["style"], FORBID_ATTR: ["style"] });
  } catch { el.textContent = text; return; }
  try { chatEnhance(el); } catch { /* the sanitized content stays as it is */ }
}

// ---- Persistence and summaries ----

function chatArchiveCurrent() {
  if (chatMessages.length === 0) return;
  const first = chatMessages[0];
  chatHistory.unshift({
    id: String(first.timestamp),
    date: new Date(first.timestamp).toISOString(),
    preview: first.text.slice(0, 50),
    messageCount: chatMessages.length,
    messages: [...chatMessages]
  });
  if (chatHistory.length > CHAT_MAX_HISTORY) chatHistory.length = CHAT_MAX_HISTORY;
}

const CHAT_STORAGE_KEY = 'mup-chat-data';
function chatSyncState() {
  try { localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify({ _v: 1, messages: chatMessages, history: chatHistory })); } catch {}
  const last = chatMessages[chatMessages.length - 1];
  const summary = chatMessages.length === 0
    ? 'Chat: empty'
    : `Chat: ${chatMessages.length} messages, last: ${last.role} — ${last.text.slice(0, 60)}`;
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "state", mupId: "mup-chat", summary }));
  }
}

function chatNotifyInteraction(action, summary, data) {
  if (typeof shellChatVisible === 'function' && !shellChatVisible()) addEventBadge("Chat", summary);
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "interaction", mupId: "mup-chat", action, summary, data }));
  }
}

// ---- Messages ----

function chatBuildRow(role) {
  const row = document.createElement('div');
  row.className = `chat-msg-row ${role}`;
  const bubble = document.createElement('div');
  bubble.className = `chat-msg ${role}`;
  const content = document.createElement('div');
  bubble.appendChild(content);
  row.appendChild(bubble);
  return { row, bubble, content };
}

function chatMetaEl(ts) {
  const meta = document.createElement('div');
  meta.className = 'chat-meta';
  meta.textContent = chatFormatTime(ts);
  return meta;
}

function chatCreateMsgEl(m) {
  const row = document.createElement('div');
  row.className = `chat-msg-row ${m.role}`;
  const bubble = document.createElement('div');
  bubble.className = `chat-msg ${m.role}`;
  if (m.image) {
    const img = document.createElement('img');
    img.src = m.image;
    img.alt = m.text || 'image';
    img.addEventListener('click', () => window.open(m.image, '_blank'));
    img.addEventListener('load', () => chatScroll(false));
    bubble.appendChild(img);
    if (m.text) {
      const caption = document.createElement('div');
      caption.style.marginTop = '4px';
      if (m.role === 'assistant') chatMarkdownInto(caption, m.text);
      else caption.innerHTML = chatAutoLink(chatEsc(m.text));
      bubble.appendChild(caption);
    }
  } else if (m.role === 'assistant') {
    const content = document.createElement('div');
    chatMarkdownInto(content, m.text);
    bubble.appendChild(content);
  } else {
    const content = document.createElement('div');
    content.innerHTML = chatAutoLink(chatEsc(m.text));
    content.querySelectorAll('a').forEach(a => { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); });
    bubble.appendChild(content);
  }
  row.appendChild(bubble);
  row.appendChild(chatMetaEl(m.timestamp));
  return row;
}

function chatMsgsEl() { return chatWidget ? chatWidget.querySelector('#chatMessages') : null; }

// Everything dynamic in the conversation is a .chat-item; the thinking row stays last.
function chatAppend(el, keepGroup) {
  const msgsEl = chatMsgsEl();
  if (!msgsEl) return;
  el.classList.add('chat-item');
  if (!keepGroup) chatActGroup = null;
  const live = msgsEl.querySelector('.chat-thinking-row');
  msgsEl.insertBefore(el, live);
  chatUpdateEmpty();
}

function chatUpdateEmpty() {
  if (!chatWidget) return;
  const emptyEl = chatWidget.querySelector('#chatEmpty');
  const msgsEl = chatMsgsEl();
  if (emptyEl && msgsEl) emptyEl.style.display = msgsEl.querySelector('.chat-item') ? 'none' : 'flex';
}

// While the AI answers, the conversation follows the newest text, but never past the point where the user's own
// message would leave the top of the view (a long reply must not push the question out of sight).
// Reading control (wheel, touch, keys) releases the pin; the "Latest" button jumps to the true bottom.
function chatScroll(force) {
  const msgsEl = chatMsgsEl();
  if (!msgsEl) return;
  const jump = chatWidget.querySelector('#chatJump');
  if (force) chatPin = null;
  if (force || chatStick) {
    const bottom = msgsEl.scrollHeight - msgsEl.clientHeight;
    let target = bottom;
    if (chatPin && chatPin.isConnected) {
      const top = chatPin.getBoundingClientRect().top - msgsEl.getBoundingClientRect().top + msgsEl.scrollTop - 12;
      target = Math.min(bottom, Math.max(0, top));
    }
    if (target >= msgsEl.scrollTop - 1 || force) msgsEl.scrollTop = target;
    chatStick = true;
    if (jump) jump.hidden = target >= bottom - 80;
  } else if (jump) {
    jump.hidden = false;
  }
}

function chatRenderIncremental() {
  if (!chatWidget) return;
  const msgsEl = chatMsgsEl();
  if (!msgsEl) return;
  for (let i = chatRenderedCount; i < chatMessages.length; i++) {
    chatAppend(chatCreateMsgEl(chatMessages[i]));
  }
  chatRenderedCount = chatMessages.length;
  chatUpdateEmpty();
  const last = chatMessages[chatMessages.length - 1];
  chatScroll(!!last && last.role === 'user');
}

function chatResetLive() {
  if (chatStream) { if (chatStream.raf) chatCancelRaf(chatStream.raf); chatStream = null; }
  chatCalls.clear();
  chatActGroup = null;
  chatBuildStop(true);
  chatBuild = null;
}

function chatRenderFull() {
  if (!chatWidget) return;
  const msgsEl = chatMsgsEl();
  if (!msgsEl) return;
  msgsEl.querySelectorAll('.chat-item').forEach(el => el.remove());
  chatResetLive();
  chatRenderedCount = 0;
  chatRenderIncremental();
  chatScroll(true);
  chatRefreshLive();
}

function chatRenderHistoryPanel() {
  if (!chatWidget) return;
  const listEl = chatWidget.querySelector('#chatHistoryList');
  if (!listEl) return;
  listEl.innerHTML = '';
  if (chatHistory.length === 0) {
    listEl.innerHTML = '<div class="chat-history-empty">No archived sessions</div>';
    return;
  }
  chatHistory.forEach((session, idx) => {
    const item = document.createElement('div');
    item.className = 'chat-history-item';
    item.innerHTML = `
      <div class="chat-history-item-info">
        <div class="chat-history-item-date">${chatFormatDate(new Date(session.date).getTime())}</div>
        <div class="chat-history-item-preview">${chatEsc(session.preview)}</div>
        <div class="chat-history-item-count">${session.messageCount} messages</div>
      </div>
      <button class="chat-history-delete" title="Delete" aria-label="Delete session">&times;</button>
    `;
    item.querySelector('.chat-history-item-info').addEventListener('click', () => {
      chatMessages = [...session.messages];
      chatRenderFull();
      chatSyncState();
      chatWidget.querySelector('#chatHistoryPanel').classList.remove('open');
    });
    item.querySelector('.chat-history-delete').addEventListener('click', (e) => {
      e.stopPropagation();
      chatHistory.splice(idx, 1);
      chatSyncState();
      chatRenderHistoryPanel();
    });
    listEl.appendChild(item);
  });
}

// ---- Streaming replies ----
// The host sends chat-delta (text so far arrives piece by piece), then chat-commit immediately before it delivers the
// final text with sendMessage, which then replaces the streamed text in the same bubble (one row, one history entry).
// chat-discard drops a stream whose text is never delivered.

function chatStreamStart(firstText) {
  const { row, content } = chatBuildRow('assistant');
  row.classList.add('streaming');
  chatAppend(row);
  chatStream = { row, content, text: firstText, committed: false, raf: 0 };
  chatRefreshLive();
}

function chatRenderStream() {
  const s = chatStream;
  if (!s) return;
  s.raf = 0;
  chatMarkdownInto(s.content, s.text);
  const caret = document.createElement('span');
  caret.className = 'chat-caret';
  // The caret goes at the end of the last text block (inside the last list item or paragraph, not after a block container).
  let host = s.content;
  while (host.lastElementChild && !/^(PRE|TABLE|HR|IMG)$/.test(host.lastElementChild.tagName)) host = host.lastElementChild;
  host.appendChild(caret);
  if (typeof shellAiRender === 'function') shellAiRender();
  chatScroll(false);
}

function chatHandleDelta(text) {
  if (!chatWidget || typeof text !== 'string' || !text) return;
  if (!chatStream) {
    if (!text.trim()) return;
    chatStreamStart(text.replace(/^\s+/, ''));
  } else {
    chatStream.text += text;
  }
  if (!chatStream.raf) chatStream.raf = chatRaf(chatRenderStream);
}

function chatHandleCommit() {
  if (chatStream) chatStream.committed = true;
}

function chatHandleDiscard() {
  const s = chatStream;
  if (!s) return;
  if (s.raf) chatCancelRaf(s.raf);
  chatStream = null;
  s.row.remove();
  chatUpdateEmpty();
  chatRefreshLive();
}

// Final text of a streamed message: render it in the row that already shows it.
function chatStreamFinish(text) {
  const s = chatStream;
  chatStream = null;
  if (s.raf) chatCancelRaf(s.raf);
  s.row.classList.remove('streaming');
  chatMarkdownInto(s.content, text);
  const ts = Date.now();
  s.row.appendChild(chatMetaEl(ts));
  chatMessages.push({ role: 'assistant', text, timestamp: ts });
  chatRenderedCount = chatMessages.length;
  chatScroll(false);
  chatRefreshLive();
}

// ---- Thinking dots (shown only while nothing else shows progress) ----

function chatRefreshLive() {
  const msgsEl = chatMsgsEl();
  if (!msgsEl) return;
  let running = chatBuild && chatBuild.working;
  for (const row of chatCalls.values()) if (row.classList.contains('running')) running = true;
  const want = chatThinking && !chatStream && !running;
  const existing = msgsEl.querySelector('.chat-thinking-row');
  if (want && !existing) {
    const row = document.createElement('div');
    row.className = 'chat-msg-row assistant chat-thinking-row';
    row.innerHTML = `<div class="chat-msg assistant chat-thinking"><span class="chat-thinking-dots"><span></span><span></span><span></span></span></div>`;
    msgsEl.appendChild(row);
    chatScroll(false);
  } else if (!want && existing) {
    existing.remove();
  }
}

let _thinkingTimer = null;
const THINKING_TIMEOUT_MS = 120_000; // auto-hide after 2 minutes

function setThinkingIndicator(active) {
  if (!chatWidget) initChatWidget();
  if (!chatWidget) return;
  if (_thinkingTimer) { clearTimeout(_thinkingTimer); _thinkingTimer = null; }
  chatThinking = !!active;
  if (!active) {
    chatHandleDiscard();
    chatBuildStop(false);
    for (const row of chatCalls.values()) if (row.classList.contains('running')) chatActFinishRow(row, { ok: false });
  } else {
    _thinkingTimer = setTimeout(() => setThinkingIndicator(false), THINKING_TIMEOUT_MS);
  }
  chatRefreshLive();
}

// ---- Tool activity ----

function chatPanelName(mupId) {
  if (!mupId) return '';
  return typeof panelDisplayName === 'function' ? panelDisplayName(mupId) : mupId;
}

function chatActLabelHtml(m) {
  const sep = '<span class="sep">·</span>';
  if (m.tool === 'open_panel') return `<b>Open panel</b>${sep}${chatEsc(chatPanelName(m.mupId) || 'panel')}`;
  if (m.tool === 'read_panel_source') return `<b>Read source</b>${sep}${chatEsc(chatPanelName(m.mupId) || 'panel')}`;
  if (m.mupId && m.fn) return `<b>${chatEsc(chatPanelName(m.mupId))}</b>${sep}<span class="fn">${chatEsc(m.fn)}</span>`;
  return `<b>${chatEsc(m.tool)}</b>`;
}

function chatActGroupEl() {
  if (chatActGroup && chatActGroup.isConnected) return chatActGroup;
  const g = document.createElement('div');
  g.className = 'chat-activity';
  g.innerHTML = '<button class="act-more" type="button"></button>';
  g.querySelector('.act-more').addEventListener('click', () => { g.classList.toggle('expanded'); chatCompactGroup(g); });
  chatAppend(g, true);
  chatActGroup = g;
  return g;
}

// Keep a long run of calls compact: only the newest few rows show, older finished ones fold into a count.
const CHAT_ACT_VISIBLE = 4;
function chatCompactGroup(g) {
  const rows = [...g.querySelectorAll('.act-row')];
  const expanded = g.classList.contains('expanded');
  const hideUpTo = rows.length - CHAT_ACT_VISIBLE;
  let hidden = 0;
  rows.forEach((r, i) => {
    const hide = !expanded && i < hideUpTo && !r.classList.contains('running');
    r.classList.toggle('collapsed', hide);
    if (hide) hidden++;
  });
  const more = g.querySelector('.act-more');
  const foldable = Math.max(0, hideUpTo);
  g.classList.toggle('has-more', foldable > 0);
  if (more) more.textContent = expanded ? 'Show fewer steps' : `${hidden} earlier step${hidden === 1 ? '' : 's'}`;
}

function chatActStart(m) {
  const g = chatActGroupEl();
  const row = document.createElement('div');
  row.className = 'act-row running';
  row.dataset.callId = m.callId;
  row.innerHTML = `<span class="act-icon">${CHAT_SPINNER}</span><span class="act-label">${chatActLabelHtml(m)}</span><span class="act-ms"></span>`;
  g.insertBefore(row, g.querySelector('.act-more'));
  chatCalls.set(m.callId, row);
  chatCompactGroup(g);
  chatScroll(false);
  chatRefreshLive();
}

function chatActFinishRow(row, m) {
  row.classList.remove('running');
  row.classList.add(m.ok ? 'ok' : 'err');
  row.querySelector('.act-icon').innerHTML = m.ok ? CHAT_ICON_CHECK : CHAT_ICON_X;
  const ms = row.querySelector('.act-ms');
  if (ms && typeof m.ms === 'number') ms.textContent = chatFormatMs(m.ms);
  const g = row.closest('.chat-activity');
  if (g) chatCompactGroup(g);
}

function chatActEnd(m) {
  const row = chatCalls.get(m.callId);
  if (!row) return;
  const label = row.querySelector('.act-label');
  if (label) label.innerHTML = chatActLabelHtml(m); // the panel's real name is known by now (it may have been opened by this call)
  chatActFinishRow(row, m);
  chatCalls.delete(m.callId);
  chatRefreshLive();
}

// ---- Panel authoring: reading the guide, writing, checking, fixing ----

const CHAT_GUIDE_TOOL = 'get_panel_authoring_guide';
const CHAT_CREATE_TOOL = 'create_panel';

function chatBuildEnsure() {
  if (chatBuild && chatBuild.working) return chatBuild;
  const el = document.createElement('div');
  el.className = 'chat-build working';
  el.innerHTML = `
    <div class="build-head"><span class="act-icon">${CHAT_SPINNER}</span><span class="build-head-text">Building a new panel</span><span class="act-ms"></span></div>
    <div class="build-bar"></div>
    <ul class="build-steps"></ul>`;
  chatAppend(el);
  chatBuild = { el, steps: [], working: true, attempt: 1, t0: Date.now(), name: '' };
  if (!_chatTick) _chatTick = setInterval(chatBuildTick, 500);
  chatBuildTick();
  chatRefreshLive();
  return chatBuild;
}

function chatBuildRenderSteps() {
  const b = chatBuild;
  if (!b) return;
  const ul = b.el.querySelector('.build-steps');
  ul.innerHTML = '';
  for (const s of b.steps) {
    const li = document.createElement('li');
    li.className = `build-step ${s.state}`;
    const icon = s.state === 'running' ? CHAT_SPINNER : s.state === 'ok' ? CHAT_ICON_CHECK : s.state === 'err' ? CHAT_ICON_X : CHAT_ICON_DOT;
    li.innerHTML = `<span class="act-icon">${icon}</span><span class="build-step-text">${chatEsc(s.label)}${s.sub ? `<span class="build-step-sub">${chatEsc(s.sub)}</span>` : ''}</span><span class="act-ms"></span>`;
    li.dataset.key = s.key;
    ul.appendChild(li);
  }
  chatBuildTick();
  chatScroll(false);
}

function chatBuildTick() {
  const b = chatBuild;
  if (!b) return;
  const now = Date.now();
  const head = b.el.querySelector('.build-head .act-ms');
  if (head) head.textContent = chatFormatMs(Math.floor((b.end || now) - b.t0));
  b.el.querySelectorAll('.build-step').forEach((li, i) => {
    const s = b.steps[i];
    const ms = li.querySelector('.act-ms');
    if (!s || !ms) return;
    ms.textContent = s.state === 'running' ? chatFormatMs(now - s.t0) : (typeof s.ms === 'number' ? chatFormatMs(s.ms) : '');
  });
}

function chatBuildLast(state) {
  const b = chatBuild;
  if (!b) return null;
  for (let i = b.steps.length - 1; i >= 0; i--) if (!state || b.steps[i].state === state) return b.steps[i];
  return null;
}

function chatBuildSettle(step, state) {
  if (!step || step.state !== 'running') return;
  step.state = state;
  step.ms = Date.now() - step.t0;
}

function chatBuildPush(key, label, sub) {
  const b = chatBuild;
  b.steps.push({ key, label, sub: sub || '', state: 'running', t0: Date.now() });
  chatBuildRenderSteps();
}

function chatBuildHead(text, icon) {
  const b = chatBuild;
  b.el.querySelector('.build-head-text').textContent = text;
  if (icon != null) b.el.querySelector('.build-head .act-icon').innerHTML = icon;
}

function chatBuildStop(silent) {
  const b = chatBuild;
  if (!b || !b.working) return;
  b.working = false;
  b.end = Date.now();
  for (const s of b.steps) chatBuildSettle(s, 'err');
  b.el.classList.remove('working');
  if (!silent) { chatBuildHead('Stopped', CHAT_ICON_X); chatBuildRenderSteps(); }
  if (_chatTick) { clearInterval(_chatTick); _chatTick = null; }
  chatRefreshLive();
}

// agent-compose: the model is writing the arguments of create_panel (the long wait); chars is how much it has written.
function chatHandleCompose(m) {
  if (!chatWidget || m.tool !== CHAT_CREATE_TOOL) return;
  const b = chatBuildEnsure();
  let w = chatBuildLast('running');
  if (!w || (w.key !== 'write' && w.key !== 'fix')) {
    w = null;
    chatBuildPush(b.attempt > 1 ? 'fix' : 'write', b.attempt > 1 ? 'Writing the fix' : 'Writing the panel');
    w = chatBuildLast('running');
  }
  if (w.key === 'write' && w.label !== 'Writing the panel') {
    w.label = 'Writing the panel';
    const t = b.el.querySelector('.build-step.running .build-step-text');
    if (t && t.firstChild) t.firstChild.textContent = w.label;
  }
  const kb = typeof m.chars === 'number' && m.chars > 0 ? (m.chars >= 1000 ? (m.chars / 1000).toFixed(1) + 'k' : String(m.chars)) + ' characters' : '';
  if (kb && w.sub !== kb) {
    w.sub = kb;
    const li = b.el.querySelector('.build-step.running .build-step-text');
    if (li) {
      let sub = li.querySelector('.build-step-sub');
      if (!sub) { sub = document.createElement('span'); sub.className = 'build-step-sub'; li.appendChild(sub); }
      sub.textContent = kb;
    }
  }
}

function chatBuildEvent(m) {
  const isGuide = m.tool === CHAT_GUIDE_TOOL;
  if (m.phase === 'start') {
    if (isGuide) {
      const b = chatBuildEnsure();
      if (b.steps.length === 0) chatBuildPush('guide', 'Reading the authoring guide');
      return;
    }
    const b = chatBuildEnsure();
    chatBuildSettle(chatBuildLast('running'), 'ok');
    chatBuildPush('check', b.attempt > 1 ? 'Checking the fix' : 'Checking and loading the panel');
    return;
  }
  const b = chatBuild;
  if (!b || !b.working) return;
  if (isGuide) {
    chatBuildSettle(chatBuildLast('running'), 'ok');
    chatBuildPush('write', 'Planning the panel');
    return;
  }
  const check = chatBuildLast('running');
  if (m.ok) {
    chatBuildSettle(check, 'ok');
    const name = chatPanelName(m.mupId) || 'panel';
    b.name = name;
    b.steps.push({ key: 'done', label: `${name} is ready`, sub: '', state: 'ok', t0: Date.now(), ms: undefined });
    b.working = false;
    b.end = Date.now();
    b.el.classList.remove('working');
    chatBuildHead(`Built ${name}`, CHAT_ICON_CHECK);
    chatBuildRenderSteps();
    if (_chatTick) { clearInterval(_chatTick); _chatTick = null; }
    chatRefreshLive();
  } else {
    chatBuildSettle(check, 'err');
    if (check) check.label = 'The check found problems';
    b.attempt++;
    chatBuildPush('fix', 'Fixing the problems');
  }
}

function chatHandleActivity(m) {
  if (!chatWidget) return;
  if (m.tool === CHAT_GUIDE_TOOL || m.tool === CHAT_CREATE_TOOL) chatBuildEvent(m);
  else if (m.phase === 'start') chatActStart(m);
  else if (m.phase === 'end') chatActEnd(m);
}

// ---- Composer ----

let chatStagedImage = null;

function chatStageImage(file) {
  const reader = new FileReader();
  reader.onload = () => {
    chatStagedImage = { dataUrl: reader.result, fileName: file.name };
    chatRenderImagePreview();
  };
  reader.readAsDataURL(file);
}

function chatRenderImagePreview() {
  if (!chatWidget) return;
  const preview = chatWidget.querySelector('#chatImgPreview');
  if (!chatStagedImage) {
    preview.style.display = 'none';
    preview.innerHTML = '';
  } else {
    preview.style.display = 'flex';
    preview.innerHTML = `
      <img src="${chatStagedImage.dataUrl}" alt="preview">
      <span class="chat-img-preview-name">${chatEsc(chatStagedImage.fileName)}</span>
      <button class="chat-img-preview-remove" title="Remove" aria-label="Remove image">&times;</button>
    `;
    preview.querySelector('.chat-img-preview-remove').addEventListener('click', () => {
      chatStagedImage = null;
      chatRenderImagePreview();
    });
  }
  chatUpdateSendState();
}

function chatUpdateSendState() {
  if (!chatWidget) return;
  const input = chatWidget.querySelector('#chatInput');
  const btn = chatWidget.querySelector('#chatSendBtn');
  if (input && btn) btn.disabled = !input.value.trim() && !chatStagedImage;
}

function chatSendUserMessage() {
  if (!chatWidget) return;
  const input = chatWidget.querySelector('#chatInput');
  const text = input.value.trim();
  if (!text && !chatStagedImage) return;
  input.value = '';
  chatAutoResize(input);
  chatStick = true;

  if (chatStagedImage) {
    const msg = { role: 'user', text: text || chatStagedImage.fileName, image: chatStagedImage.dataUrl, timestamp: Date.now() };
    chatMessages.push(msg);
    chatRenderIncremental();
    chatSyncState();
    chatNotifyInteraction('image', text || `[image] ${chatStagedImage.fileName}`, { image: chatStagedImage.dataUrl, fileName: chatStagedImage.fileName, text });
    chatStagedImage = null;
    chatRenderImagePreview();
  } else {
    chatMessages.push({ role: 'user', text, timestamp: Date.now() });
    chatRenderIncremental();
    chatSyncState();
    chatNotifyInteraction('message', text, { text });
  }
  const userRows = chatMsgsEl().querySelectorAll('.chat-msg-row.user');
  chatPin = userRows.length ? userRows[userRows.length - 1] : null;
  chatUpdateSendState();
}

// Programmatic entry point (example prompts, scripts): put the text in the input and send it like the user would.
function chatSendText(text) {
  if (!chatWidget) renderChatCard();
  if (!chatWidget) return false;
  const input = chatWidget.querySelector('#chatInput');
  input.value = String(text);
  chatAutoResize(input);
  if (typeof shellRevealChat === 'function') shellRevealChat();
  chatSendUserMessage();
  return true;
}

function chatAutoResize(el) {
  el.style.height = 'auto';
  const maxH = 160;
  el.style.height = Math.min(el.scrollHeight, maxH) + 'px';
  el.style.overflowY = el.scrollHeight > maxH ? 'auto' : 'hidden';
}

function chatClearConversation() {
  if (chatMessages.length === 0) return false;
  chatArchiveCurrent();
  chatMessages = [];
  chatRenderFull();
  chatSyncState();
  return true;
}

// Chat function implementation — manifest defined in src/index.ts (registerSystemMup) and src/agent/main.ts.
function handleChatFunctionCall(fn, args) {
  switch (fn) {
    case 'sendMessage': {
      if (chatStream && chatStream.committed) {
        chatStreamFinish(args.text);
      } else {
        chatMessages.push({ role: 'assistant', text: args.text, timestamp: Date.now() });
        chatRenderIncremental();
      }
      chatSyncState();
      return { content: [{ type: 'text', text: `Message sent: ${args.text.slice(0, 100)}` }], isError: false };
    }
    case 'getHistory': {
      const content = [];
      if (chatMessages.length === 0) {
        content.push({ type: 'text', text: 'No messages yet.' });
      } else {
        content.push({ type: 'text', text: chatMessages.map(m => `[${m.role}] ${m.text}`).join('\n') });
        for (const m of chatMessages) {
          if (m.image) {
            const match = m.image.match(/^data:(image\/[^;]+);base64,(.+)$/);
            if (match) {
              content.push({ type: 'text', text: `[image from ${m.role}: ${m.text}]` });
              content.push({ type: 'image', data: match[2], mimeType: match[1] });
            }
          }
        }
      }
      return { content, isError: false };
    }
    case 'clearHistory': {
      const count = chatMessages.length;
      chatArchiveCurrent();
      chatMessages = [];
      chatRenderFull();
      chatSyncState();
      return { content: [{ type: 'text', text: count > 0 ? `Archived and cleared ${count} messages.` : 'Chat already empty.' }], isError: false };
    }
    case 'resume': {
      if (chatHistory.length === 0) return { content: [{ type: 'text', text: 'No archived sessions to resume.' }], isError: false };
      const session = chatHistory[0];
      chatMessages = [...session.messages];
      chatRenderFull();
      chatSyncState();
      return { content: [{ type: 'text', text: `Resumed session from ${chatFormatDate(new Date(session.date).getTime())} with ${session.messageCount} messages.` }], isError: false };
    }
    case 'listHistory': {
      if (chatHistory.length === 0) return { content: [{ type: 'text', text: 'No archived sessions.' }], isError: false };
      const list = chatHistory.map(s =>
        `[${s.id}] ${chatFormatDate(new Date(s.date).getTime())} — ${s.messageCount} msgs — ${s.preview}`
      ).join('\n');
      return { content: [{ type: 'text', text: list }, { type: 'data', data: { sessions: chatHistory.map(({ messages: _, ...rest }) => rest) } }], isError: false };
    }
    case 'loadSession': {
      const session = chatHistory.find(s => s.id === args.id);
      if (!session) return { content: [{ type: 'text', text: `Session ${args.id} not found.` }], isError: true };
      chatMessages = [...session.messages];
      chatRenderFull();
      chatSyncState();
      return { content: [{ type: 'text', text: `Loaded session from ${chatFormatDate(new Date(session.date).getTime())} with ${session.messageCount} messages.` }], isError: false };
    }
    default:
      return { content: [{ type: 'text', text: `Unknown function: ${fn}` }], isError: true };
  }
}

const CHAT_DOCK_HTML = `
  <div class="chat-head">
    <div class="chat-title"><span>Chat</span><span class="chat-model" id="chatModel" hidden></span></div>
    <div class="chat-head-actions">
      <button class="icon-btn" id="chatClearBtn" title="New chat" aria-label="New chat"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg></button>
      <button class="icon-btn" id="chatHistoryBtn" title="Chat history" aria-label="Chat history"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg></button>
      <button class="icon-btn" id="chatCollapseBtn" title="Hide chat" aria-label="Hide chat"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 17l-5-5 5-5M18 17l-5-5 5-5"/></svg></button>
    </div>
  </div>
  <div class="chat-history-panel" id="chatHistoryPanel">
    <div class="chat-head">
      <div class="chat-title"><span>History</span></div>
      <button class="icon-btn" id="chatHistoryCloseBtn" title="Close" aria-label="Close history"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg></button>
    </div>
    <div class="chat-history-list" id="chatHistoryList"></div>
  </div>
  <div class="chat-messages" id="chatMessages" aria-live="polite">
    <div class="chat-empty" id="chatEmpty">
      <div>
        <div class="chat-empty-mark"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg></div>
        <b>Send a message to start chatting</b>
        Ask the AI to open a panel, fill it in, or work on it together with you.
      </div>
    </div>
  </div>
  <button class="chat-jump" id="chatJump" type="button" hidden><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12l7 7 7-7"/></svg>Latest</button>
  <div class="chat-img-preview" id="chatImgPreview" style="display:none;"></div>
  <div class="chat-composer">
    <div class="chat-input-wrap">
      <textarea id="chatInput" placeholder="Type a message..." rows="1" autocomplete="off" aria-label="Message"></textarea>
      <div class="chat-input-row">
        <button class="icon-btn" id="chatImgBtn" title="Send image" aria-label="Send image"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg></button>
        <input type="file" id="chatImgInput" accept="image/*" style="display:none">
        <span class="chat-input-hint">Enter to send, Shift+Enter for a new line</span>
        <button id="chatSendBtn" title="Send" aria-label="Send" disabled><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>
      </div>
    </div>
  </div>`;

function renderChatCard() {
  if (chatWidget) return;
  const dock = document.getElementById('chatDock');
  if (!dock) return;
  dock.innerHTML = CHAT_DOCK_HTML;
  chatWidget = dock;

  const input = chatWidget.querySelector('#chatInput');
  const sendBtn = chatWidget.querySelector('#chatSendBtn');
  const histBtn = chatWidget.querySelector('#chatHistoryBtn');
  const histCloseBtn = chatWidget.querySelector('#chatHistoryCloseBtn');
  const histPanel = chatWidget.querySelector('#chatHistoryPanel');
  const imgBtn = chatWidget.querySelector('#chatImgBtn');
  const imgInput = chatWidget.querySelector('#chatImgInput');
  const msgsEl = chatWidget.querySelector('#chatMessages');
  const jump = chatWidget.querySelector('#chatJump');

  input.addEventListener('input', () => { chatAutoResize(input); chatUpdateSendState(); });

  imgBtn.addEventListener('click', () => imgInput.click());
  imgInput.addEventListener('change', () => {
    for (const file of imgInput.files) chatStageImage(file);
    imgInput.value = '';
  });

  let composing = false;
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; });

  sendBtn.addEventListener('click', chatSendUserMessage);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !composing && !e.isComposing) {
      e.preventDefault();
      chatSendUserMessage();
    }
  });

  input.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        chatStageImage(item.getAsFile());
        return;
      }
    }
  });

  // Auto-scroll that does not fight the reader: stick to the bottom only while the user is there.
  msgsEl.addEventListener('scroll', () => {
    const atBottom = msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 80;
    if (!chatPin) chatStick = atBottom;
    if (atBottom) jump.hidden = true;
  });
  for (const ev of ['wheel', 'touchstart', 'keydown']) msgsEl.addEventListener(ev, () => { chatPin = null; }, { passive: true });
  jump.addEventListener('click', () => chatScroll(true));

  chatWidget.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  chatWidget.addEventListener('drop', (e) => {
    e.preventDefault();
    for (const file of e.dataTransfer.files) {
      if (file.type.startsWith('image/')) chatStageImage(file);
    }
  });

  chatWidget.querySelector('#chatClearBtn').addEventListener('click', () => { chatClearConversation(); });
  chatWidget.querySelector('#chatCollapseBtn').addEventListener('click', () => { if (typeof shellSetChatVisible === 'function') shellSetChatVisible(false); });

  histBtn.addEventListener('click', () => {
    const isOpen = histPanel.classList.toggle('open');
    if (isOpen) chatRenderHistoryPanel();
  });
  histCloseBtn.addEventListener('click', () => histPanel.classList.remove('open'));
}

function initChatWidget() {
  if (!_chatDataLoaded) {
    _chatDataLoaded = true;
    try {
      const stored = localStorage.getItem(CHAT_STORAGE_KEY);
      if (stored) {
        const data = JSON.parse(stored);
        if (data._v === 1) {
          if (data.history) chatHistory = data.history;
          if (data.messages?.length > 0) {
            chatMessages = data.messages;
            chatArchiveCurrent();
            chatMessages = [];
          }
        }
      }
    } catch {}
  }
  if (!chatWidget) renderChatCard();
  chatRenderFull();
  chatSyncState();
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "mup-loaded", mupId: "mup-chat" }));
}

// ---- Permission Relay (MCP entry) ----

function showPermissionRequest(requestId, toolName, description, inputPreview) {
  // Ensure chat widget exists
  if (!chatWidget) initChatWidget();
  if (!chatWidget) return;

  const msgsEl = chatMsgsEl();
  if (!msgsEl) return;

  const row = document.createElement('div');
  row.className = 'chat-msg-row assistant';
  row.setAttribute('data-permission-id', requestId);
  row.innerHTML = `
    <div class="chat-msg assistant chat-permission">
      <div class="chat-permission-header">Permission Request</div>
      <div class="chat-permission-tool">${chatEsc(toolName)}</div>
      <div class="chat-permission-desc">${chatEsc(description)}</div>
      ${inputPreview ? `<pre class="chat-permission-preview">${chatEsc(inputPreview)}</pre>` : ''}
      <div class="chat-permission-actions">
        <button class="chat-permission-btn allow" data-request-id="${chatEsc(requestId)}">Allow</button>
        <button class="chat-permission-btn deny" data-request-id="${chatEsc(requestId)}">Deny</button>
      </div>
    </div>`;

  row.querySelector('.chat-permission-btn.allow').addEventListener('click', (e) => {
    e.stopPropagation();
    sendPermissionVerdict(requestId, 'allow');
    resolvePermissionUI(row, 'Allowed');
  });
  row.querySelector('.chat-permission-btn.deny').addEventListener('click', (e) => {
    e.stopPropagation();
    sendPermissionVerdict(requestId, 'deny');
    resolvePermissionUI(row, 'Denied');
  });

  chatAppend(row);
  chatScroll(true);
  if (typeof shellRevealChat === 'function') shellRevealChat();
  addEventBadge("Permission", `${toolName}: ${description.slice(0, 60)}`);
}

function sendPermissionVerdict(requestId, behavior) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "permission-verdict", requestId, behavior }));
  }
}

function resolvePermissionUI(row, label) {
  const actions = row.querySelector('.chat-permission-actions');
  if (actions) {
    const isAllow = label === 'Allowed';
    actions.innerHTML = `<span class="chat-permission-resolved ${isAllow ? 'allow' : 'deny'}">${label}</span>`;
  }
}
