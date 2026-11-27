import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vm from 'node:vm';
import { JSDOM } from 'jsdom';
import createDOMPurify from 'dompurify';

// Runs the real ui/chat.js (and icons.js) in a jsdom page, as the agent host's dashboard or as the MCP entry's (no shellHost).
type Api = Record<string, (...args: any[]) => any>;
interface Sent { type: string; mupId?: string; action?: string; data?: any }

function boot(agentHost: boolean) {
  const dom = new JSDOM('<!doctype html><body><aside id="chatDock"></aside></body>');
  const sent: Sent[] = [];
  const store = new Map<string, string>();
  const context = vm.createContext({
    document: dom.window.document,
    window: dom.window,
    DOMPurify: createDOMPurify(dom.window),
    marked: { parse: (t: string) => `<p>${t}</p>` },
    ws: { readyState: 1, send: (m: string) => sent.push(JSON.parse(m)) },
    WebSocket: { OPEN: 1 },
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
    addEventBadge: () => {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: undefined,
    panelDisplayName: (id: string) => ({ 'mup-star-map': '星圖' } as Record<string, string>)[id] ?? id,
    ...(agentHost ? { shellHost: { type: 'host-info', mode: 'agent', provider: 'fake', model: 'fake-1', authoring: false } } : {}),
  });
  const icons = fs.readFileSync(new URL('../../ui/icons.js', import.meta.url), 'utf8');
  const source = fs.readFileSync(new URL('../../ui/chat.js', import.meta.url), 'utf8');
  vm.runInContext(icons + '\n' + source + `
    this.api = { renderChatCard, handleChatFunctionCall, chatHandleActivity, setThinkingIndicator, chatSendText, chatClearConversation, chatOpenSession, chatAnnounceSession, initChatWidget };
    this.state = { messages: () => JSON.stringify(chatMessages), history: () => JSON.stringify(chatHistory), id: () => chatCurrentId };`, context);
  const c = context as unknown as { api: Api; state: { messages: () => string; history: () => string; id: () => string } };
  c.api.renderChatCard();
  const doc = dom.window.document;
  const state = {
    messages: (): Array<{ role: string; text: string }> => JSON.parse(c.state.messages()),
    history: (): Array<{ id: string; messages: Array<{ role: string; text: string }> }> => JSON.parse(c.state.history()),
    id: () => c.state.id(),
  };
  const btn = () => doc.getElementById('chatSendBtn') as HTMLButtonElement;
  const type = (text: string) => { const i = doc.getElementById('chatInput') as HTMLTextAreaElement; i.value = text; i.dispatchEvent(new dom.window.Event('input')); };
  return { dom, doc, api: c.api, state, sent, btn, type, store, sessions: () => sent.filter((m) => m.action === 'session') };
}

const say = (api: Api, text: string, extra: Record<string, unknown> = {}) => api.handleChatFunctionCall('sendMessage', { text, ...extra });

describe('chat dock: conversations (agent host)', () => {
  let t: ReturnType<typeof boot>;
  beforeEach(() => { t = boot(true); });
  afterEach(() => { t.api.setThinkingIndicator(false); t.dom.window.close(); });

  it('announces the conversation to the host when the host says who it is', () => {
    t.api.chatAnnounceSession();
    assert.equal(t.sessions().length, 1);
    assert.equal(t.sessions()[0].data.id, t.state.id());
    assert.equal(t.sessions()[0].mupId, 'mup-chat');
  });

  it('a new conversation gets a new id, announces it with an empty log, and the old one is archived under its own id', () => {
    t.api.chatSendText('let us play chess');
    say(t.api, 'e4 it is');
    const first = t.state.id();
    t.sent.length = 0;
    assert.equal(t.api.chatClearConversation(), true);
    assert.notEqual(t.state.id(), first);
    assert.deepEqual(t.state.messages(), []);
    assert.deepEqual(t.state.history().map((h) => h.id), [first]);
    assert.equal(t.sessions().length, 1);
    assert.equal(t.sessions()[0].data.id, t.state.id());
    assert.deepEqual(t.sessions()[0].data.messages, []);
  });

  it('opening an earlier conversation archives the current one, announces the old id with its log, and takes it out of the list', () => {
    t.api.chatSendText('first topic');
    say(t.api, 'about the first topic');
    const first = t.state.id();
    t.api.chatClearConversation();
    t.api.chatSendText('second topic');
    say(t.api, 'about the second topic');
    const second = t.state.id();
    t.sent.length = 0;

    t.api.chatOpenSession(t.state.history().find((h) => h.id === first));
    assert.equal(t.state.id(), first);
    assert.deepEqual(t.state.messages().map((m) => m.text), ['first topic', 'about the first topic']);
    assert.deepEqual(t.state.history().map((h) => h.id), [second], 'the current conversation is not in the list; the one that was left is');
    assert.equal(t.state.history()[0].messages.length, 2, 'what was said in it was kept (clicking a history item used to lose it)');
    assert.equal(t.sessions().length, 1);
    assert.equal(t.sessions()[0].data.id, first);
    assert.deepEqual(t.sessions()[0].data.messages.map((m: { text: string }) => m.text), ['first topic', 'about the first topic']);

    // and back again
    t.api.chatOpenSession(t.state.history().find((h) => h.id === second));
    assert.equal(t.state.id(), second);
    assert.deepEqual(t.state.history().map((h) => h.id), [first]);
  });

  it('does nothing when the conversation that is opened is the current one, or the current one is empty', () => {
    assert.equal(t.api.chatClearConversation(), false);
    assert.equal(t.sessions().length, 0);
  });

  it('keeps the id of a conversation across a page reload, so its history entry is the same conversation', () => {
    t.api.chatSendText('remember me');
    const id = t.state.id();
    const stored = t.store.get('mup-chat-data')!;
    const second = boot(true);
    second.store.set('mup-chat-data', stored);
    second.api.initChatWidget();
    assert.deepEqual(second.state.history().map((h) => h.id), [id]);
    assert.notEqual(second.state.id(), id, 'the reopened page starts a new conversation');
    second.dom.window.close();
  });
});

describe('chat dock: conversations (MCP entry)', () => {
  it('sends nothing about conversations when there is no agent host: the MCP entry must not receive these messages', () => {
    const t = boot(false);
    t.api.chatSendText('hello');
    say(t.api, 'hi');
    t.api.chatClearConversation();
    t.api.chatAnnounceSession();
    t.api.setThinkingIndicator(true);
    t.doc.getElementById('chatInput');
    assert.ok(!t.btn().classList.contains('stop'), 'no stop control');
    assert.deepEqual(t.sent.filter((m) => m.action === 'session' || m.action === 'stop'), []);
    t.api.setThinkingIndicator(false);
    t.dom.window.close();
  });
});

describe('chat dock: stop control and notices', () => {
  let t: ReturnType<typeof boot>;
  beforeEach(() => { t = boot(true); });
  afterEach(() => { t.api.setThinkingIndicator(false); t.dom.window.close(); });

  it('the send button is a stop control only while the AI works and nothing is typed', () => {
    assert.equal(t.btn().disabled, true);
    assert.ok(!t.btn().classList.contains('stop'));
    t.api.setThinkingIndicator(true);
    assert.ok(t.btn().classList.contains('stop'));
    assert.equal(t.btn().disabled, false);
    assert.equal(t.btn().getAttribute('aria-label'), '停止');
    assert.match(t.btn().innerHTML, /<rect/);
    t.type('use the other one');
    assert.ok(!t.btn().classList.contains('stop'), 'with text it is the send button: sending stops the run and starts with the message');
    assert.equal(t.btn().getAttribute('aria-label'), '送出');
    t.type('');
    assert.ok(t.btn().classList.contains('stop'));
    t.api.setThinkingIndicator(false);
    assert.ok(!t.btn().classList.contains('stop'));
    assert.equal(t.btn().disabled, true);
  });

  it('clicking stop sends the stop action once, and does not add a message', () => {
    t.api.setThinkingIndicator(true);
    t.sent.length = 0;
    t.btn().click();
    assert.deepEqual(t.sent.map((m) => [m.mupId, m.action]), [['mup-chat', 'stop']]);
    assert.deepEqual(t.state.messages(), []);
  });

  it('Escape in the empty input stops too', () => {
    t.api.setThinkingIndicator(true);
    t.sent.length = 0;
    const input = t.doc.getElementById('chatInput')!;
    input.dispatchEvent(new t.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.deepEqual(t.sent.map((m) => m.action), ['stop']);
  });

  it('sending a message while the AI works is an ordinary message', () => {
    t.api.setThinkingIndicator(true);
    t.sent.length = 0;
    t.type('another thing');
    t.btn().click();
    assert.deepEqual(t.sent.filter((m) => m.type === 'interaction').map((m) => m.action), ['message']);
  });

  it('a notice is a quiet line, kept in the conversation, that is not an assistant message', () => {
    say(t.api, 'hello');
    say(t.api, '已停止。', { notice: true });
    assert.deepEqual(t.state.messages().map((m) => m.role), ['assistant', 'notice']);
    assert.equal(t.doc.querySelectorAll('.chat-msg-row.notice .chat-notice').length, 1);
    assert.equal(t.doc.querySelector('.chat-msg-row.notice')!.textContent, '已停止。');
    assert.equal(t.doc.querySelectorAll('.chat-msg-row.assistant:not(.chat-thinking-row)').length, 1);
    const history = t.api.handleChatFunctionCall('getHistory', {});
    assert.doesNotMatch(history.content[0].text, /已停止/);
  });

  it('the pause tool shows as a step in Traditional Chinese, with its length', () => {
    t.api.chatHandleActivity({ phase: 'start', callId: 'w1', tool: 'wait', seconds: 5 });
    const row = t.doc.querySelector('.act-row')!;
    assert.match(row.textContent ?? '', /等待/);
    assert.match(row.textContent ?? '', /5 秒/);
    t.api.chatHandleActivity({ phase: 'end', callId: 'w1', tool: 'wait', seconds: 5, ok: true, ms: 5000 });
    assert.ok(t.doc.querySelector('.act-row.ok'));
  });

  it('the stop control stays while steps keep arriving', () => {
    t.api.setThinkingIndicator(true);
    t.api.chatHandleActivity({ phase: 'start', callId: 'a', tool: 'open_panel', mupId: 'mup-star-map' });
    assert.ok(t.btn().classList.contains('stop'));
  });
});
