import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vm from 'node:vm';
import { JSDOM } from 'jsdom';
import createDOMPurify from 'dompurify';

// Runs the real ui/chat.js in a jsdom page that has the dock element, with the few globals app.js would provide.
type Api = Record<string, (...args: any[]) => any>;

function boot() {
  const dom = new JSDOM('<!doctype html><body><aside id="chatDock"></aside></body>');
  const sent: unknown[] = [];
  const store = new Map<string, string>();
  const context = vm.createContext({
    document: dom.window.document,
    window: dom.window,
    DOMPurify: createDOMPurify(dom.window),
    // marked's real output is not what is tested here: a tiny stand-in that supports paragraphs, bold and line breaks
    marked: { parse: (t: string) => t.split(/\n{2,}/).map((p) => `<p>${p.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>')}</p>`).join('') },
    ws: { readyState: 1, send: (m: string) => sent.push(JSON.parse(m)) },
    WebSocket: { OPEN: 1 },
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
    addEventBadge: () => {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: undefined,
    panelDisplayName: (id: string) => ({ 'mup-slides': 'Slides', 'gen-quiz': 'Quiz' } as Record<string, string>)[id] ?? id,
  });
  const source = fs.readFileSync(new URL('../../ui/chat.js', import.meta.url), 'utf8');
  vm.runInContext(source + `
    this.api = { renderChatCard, handleChatFunctionCall, chatHandleDelta, chatHandleCommit, chatHandleDiscard, chatHandleActivity,
      chatHandleCompose, chatHandleTrigger, setThinkingIndicator, chatSendText, chatClearConversation, chatFixEmphasis };
    this.state = { messages: () => JSON.stringify(chatMessages) };`, context);
  const api = (context as unknown as { api: Api }).api;
  const rawState = (context as unknown as { state: { messages: () => string } }).state;
  // parsed here, so the arrays belong to this realm (arrays made inside a vm context are not deep-equal to ours)
  const state = { messages: (): Array<{ role: string; text: string }> => JSON.parse(rawState.messages()) };
  api.renderChatCard();
  const doc = dom.window.document;
  return { dom, doc, api, state, sent, flush: () => new Promise((r) => setTimeout(r, 40)) };
}

const rows = (doc: Document, role: string) => [...doc.querySelectorAll(`.chat-msg-row.${role}:not(.chat-thinking-row)`)];
const send = (api: Api, text: string) => api.handleChatFunctionCall('sendMessage', { text });

describe('chat dock: streaming replies', () => {
  let t: ReturnType<typeof boot>;
  beforeEach(() => { t = boot(); });
  afterEach(() => { t.api.setThinkingIndicator(false); t.dom.window.close(); });

  it('deltas, commit, then sendMessage give one row and one history entry holding the final text', async () => {
    t.api.chatHandleDelta('Hel'); t.api.chatHandleDelta('lo wor');
    await t.flush();
    assert.equal(rows(t.doc, 'assistant').length, 1);
    assert.match(rows(t.doc, 'assistant')[0].textContent ?? '', /Hello wor/);
    assert.equal(t.state.messages().length, 0, 'a live bubble is not history yet');
    t.api.chatHandleCommit();
    send(t.api, 'Hello world, final.');
    assert.equal(rows(t.doc, 'assistant').length, 1);
    assert.equal(rows(t.doc, 'assistant')[0].textContent?.includes('Hello world, final.'), true);
    assert.equal(t.doc.querySelector('.chat-caret'), null);
    assert.deepEqual(t.state.messages().map((m) => m.text), ['Hello world, final.']);
  });

  it('sendMessage without a stream is a plain message', () => {
    send(t.api, 'plain');
    assert.equal(rows(t.doc, 'assistant').length, 1);
    assert.equal(t.state.messages().length, 1);
  });

  it('deltas followed by a discard leave nothing behind', async () => {
    t.api.chatHandleDelta('partial');
    await t.flush();
    t.api.chatHandleDiscard();
    assert.equal(rows(t.doc, 'assistant').length, 0);
    assert.equal(t.state.messages().length, 0);
  });

  it('a message that arrives mid-stream without a commit (a notice) does not take over the live bubble', async () => {
    t.api.chatHandleDelta('streaming text');
    await t.flush();
    send(t.api, 'Notice: something else');
    assert.equal(rows(t.doc, 'assistant').length, 2);
    assert.equal(t.state.messages().length, 1);
    t.api.chatHandleCommit();
    send(t.api, 'streaming text, final');
    assert.equal(rows(t.doc, 'assistant').length, 2);
    assert.deepEqual(t.state.messages().map((m) => m.text), ['Notice: something else', 'streaming text, final']);
  });

  it('text that comes with tool calls and the final reply are two separate messages', async () => {
    t.api.chatHandleDelta('Let me open it.');
    await t.flush();
    t.api.chatHandleCommit();
    send(t.api, 'Let me open it.');
    t.api.chatHandleDelta('All done.');
    await t.flush();
    t.api.chatHandleCommit();
    send(t.api, 'All done.');
    assert.equal(rows(t.doc, 'assistant').length, 2);
    assert.deepEqual(t.state.messages().map((m) => m.text), ['Let me open it.', 'All done.']);
  });

  it('whitespace-only deltas never create a bubble, and the end of a turn drops an undelivered stream', async () => {
    t.api.chatHandleDelta('\n\n');
    await t.flush();
    assert.equal(rows(t.doc, 'assistant').length, 0);
    t.api.chatHandleDelta('orphan');
    await t.flush();
    t.api.setThinkingIndicator(true);
    t.api.setThinkingIndicator(false);
    assert.equal(rows(t.doc, 'assistant').length, 0);
  });

  it('turns bold that the markdown renderer left behind next to CJK punctuation into <strong>', () => {
    send(t.api, '**重要：**請先完成，再開始。');
    // the stand-in renderer already converts it; feed a leftover case straight to the fixer
    const p = t.doc.createElement('p');
    p.textContent = '前文 **重要：**今天 與 `**code**`';
    t.api.chatFixEmphasis(p);
    assert.equal(p.querySelector('strong')?.textContent, '重要：');
    t.doc.body.appendChild(p);
  });
});

describe('chat dock: tool activity', () => {
  let t: ReturnType<typeof boot>;
  beforeEach(() => { t = boot(); });
  afterEach(() => { t.api.setThinkingIndicator(false); t.dom.window.close(); });

  const start = (callId: string, extra: Record<string, unknown>) => t.api.chatHandleActivity({ type: 'agent-activity', phase: 'start', callId, tool: 'x', ...extra });
  const end = (callId: string, extra: Record<string, unknown>) => t.api.chatHandleActivity({ type: 'agent-activity', phase: 'end', callId, tool: 'x', ok: true, ms: 420, ...extra });

  it('shows a running row per call and, when it ends, the marker goes and the duration stays', () => {
    start('c1', { mupId: 'mup-slides', fn: 'addSlide' });
    const row = t.doc.querySelector('.act-row')!;
    assert.equal(row.classList.contains('running'), true);
    assert.equal(row.querySelector('.mark-sq') !== null, true, 'the running step carries the yellow square');
    assert.match(row.textContent ?? '', /Slides.*addSlide/);
    end('c1', { mupId: 'mup-slides', fn: 'addSlide' });
    assert.equal(row.classList.contains('ok'), true);
    assert.equal(row.classList.contains('running'), false);
    assert.equal(row.querySelector('.mark-sq'), null);
    assert.match(row.querySelector('.act-ms')?.textContent ?? '', /0\.4s/);
    // columns, not one joined line: the panel's name, the real function name, the duration
    assert.equal(row.querySelector('.act-name')?.textContent, 'Slides');
    assert.equal(row.querySelector('.act-fn')?.textContent, 'addSlide');
    assert.ok(!(row.textContent ?? '').includes('\u00b7'), 'no middle dot between the parts');
  });

  it('marks failed calls and stacks consecutive calls in one compact group', () => {
    for (let i = 1; i <= 7; i++) { start(`c${i}`, { mupId: 'mup-slides', fn: 'f' + i }); end(`c${i}`, { mupId: 'mup-slides', fn: 'f' + i, ok: i !== 3 }); }
    assert.equal(t.doc.querySelectorAll('.chat-activity').length, 1);
    assert.equal(t.doc.querySelectorAll('.act-row').length, 7);
    assert.equal(t.doc.querySelectorAll('.act-row.err').length, 1);
    assert.match(t.doc.querySelector('.act-row.err .act-ms')?.textContent ?? '', /失敗/);
    const group = t.doc.querySelector('.chat-activity')!;
    assert.equal(group.classList.contains('has-more'), true);
    assert.equal(t.doc.querySelectorAll('.act-row.collapsed').length, 3, 'only the newest four rows stay visible');
    assert.match(group.querySelector('.act-more')?.textContent ?? '', /另有 3 個較早的步驟/);
  });

  it('a chat message between two calls starts a new group', () => {
    start('a', { mupId: 'mup-slides', fn: 'one' }); end('a', { mupId: 'mup-slides', fn: 'one' });
    send(t.api, 'Midway text');
    start('b', { mupId: 'mup-slides', fn: 'two' }); end('b', { mupId: 'mup-slides', fn: 'two' });
    assert.equal(t.doc.querySelectorAll('.chat-activity').length, 2);
  });

  it('the thinking dots wait while a call runs and come back afterwards', () => {
    t.api.setThinkingIndicator(true);
    assert.equal(t.doc.querySelector('.chat-thinking-row') !== null, true);
    start('c1', { mupId: 'mup-slides', fn: 'f' });
    assert.equal(t.doc.querySelector('.chat-thinking-row'), null);
    end('c1', { mupId: 'mup-slides', fn: 'f' });
    assert.equal(t.doc.querySelector('.chat-thinking-row') !== null, true);
    t.api.setThinkingIndicator(false);
    assert.equal(t.doc.querySelector('.chat-thinking-row'), null);
  });
});

describe('chat dock: building a panel', () => {
  let t: ReturnType<typeof boot>;
  beforeEach(() => { t = boot(); });
  afterEach(() => { t.api.setThinkingIndicator(false); t.dom.window.close(); });

  const act = (phase: string, tool: string, extra: Record<string, unknown> = {}) =>
    t.api.chatHandleActivity({ type: 'agent-activity', phase, callId: `${tool}-${phase}-${Math.random()}`, tool, ...extra });
  const steps = () => [...t.doc.querySelectorAll('.build-step')].map((li) => `${[...li.classList].filter((c) => c !== 'build-step')[0]}:${li.querySelector('.build-step-text')?.firstChild?.textContent}`);

  it('walks through guide, writing, checking and done', () => {
    act('start', 'get_panel_authoring_guide');
    assert.deepEqual(steps(), ['running:讀取面板撰寫指南']);
    act('end', 'get_panel_authoring_guide', { ok: true, ms: 5 });
    assert.deepEqual(steps(), ['ok:讀取面板撰寫指南', 'running:規劃面板']);
    t.api.chatHandleCompose({ type: 'agent-compose', tool: 'create_panel', chars: 4300 });
    assert.deepEqual(steps().slice(-1), ['running:撰寫面板']);
    assert.match(t.doc.querySelector('.build-step.running .build-step-sub')?.textContent ?? '', /4\.3k 字元/);
    act('start', 'create_panel', { mupId: 'gen-quiz' });
    assert.deepEqual(steps(), ['ok:讀取面板撰寫指南', 'ok:撰寫面板', 'running:檢查並載入面板']);
    act('end', 'create_panel', { mupId: 'gen-quiz', ok: true, ms: 1500 });
    assert.deepEqual(steps().slice(-1), ['ok:Quiz已就緒']);
    const card = t.doc.querySelector('.chat-build')!;
    assert.equal(card.classList.contains('working'), false);
    assert.match(card.querySelector('.build-head-text')?.textContent ?? '', /已建立「Quiz」/);
  });

  it('a failed check turns into a fixing step and a second check', () => {
    act('start', 'create_panel', { mupId: 'gen-quiz' });
    act('end', 'create_panel', { mupId: 'gen-quiz', ok: false });
    assert.deepEqual(steps(), ['err:檢查發現問題', 'running:修正問題']);
    act('start', 'create_panel', { mupId: 'gen-quiz' });
    assert.deepEqual(steps().slice(-2), ['ok:修正問題', 'running:檢查修正']);
    act('end', 'create_panel', { mupId: 'gen-quiz', ok: true });
    assert.equal(t.doc.querySelectorAll('.chat-build').length, 1, 'one card for the whole build');
    assert.equal(t.doc.querySelector('.chat-build')?.classList.contains('working'), false);
  });

  it('a turn that ends mid-build stops the card instead of spinning forever', () => {
    t.api.setThinkingIndicator(true);
    act('start', 'get_panel_authoring_guide');
    t.api.setThinkingIndicator(false);
    const card = t.doc.querySelector('.chat-build')!;
    assert.equal(card.classList.contains('working'), false);
    assert.equal(card.querySelector('.mark-sq'), null);
  });
});

describe('chat dock: what started a turn, and the empty chat', () => {
  let t: ReturnType<typeof boot>;
  beforeEach(() => { t = boot(); });
  afterEach(() => { t.api.setThinkingIndicator(false); t.dom.window.close(); });

  it('a panel-triggered turn shows one compact line with the panel, that it was the user, and the action summary', () => {
    t.api.chatHandleTrigger({ type: 'agent-trigger', mupId: 'mup-slides', mupName: 'Slides', events: [{ action: 'user-move', summary: 'User moved e2 to e4' }] });
    const line = t.doc.querySelector('.chat-trigger')!;
    assert.equal(line.querySelector('.trg-name')?.textContent, 'Slides');
    assert.equal(line.querySelector('.trg-what')?.textContent, '你的操作');
    assert.equal(line.querySelector('.trg-summary')?.textContent, 'User moved e2 to e4');
    assert.equal(t.state.messages().length, 0, 'it is not chat history');
    // several batched actions say how many, and show the latest
    t.api.chatHandleTrigger({ type: 'agent-trigger', mupId: 'mup-slides', mupName: 'Slides', events: [{ action: 'a', summary: 'first' }, { action: 'a', summary: 'second' }] });
    const second = t.doc.querySelectorAll('.chat-trigger')[1];
    assert.match(second.querySelector('.trg-what')?.textContent ?? '', /2/);
    assert.equal(second.querySelector('.trg-summary')?.textContent, 'second');
  });

  it('the empty chat says what to do in one plain sentence, in Chinese, and hides once something is shown', () => {
    const empty = t.doc.querySelector('#chatEmpty') as HTMLElement;
    assert.match(empty.textContent ?? '', /直接說你想做什麼/);
    assert.equal(empty.querySelector('svg'), null);
    send(t.api, 'hello');
    assert.equal(empty.style.display, 'none');
  });

  it('every visible label of the dock is Traditional Chinese', () => {
    for (const id of ['chatClearBtn', 'chatHistoryBtn', 'chatCollapseBtn', 'chatSendBtn', 'chatImgBtn', 'chatJump']) {
      assert.match(t.doc.getElementById(id)?.textContent ?? '', /[\u4e00-\u9fff]/, id);
    }
    assert.equal((t.doc.getElementById('chatInput') as HTMLTextAreaElement).placeholder, '輸入訊息');
  });
});
