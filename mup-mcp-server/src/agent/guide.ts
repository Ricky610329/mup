// The authoring guide returned by get_panel_authoring_guide, and the minimal example it contains.
// The SDK facts below come from ui/mup-sdk.js and ui/app.js (setupMupIframe); keep them in sync with those files.
// The visual baseline is the token block and the rules of docs/DESIGN.md, in compact form.

/** A complete, valid panel. Also used by the fake provider, and a test keeps it passing validation. */
export function minimalExample(id = "counter"): string {
  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="UTF-8">
<title>計數器</title>
<script type="application/mup-manifest">
{
  "id": "${id}",
  "name": "計數器",
  "description": "A counter. The user changes it with the + and - buttons; the model can read it or set it to an exact number. Both act on the same value.",
  "darkMode": true,
  "grid": { "minWidth": 1, "minHeight": 1, "preferredWidth": 2, "preferredHeight": 2 },
  "functions": [
    {
      "name": "getCount",
      "description": "Return the current counter value.",
      "inputSchema": { "type": "object", "properties": {} }
    },
    {
      "name": "setCount",
      "description": "Set the counter to an exact whole number (use 0 to reset).",
      "inputSchema": {
        "type": "object",
        "properties": { "value": { "type": "integer", "description": "The new counter value, e.g. 7." } },
        "required": ["value"]
      }
    }
  ]
}
</script>
<style>
  :root {
    --paper:#F4F5F3; --surface:#FFFFFF; --ink:#17202C; --ink-2:#4B5563; --ink-3:#8B94A1; --line:#D8DCE0; --line-strong:#AEB6C0;
    --mark:#FFD84A; --mark-ink:#6B5200; --ok:#2F7D5C; --warn:#A9650F; --bad:#BE3B30; --radius:4px; --radius-case:6px;
    --font-ui:"Segoe UI Variable Text","Segoe UI",-apple-system,"PingFang TC","Microsoft JhengHei UI","Microsoft JhengHei","Noto Sans TC",sans-serif;
    --font-num:"Bahnschrift","DIN Alternate","Segoe UI Variable Display","Segoe UI",-apple-system,sans-serif;
  }
  body.dark {
    --paper:#12161C; --surface:#1A2028; --ink:#E9EDF2; --ink-2:#A8B1BD; --ink-3:#6E7886; --line:#2C3440; --line-strong:#46505E;
    --mark-ink:#FFE9A0; --ok:#58B58D; --warn:#E0A04A; --bad:#EB6B5E;
  }
  * { box-sizing: border-box; margin: 0; }
  body { font: 13px/1.5 var(--font-ui); background: var(--surface); color: var(--ink); height: 100vh; display: flex; flex-direction: column; }
  .tools { height: 36px; flex: none; display: flex; align-items: center; gap: 8px; padding: 0 12px; border-bottom: 1px solid var(--line); }
  button { height: 28px; padding: 0 10px; border-radius: var(--radius); font: inherit; cursor: pointer; border: 1px solid var(--line); background: var(--surface); color: var(--ink); }
  button:hover { border-color: var(--line-strong); }
  button.primary { background: var(--ink); border-color: var(--ink); color: var(--surface); }
  button:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
  .stage { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; }
  .value { position: relative; isolation: isolate; padding: 0 12px; font: 600 56px/1.2 var(--font-num); font-variant-numeric: tabular-nums; }
  .status { height: 24px; flex: none; padding: 0 12px; display: flex; align-items: center; gap: 6px; color: var(--ink-2); font-size: 12px; border-top: 1px solid var(--line); }
  .sq { width: 8px; height: 8px; background: var(--mark); outline: 1px solid var(--ink); }
  .mk::after { content: ""; position: absolute; inset: 4px 0; z-index: -1; background: var(--mark); transform-origin: left; animation: sweep 240ms ease-out, fade 1.6s 1.2s forwards; }
  body.dark .mk::after { inset: auto 0 0 0; height: 2px; }
  @keyframes sweep { from { transform: scaleX(0); } }
  @keyframes fade { to { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .mk::after { animation: none; } }
</style>
</head>
<body>
<div class="tools">
  <button id="inc" class="primary">加一</button>
  <button id="dec">減一</button>
</div>
<div class="stage"><div id="count" class="value">0</div></div>
<div class="status" id="status">目前為 0</div>
<script>
  let count = 0;
  let noteTimer = 0;
  const el = document.getElementById('count');
  const statusEl = document.getElementById('status');

  function render() {
    el.textContent = String(count);
    mup.updateState('Counter is ' + count, { count });
  }
  function status(text, byModel) {
    statusEl.innerHTML = byModel ? '<span class="sq"></span>' : '';
    statusEl.append(text);
    clearTimeout(noteTimer);
    if (byModel) noteTimer = setTimeout(() => status('目前為 ' + count, false), 4000);
  }
  function markChange() {
    el.classList.remove('mk'); void el.offsetWidth; el.classList.add('mk');
    setTimeout(() => el.classList.remove('mk'), 2800);
  }
  function userChange(delta) {
    count += delta;
    render();
    status('目前為 ' + count, false);
    mup.notifyInteraction(delta > 0 ? 'increment' : 'decrement', 'User changed the counter to ' + count, { count });
  }
  document.getElementById('inc').addEventListener('click', () => userChange(1));
  document.getElementById('dec').addEventListener('click', () => userChange(-1));

  mup.registerFunction('getCount', async () => ({
    content: [{ type: 'text', text: 'Counter is ' + count }, { type: 'data', data: { count } }],
    isError: false
  }));
  mup.registerFunction('setCount', async (args, source) => {
    if (!args || !Number.isInteger(args.value)) {
      return { content: [{ type: 'text', text: 'Expected {"value": <integer>}, got ' + JSON.stringify(args) }], isError: true };
    }
    count = args.value;
    render();
    if (source === 'llm') { markChange(); status('設為 ' + count, true); }
    return { content: [{ type: 'text', text: 'Counter set to ' + count }], isError: false };
  });

  mup.onReady(({ theme }) => { document.body.classList.toggle('dark', theme === 'dark'); render(); });
  mup.onThemeChange((theme) => document.body.classList.toggle('dark', theme === 'dark'));
</script>
</body>
</html>
`;
}

export function buildAuthoringGuide(): string {
  return `# Panel authoring guide

## 1. What a panel is
A panel (a "MUP") is ONE self-contained .html file shown in the user's dashboard. It has (a) a JSON manifest that declares functions with JSON Schema, (b) a UI the user clicks, and (c) the implementations of those functions, registered with mup.registerFunction. You and the user call the SAME functions and see the same state. Nothing runs on a server: it works as soon as create_panel succeeds, and each declared function becomes a tool for you named <panelId>__<functionName>.

## 2. The manifest
Put exactly one <script type="application/mup-manifest"> containing a JSON object in the <head>. It must be STRICT JSON: double quotes, no comments, no trailing commas.
- id (required here): the same slug you pass to create_panel.
- name (required): short display name shown to people, in Traditional Chinese by default (簡報, 計時器, 小測驗), or in the user's language.
- description (required): what the panel does and when to use it. A model reads this to decide; be specific, in English.
- functions: array. Each needs name (letters, digits, underscore, starting with a letter), description (what it does, when to call it, what it returns), inputSchema (JSON Schema, "type":"object", describe every property, list "required").
- darkMode: true if the panel supports body.dark (see Visual baseline). Theme changes are only pushed to panels that set it.
- grid: optional {"minWidth":1,"minHeight":1,"preferredWidth":2,"preferredHeight":2} (integers; minWidth and minHeight are both required if grid is present). The dashboard is a grid of cells about 220px wide: a new panel gets its preferred size (default 2x2 cells, about 450px square), so declare a sensible preferredWidth and preferredHeight. Without preferredHeight, the dashboard grows the panel once after it loads if its page is taller than the space it got. The user can resize it, and it must still work from about 230px wide.
- notifications: leave it out unless the model must react at once (next paragraph).

### Real-time reactions: notifications.immediate
By default the model learns what the user did only between its own steps. If it should answer the moment the user does something specific (a quiz answer, a game move, a finished timer), list just those action names:
  "notifications": { "immediate": ["answer-submitted"] }
and report that action from the UI: mup.notifyInteraction('answer-submitted', 'User chose B for question 3; the correct answer is C', { question: 3, choice: 'B', correct: false }). That one action starts a model turn at once (rapid ones are batched); every other interaction still waits. Use the exact same string in the list and in notifyInteraction, list only a few actions that the person triggers (never from inside a function the model called), and write the summary so the model knows what to answer (what happened and what is expected back: the next question, a move, congratulations).

## 3. The mup SDK
The global \`mup\` is injected for you. These are ALL the members you should use:
- mup.registerFunction(name, handler): handler(args, source) may be async and returns a result (section 4). source is "llm" for model calls.
- mup.onReady(cb): cb(params) runs once after initialisation; params.theme is "light" or "dark". Only ONE callback is kept: a second call replaces the first.
- mup.onThemeChange(cb): cb(theme) runs immediately with the current theme and again when the user switches theme (only if darkMode is true). Also single-callback. mup.theme holds the current value.
- mup.updateState(summary, data?): tell the model the current state (short summary string + small JSON). Call after every state change; it may be throttled.
- mup.notifyInteraction(action, summary, data?): tell the model what the USER just did. action is a machine id ("add_task"), summary is a plain sentence ("User added task 'Buy milk'").
- mup.emitEvent, mup.system, mup.readFile / writeFile and the other file helpers need host permissions; do not use them in generated panels.

## 4. Function result format
Every handler returns { content: [...], isError: boolean }. Items: { type: "text", text } (always include one), { type: "data", data: <JSON> } for structured values. Anything else (a bare string, undefined) reaches the model as an empty result ("No result" or "(no output)"). If a handler throws, the model only gets the error message, so prefer returning isError: true with a clear message.

## 5. Lifecycle and shared state
- Call mup.registerFunction synchronously at the top level of a script, with a literal name string, once per declared function. Late or computed registration is not detected by create_panel.
- Use mup.onReady for first rendering and the first updateState.
- Keep ONE state object. Both the UI handlers and the registered functions change it through the same code, then re-render and call updateState.
- Call mup.notifyInteraction for every meaningful USER action (add, delete, toggle, drag, choose, submit). Without it the model cannot see what the user did. Do not call it from inside a function the model invoked.

## 6. Minimal complete example
\`\`\`html
${minimalExample("counter")}\`\`\`

## 7. Rules
1. One file, classic scripts only. Do NOT include a <script src="mup-sdk.js"> tag (or any <script src>): the mup global is injected. No type="module". Put your <script> at the END of <body>, after the markup: the mup global is injected just before </head>, so a script in <head> that touches mup fails with "mup is not defined".
2. No external resources: no CDN scripts, web fonts, remote images, remote CSS, no fetch/WebSocket to http(s) URLs. Panels must work offline. Use inline SVG for icons and CSS for everything else; images only as data: URIs.
3. The manifest must be strict JSON and every declared function must be registered with mup.registerFunction("name", ...), and every registered name must be declared. create_panel rejects mismatches in both directions.
4. Layout must work from about 230px wide upward: fluid widths, no fixed widths above 230px, body height 100vh with overflow handled inside (scroll the list, not the page). It must not rely on a large window.
5. Panels share one browser origin: prefix every localStorage key with the panel id (for example "pomodoro-timer:settings").
6. Write function and property descriptions for a reader with no other context: units, ranges, allowed values (use enum), defaults, what the function returns.
7. Validate arguments inside every handler. On bad input return { content: [{type:"text", text:'Expected {"value": <integer>}, got ...'}], isError: true } that states the expected shape. Never trust args to be present.
8. The panel is sandboxed: alert(), confirm(), prompt(), <form> submission do not work, and do not use window.open. Use inline UI (buttons, inputs with click or Enter handlers) instead.
9. Escape or use textContent for any text that came from args or the user; never build HTML from them with innerHTML.
10. Do not touch window.parent, document.cookie or the host's globals.
11. Make the first view useful: sensible initial content, no empty blank card. Text the user sees (labels, buttons, messages, errors) is in the user's language, Traditional Chinese as written in Taiwan by default (never Simplified); keep ids and function names in ASCII. Text the model reads (manifest descriptions, updateState and notifyInteraction summaries, function results) is English.

## 8. Visual baseline (the dashboard's design standard)
What the person does is ink; what the AI does is the highlighter. The token block is the :root and body.dark CSS of the example above: copy both unchanged into every panel (set "darkMode": true and toggle body.dark from mup.onReady and mup.onThemeChange, as the example does) and use only those variables for chrome. Roles: --ink text and primary buttons, --ink-2/--ink-3 secondary text, --surface body, --paper insets, --line hairlines, --line-strong dividers, --mark the AI only, --ok/--warn/--bad status words.
- Type: system fonts only. Base 13px, line-height 1.5; sizes 12 (secondary), 13 (body), 15 (headings), then free for content. Weights 400 and 600 only. --font-num with font-variant-numeric: tabular-nums for numbers read as readings (timer digits, scores, page numbers, percentages, clock times), never for words. No letter-spacing on Chinese, no all-caps labels.
- Shape: 4px radius on controls, 6px on cards and menus; nothing pill-shaped. Flat: 1px --line borders, no shadows except on things that float (menus, dialogs: 0 8px 24px rgba(15,23,32,.14)). Separate with hairlines and spacing, not tinted cards inside cards or a coloured stripe down the side of a row. 4px spacing grid (8 and 12 are common). Body --surface; --paper only for insets.
- Tool row: first row, 36px high, bottom hairline, left-aligned, without the panel name (the dashboard shows it). Buttons 28px high, padding 0 10px, labelled with words of two to four characters (播放, 新增, 匯出): primary (--ink background, --surface text, at most one per row), plain (1px --line border; hover border --line-strong), bare (text only, --ink-2; hover --ink). Icon alone only when universal (close, undo, redo, zoom, play, stop), never icon plus word; inline SVG, 1.5px stroke, currentColor.
- Selection: 2px --ink outline, or --paper fill with weight 600. Focus: 2px --ink outline, 2px offset, no glow. Inputs: 28px high, 1px --line border, focus border --ink. Tags: rectangular, 2px radius, 1px --line border, 12px text, no fill.
- Status: a word with a colour (完成 in --ok, 失敗 in --bad), not a chip. One 24px status line at the bottom (12px, --ink-2, top hairline) for what is open, counts and the last AI action. No floating toasts; build menus and dialogs inline.
- Empty state: left-aligned, 16px padding, one sentence on what the tool does, then one or two example requests on their own lines in quotation marks (「幫我出五題台灣地理選擇題」). No centred icon, no dashed box.
- The AI's mark (the ONLY use of --mark; nothing else is yellow). The handler's second argument is "llm" for model calls: apply the mark only then, never for the user's own actions. A change the AI just made: a --mark stroke sweeping in from the left in 240ms, fading from 1.2s to 2.8s (dark mode: an inset 2px bottom edge instead, never a fill behind text; reduced motion: no sweep, remove after 2.8s). Where the AI points: a static 2px --mark outline. A note of what it did: in the status line, a small --mark square before the text (■ 新增了第 3 頁), normal again after 4s. A yellow element (a yellow sticky note) gets the outline form plus a 1px --ink line outside it.
- Do not use: blue or purple accents, gradients, glows, blur; web fonts or Inter; a small label above every heading; monospace data labels; shadowed rounded cards everywhere; pill badges or buttons; emoji as icons; middle dots between metadata; sparkle icons for AI; entrance animations or hover animations on rows. Motion is only for the AI's mark and for answering the user's action.

## 9. Workflow
1. Call create_panel with { id, html }. The host checks: manifest JSON, required fields, script syntax, declared vs registered functions, external references. It then loads the panel and watches about a second for runtime errors.
2. If it returns errors, fix exactly what they list and call create_panel again with the same id (it replaces the panel).
3. On success the panel's functions are available as tools on your next step: call one to demonstrate it, then tell the user briefly what you built.
4. To change a panel you made, call read_panel_source, edit that HTML, and call create_panel with the same id.
`;
}
