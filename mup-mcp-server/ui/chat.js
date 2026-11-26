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

// The AI's running step is marked with a small yellow square (see style.css .mark-sq); finished steps carry no mark.
const CHAT_MARK = '<i class="mark-sq blink"></i>';

// Icons and panel tiles come from icons.js (loaded before this file in the dashboard); without it the markup is simply bare.
function chatIcon(name, cls) { return typeof uiIcon === 'function' ? uiIcon(name, cls) : ''; }
function chatTile(mupId) { return typeof panelTile === 'function' ? panelTile(mupId || '', 18) : ''; }

function chatEsc(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function chatFormatTime(ts) {
  return new Date(ts).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
}
function chatFormatDate(ts) {
  return new Date(ts).toLocaleString('zh-TW', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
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
  if (typeof shellChatVisible === 'function' && !shellChatVisible()) addEventBadge("對話", summary);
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
    img.alt = m.text || '圖片';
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
// Reading control (wheel, touch, keys) releases the pin; the "回到最新" button jumps to the true bottom.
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
    listEl.innerHTML = '<div class="chat-history-empty">還沒有封存的對話。</div>';
    return;
  }
  chatHistory.forEach((session, idx) => {
    const item = document.createElement('div');
    item.className = 'chat-history-item';
    item.innerHTML = `
      <div class="chat-history-item-info">
        <div class="chat-history-item-date">${chatFormatDate(new Date(session.date).getTime())}</div>
        <div class="chat-history-item-preview">${chatEsc(session.preview)}</div>
        <div class="chat-history-item-count">${session.messageCount} 則訊息</div>
      </div>
      <button class="icon-btn chat-history-delete" title="刪除這段對話" aria-label="刪除這段對話">${chatIcon('trash-2')}</button>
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
    row.innerHTML = `<div class="chat-msg assistant chat-thinking">${CHAT_MARK}<span>思考中</span></div>`;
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
    for (const row of chatCalls.values()) if (row.classList.contains('running')) chatActFinishRow(row, { ok: false, stopped: true });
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

// A call is a compact row: the panel's tile, its name, the result. What was done (the real function name) shows on hover.
// Consecutive calls to the same panel sit in one cluster, which shows as a single row with a count and opens to the calls.
function chatActParts(m) {
  if (m.tool === 'open_panel') return { name: chatPanelName(m.mupId) || '面板', fn: '開啟' };
  if (m.tool === 'read_panel_source') return { name: chatPanelName(m.mupId) || '面板', fn: '讀取原始碼' };
  if (m.mupId && m.fn) return { name: chatPanelName(m.mupId), fn: m.fn };
  return { name: m.tool, fn: '' };
}

// The tile, name and function name of a row (also used again when a call ends: the panel's real name is known by then).
function chatActFill(row, m) {
  const { name, fn } = chatActParts(m);
  const running = row.classList.contains('running');
  row.querySelector('.act-tile').innerHTML = chatTile(m.mupId) + (running ? CHAT_MARK : '');
  const nameEl = row.querySelector('.act-name');
  nameEl.textContent = name;
  nameEl.title = name;
  const fnEl = row.querySelector('.act-fn');
  fnEl.textContent = fn;
  fnEl.title = fn;
}

function chatActResult(state, stopped) {
  if (state === 'running') return { html: chatIcon('loader-circle', 'spin'), title: '進行中' };
  if (state === 'err') return { html: chatIcon('circle-alert'), title: stopped ? '中斷' : '失敗' };
  return { html: chatIcon('check'), title: '完成' };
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

function chatActRows(cluster) { return [...cluster.children].filter((c) => c.classList.contains('act-row')); }

// The one row of a cluster of several calls: the panel's tile and name, how many calls, and the worst state among them.
function chatClusterRefresh(cluster) {
  const rows = chatActRows(cluster);
  const multi = rows.length > 1;
  cluster.classList.toggle('multi', multi);
  const head = cluster.querySelector('.act-head');
  if (!head || !multi) return;
  const running = rows.some((r) => r.classList.contains('running'));
  const failed = rows.some((r) => r.classList.contains('err'));
  const state = running ? 'running' : failed ? 'err' : 'ok';
  const res = chatActResult(state, false);
  const first = rows[0];
  const fns = [...new Set(rows.map((r) => r.querySelector('.act-fn').textContent).filter(Boolean))];
  const tile = first.querySelector('.ptile');
  head.className = `act-head ${state}`;
  head.title = fns.join('、');
  head.setAttribute('aria-expanded', String(cluster.classList.contains('open')));
  head.innerHTML = `<span class="act-tile">${tile ? tile.outerHTML : ''}${running ? CHAT_MARK : ''}</span>` +
    `<span class="act-name">${chatEsc(first.querySelector('.act-name').textContent)}</span><span class="count-badge">${rows.length}</span>` +
    `<span class="act-fill"></span><span class="act-chev">${chatIcon('chevron-down')}</span><span class="act-res" title="${res.title}">${res.html}</span>`;
}

// Keep a long run of calls compact: only the newest few clusters show, older finished ones fold into a count.
const CHAT_ACT_VISIBLE = 4;
function chatCompactGroup(g) {
  const clusters = [...g.querySelectorAll('.act-cluster')];
  const expanded = g.classList.contains('expanded');
  const hideUpTo = clusters.length - CHAT_ACT_VISIBLE;
  let hidden = 0;
  clusters.forEach((c, i) => {
    const hide = !expanded && i < hideUpTo && !chatActRows(c).some((r) => r.classList.contains('running'));
    c.classList.toggle('collapsed', hide);
    if (hide) hidden++;
  });
  const more = g.querySelector('.act-more');
  const foldable = Math.max(0, hideUpTo);
  g.classList.toggle('has-more', foldable > 0);
  if (more) {
    const label = expanded ? '收合較早的步驟' : `另有 ${hidden} 個較早的步驟`;
    more.innerHTML = chatIcon(expanded ? 'chevron-up' : 'chevron-down') + (expanded ? '' : `<span class="count-badge">${hidden}</span>`);
    more.title = label;
    more.setAttribute('aria-label', label);
  }
}

function chatActStart(m) {
  const g = chatActGroupEl();
  const key = m.mupId || m.tool || '';
  const clusters = g.querySelectorAll('.act-cluster');
  let cluster = clusters.length ? clusters[clusters.length - 1] : null;
  if (!cluster || cluster.dataset.key !== key) {
    cluster = document.createElement('div');
    cluster.className = 'act-cluster';
    cluster.dataset.key = key;
    cluster.innerHTML = '<button class="act-head" type="button"></button>';
    const owner = cluster;
    owner.querySelector('.act-head').addEventListener('click', () => { owner.classList.toggle('open'); chatClusterRefresh(owner); });
    g.insertBefore(cluster, g.querySelector('.act-more'));
  }
  const row = document.createElement('div');
  row.className = 'act-row running';
  row.dataset.callId = m.callId;
  row.innerHTML = `<span class="act-tile"></span><span class="act-name"></span><span class="act-fn"></span><span class="act-ms"></span><span class="act-res" title="進行中">${chatActResult('running').html}</span>`;
  chatActFill(row, m);
  cluster.appendChild(row);
  chatClusterRefresh(cluster);
  chatCalls.set(m.callId, row);
  chatCompactGroup(g);
  chatScroll(false);
  chatRefreshLive();
}

function chatActFinishRow(row, m) {
  row.classList.remove('running');
  row.classList.add(m.ok ? 'ok' : 'err');
  const mark = row.querySelector('.act-tile .mark-sq');
  if (mark) mark.remove();
  const res = chatActResult(m.ok ? 'ok' : 'err', m.stopped);
  const resEl = row.querySelector('.act-res');
  if (resEl) { resEl.innerHTML = res.html; resEl.title = res.title; }
  const ms = row.querySelector('.act-ms');
  if (ms) ms.textContent = typeof m.ms === 'number' ? chatFormatMs(m.ms) : '';
  const cluster = row.parentElement;
  if (cluster) chatClusterRefresh(cluster);
  const g = row.closest('.chat-activity');
  if (g) chatCompactGroup(g);
}

function chatActEnd(m) {
  const row = chatCalls.get(m.callId);
  if (!row) return;
  chatActFill(row, m); // the panel's real name is known by now (it may have been opened by this call)
  chatActFinishRow(row, m);
  chatCalls.delete(m.callId);
  chatRefreshLive();
}

// ---- A turn that something on a panel started (not a chat message): say what the person did ----

function chatHandleTrigger(m) {
  if (!chatWidget || !m || !m.mupId) return;
  const events = Array.isArray(m.events) ? m.events : [];
  const name = chatPanelName(m.mupId) || m.mupName || m.mupId;
  // The summaries are written in English for the model, and not every report is something the person did (a timer
  // finishing, for one), so the line only says that the panel reported; the full text stays in the tooltip.
  const what = events.length > 1 ? `面板回報<span class="count-badge">${events.length}</span>` : '面板回報';
  const el = document.createElement('div');
  el.className = 'chat-trigger';
  el.title = events.map((e) => `${e.action}: ${e.summary}`).join('\n');
  el.innerHTML = `${chatTile(m.mupId)}<span class="trg-name">${chatEsc(name)}</span><span class="trg-what">${what}</span>`;
  chatAppend(el);
  chatScroll(false);
}

// ---- Panel authoring: reading the guide, writing, checking, fixing ----

const CHAT_GUIDE_TOOL = 'get_panel_authoring_guide';
const CHAT_CREATE_TOOL = 'create_panel';

function chatBuildEnsure() {
  if (chatBuild && chatBuild.working) return chatBuild;
  const el = document.createElement('div');
  el.className = 'chat-build working';
  el.innerHTML = `
    <div class="build-head">${chatTile('')}<span class="build-head-text">正在建立新面板</span><span class="act-ms"></span></div>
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
    const icon = s.state === 'running' ? CHAT_MARK : chatIcon(s.state === 'err' ? 'circle-alert' : 'check');
    li.innerHTML = `<span class="act-icon">${icon}</span><span class="build-step-text">${chatEsc(s.label)}${s.sub && s.state === 'running' ? `<span class="build-step-sub">${chatEsc(s.sub)}</span>` : ''}</span><span class="act-ms"></span>`;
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

function chatBuildHead(text, mark) {
  const b = chatBuild;
  b.el.querySelector('.build-head-text').textContent = text;
}

function chatBuildStop(silent) {
  const b = chatBuild;
  if (!b || !b.working) return;
  b.working = false;
  b.end = Date.now();
  for (const s of b.steps) chatBuildSettle(s, 'err');
  b.el.classList.remove('working');
  if (!silent) { chatBuildHead('已中止', false); chatBuildRenderSteps(); }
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
    chatBuildPush(b.attempt > 1 ? 'fix' : 'write', b.attempt > 1 ? '撰寫修正' : '撰寫面板');
    w = chatBuildLast('running');
  }
  if (w.key === 'write' && w.label !== '撰寫面板') {
    w.label = '撰寫面板';
    const t = b.el.querySelector('.build-step.running .build-step-text');
    if (t && t.firstChild) t.firstChild.textContent = w.label;
  }
  const kb = typeof m.chars === 'number' && m.chars > 0 ? (m.chars >= 1000 ? (m.chars / 1000).toFixed(1) + 'k' : String(m.chars)) + ' 字元' : '';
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
      if (b.steps.length === 0) chatBuildPush('guide', '讀取面板撰寫指南');
      return;
    }
    const b = chatBuildEnsure();
    chatBuildSettle(chatBuildLast('running'), 'ok');
    chatBuildPush('check', b.attempt > 1 ? '檢查修正' : '檢查並載入面板');
    return;
  }
  const b = chatBuild;
  if (!b || !b.working) return;
  if (isGuide) {
    chatBuildSettle(chatBuildLast('running'), 'ok');
    chatBuildPush('write', '規劃面板');
    return;
  }
  const check = chatBuildLast('running');
  if (m.ok) {
    chatBuildSettle(check, 'ok');
    const name = chatPanelName(m.mupId) || '面板';
    b.name = name;
    b.steps.push({ key: 'done', label: `${name}已就緒`, sub: '', state: 'ok', t0: Date.now(), ms: undefined });
    b.working = false;
    b.end = Date.now();
    b.el.classList.remove('working');
    chatBuildHead(`已建立「${name}」`, false);
    chatBuildRenderSteps();
    if (_chatTick) { clearInterval(_chatTick); _chatTick = null; }
    chatRefreshLive();
  } else {
    chatBuildSettle(check, 'err');
    if (check) check.label = '檢查發現問題';
    b.attempt++;
    chatBuildPush('fix', '修正問題');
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
      <img src="${chatStagedImage.dataUrl}" alt="預覽">
      <span class="chat-img-preview-name">${chatEsc(chatStagedImage.fileName)}</span>
      <button class="icon-btn chat-img-preview-remove" title="移除圖片" aria-label="移除圖片">${chatIcon('x')}</button>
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

function chatDockHtml() {
  return `
  <div class="chat-head">
    <div class="chat-title" title="對話">${chatIcon('message-square')}<span class="chat-model" id="chatModel" hidden></span></div>
    <div class="chat-head-actions">
      <button class="icon-btn" id="chatClearBtn" title="開始新的對話" aria-label="開始新的對話" type="button">${chatIcon('square-pen')}</button>
      <button class="icon-btn" id="chatHistoryBtn" title="對話紀錄" aria-label="對話紀錄" type="button">${chatIcon('history')}</button>
      <button class="icon-btn" id="chatCollapseBtn" title="隱藏對話" aria-label="隱藏對話" type="button">${chatIcon('panel-left-close')}</button>
    </div>
  </div>
  <div class="chat-history-panel" id="chatHistoryPanel">
    <div class="chat-head">
      <div class="chat-title">${chatIcon('history')}<span>對話紀錄</span></div>
      <button class="icon-btn" id="chatHistoryCloseBtn" title="關閉" aria-label="關閉對話紀錄" type="button">${chatIcon('x')}</button>
    </div>
    <div class="chat-history-list" id="chatHistoryList"></div>
  </div>
  <div class="chat-messages" id="chatMessages" aria-live="polite">
    <div class="chat-empty" id="chatEmpty">
      <div class="empty-tile">${chatIcon('message-square')}</div>
      <div class="chat-empty-text">直接說你想做什麼</div>
      <div class="chat-empty-sub">你也能自己動手，AI 看得到</div>
    </div>
  </div>
  <button class="icon-btn chat-jump" id="chatJump" title="回到最新" aria-label="回到最新" type="button" hidden>${chatIcon('chevron-down')}</button>
  <div class="chat-img-preview" id="chatImgPreview" style="display:none;"></div>
  <div class="chat-composer">
    <div class="chat-input-wrap">
      <textarea id="chatInput" placeholder="輸入訊息" rows="1" autocomplete="off" aria-label="訊息"></textarea>
      <div class="chat-input-row">
        <button class="icon-btn" id="chatImgBtn" title="傳送圖片" aria-label="傳送圖片" type="button">${chatIcon('image')}</button>
        <input type="file" id="chatImgInput" accept="image/*" style="display:none">
        <button class="btn primary chat-send" id="chatSendBtn" title="送出（Enter）；換行請按 Shift+Enter" aria-label="送出" type="button" disabled>${chatIcon('send')}</button>
      </div>
    </div>
  </div>`;
}

function renderChatCard() {
  if (chatWidget) return;
  const dock = document.getElementById('chatDock');
  if (!dock) return;
  dock.innerHTML = chatDockHtml();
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
      <div class="chat-permission-header">${chatIcon('circle-alert')}需要你的授權</div>
      <div class="chat-permission-tool">${chatEsc(toolName)}</div>
      <div class="chat-permission-desc">${chatEsc(description)}</div>
      ${inputPreview ? `<pre class="chat-permission-preview">${chatEsc(inputPreview)}</pre>` : ''}
      <div class="chat-permission-actions">
        <button class="btn primary chat-permission-btn allow" data-request-id="${chatEsc(requestId)}">${chatIcon('check')}允許</button>
        <button class="btn chat-permission-btn deny" data-request-id="${chatEsc(requestId)}">${chatIcon('x')}拒絕</button>
      </div>
    </div>`;

  row.querySelector('.chat-permission-btn.allow').addEventListener('click', (e) => {
    e.stopPropagation();
    sendPermissionVerdict(requestId, 'allow');
    resolvePermissionUI(row, '已允許');
  });
  row.querySelector('.chat-permission-btn.deny').addEventListener('click', (e) => {
    e.stopPropagation();
    sendPermissionVerdict(requestId, 'deny');
    resolvePermissionUI(row, '已拒絕');
  });

  chatAppend(row);
  chatScroll(true);
  if (typeof shellRevealChat === 'function') shellRevealChat();
}

function sendPermissionVerdict(requestId, behavior) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "permission-verdict", requestId, behavior }));
  }
}

function resolvePermissionUI(row, label) {
  const actions = row.querySelector('.chat-permission-actions');
  if (actions) {
    const isAllow = label === '已允許';
    actions.innerHTML = `<span class="chat-permission-resolved ${isAllow ? 'allow' : 'deny'}">${chatIcon(isAllow ? 'check' : 'x')}${label}</span>`;
  }
}
