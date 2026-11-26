// The authoring guide returned by get_panel_authoring_guide, and the minimal example it contains.
// The SDK facts below come from ui/mup-sdk.js and ui/app.js (setupMupIframe); keep them in sync with those files.
// Section 8 is docs/DESIGN.md (version 3) in compact form, plus guidance for designing a panel's content.
// Every character here is generation time for the model that writes a panel: keep it short.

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
  "description": "A counter the user changes with + and -; the model can read it or set an exact number.",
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
    --surface:#FFFFFF; --surface-2:#F3F4F6; --surface-3:#E7E9EC; --ink:#17202C; --ink-2:#4B5563; --ink-3:#8B94A1; --line:#DADEE2; --line-strong:#AEB6C0;
    --mark:#FFD84A; --bad:#BE3B30; --radius:6px; --radius-case:10px; --float:0 10px 28px rgba(15,23,32,.16);
    --c1:#2C6E9B; --c2:#C2552B; --c3:#1F7A74; --c4:#A23E6A; --c5:#7FB4DA; --c6:#E89470; --c7:#6CC2BA; --c8:#DC8AAE;
    --font-ui:"Segoe UI Variable Text","Segoe UI",-apple-system,"PingFang TC","Microsoft JhengHei UI","Microsoft JhengHei","Noto Sans TC",sans-serif;
    --font-num:"Bahnschrift","DIN Alternate","Segoe UI Variable Display","Segoe UI",-apple-system,sans-serif;
  }
  body.dark {
    --surface:#1A2028; --surface-2:#232A35; --surface-3:#2D3542; --ink:#E9EDF2; --ink-2:#A8B1BD; --ink-3:#6E7886; --line:#2C3440; --line-strong:#46505E;
    --bad:#EB6B5E; --float:0 10px 28px rgba(0,0,0,.5);
  }
  * { box-sizing: border-box; margin: 0; }
  .ic { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; flex: none; }
  body { font: 13px/1.5 var(--font-ui); background: var(--surface); color: var(--ink); height: 100vh; display: flex; flex-direction: column; overflow: hidden; }
  .tools { height: 40px; flex: none; display: flex; align-items: center; gap: 8px; padding: 0 8px; }
  .btn { height: 30px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 0; border-radius: var(--radius); background: transparent; color: var(--ink-2); font: inherit; cursor: pointer; flex: none; }
  .btn.icon { width: 30px; }
  .btn:hover { background: var(--surface-2); color: var(--ink); }
  .btn.main { padding: 0 12px; background: var(--ink); color: var(--surface); }
  .btn:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
  .note { margin-left: auto; min-width: 0; display: flex; align-items: center; gap: 6px; color: var(--ink-2); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .note.ai::before { content: ""; width: 8px; height: 8px; flex: none; background: var(--mark); }
  .stage { flex: 1; min-height: 0; padding: 16px; display: flex; align-items: center; justify-content: center; }
  .value { position: relative; isolation: isolate; padding: 0 12px; font: 600 clamp(56px, 20vw, 112px)/1.1 var(--font-num); font-variant-numeric: tabular-nums; }
  .mk::after { content: ""; position: absolute; inset: 8px 0; z-index: -1; background: var(--mark); transform-origin: left; animation: sweep 240ms ease-out, fade 1.6s 1.2s forwards; }
  body.dark .mk::after { inset: auto 0 0 0; height: 2px; }
  @keyframes sweep { from { transform: scaleX(0); } }
  @keyframes fade { to { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .mk::after { animation: none; } }
</style>
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true">
  <symbol id="i-plus" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="M12 5v14"/></symbol>
  <symbol id="i-minus" viewBox="0 0 24 24"><path d="M5 12h14"/></symbol>
</svg>
<div class="tools">
  <button id="inc" class="btn main" title="加一" aria-label="加一"><svg class="ic"><use href="#i-plus"/></svg>加一</button>
  <button id="dec" class="btn icon" title="減一" aria-label="減一"><svg class="ic"><use href="#i-minus"/></svg></button>
  <div id="note" class="note"></div>
</div>
<div class="stage"><div id="count" class="value">0</div></div>
<script>
  let count = 0;
  let noteTimer = 0;
  const el = document.getElementById('count');
  const noteEl = document.getElementById('note');

  function render() {
    el.textContent = String(count);
    mup.updateState('Counter is ' + count, { count });
  }
  function showNote(text) {
    noteEl.textContent = text;
    noteEl.classList.toggle('ai', !!text);
    clearTimeout(noteTimer);
    if (text) noteTimer = setTimeout(() => showNote(''), 4000);
  }
  function markChange() {
    el.classList.remove('mk'); void el.offsetWidth; el.classList.add('mk');
    setTimeout(() => el.classList.remove('mk'), 2800);
  }
  function userChange(next, action) {
    count = next;
    render();
    showNote('');
    mup.notifyInteraction(action, 'User changed the counter to ' + count, { count });
  }
  document.getElementById('inc').addEventListener('click', () => userChange(count + 1, 'increment'));
  document.getElementById('dec').addEventListener('click', () => userChange(count - 1, 'decrement'));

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
    if (source === 'llm') { markChange(); showNote('設為 ' + count); }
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
4. Layout must work from about 230px wide upward: fluid widths, no fixed widths above 230px, body height 100vh with overflow handled inside (scroll the list, not the page).
5. Panels share one browser origin: prefix every localStorage key with the panel id (for example "pomodoro-timer:settings").
6. Write function and property descriptions for a reader with no other context: units, ranges, allowed values (use enum), defaults, what the function returns.
7. Validate arguments inside every handler. On bad input return { content: [{type:"text", text:'Expected {"value": <integer>}, got ...'}], isError: true } that states the expected shape. Never trust args to be present.
8. The panel is sandboxed: alert(), confirm(), prompt(), <form> submission do not work, and do not use window.open. Use inline UI (buttons, inputs with click or Enter handlers) instead.
9. Escape or use textContent for any text that came from args or the user; never build HTML from them with innerHTML.
10. Do not touch window.parent, document.cookie or the host's globals.
11. Make the first view useful: sensible initial content, no empty blank card. Text the user sees (labels, buttons, messages, errors) is in the user's language, Traditional Chinese as written in Taiwan by default (never Simplified); keep ids and function names in ASCII. Text the model reads (manifest descriptions, updateState and notifyInteraction summaries, function results) is English.

## 8. Visual design (the dashboard's design standard, version 3)
Tone: quiet and professional, like a good instrument, not a toy: no emoji, decoration, gradients, glows, blur or shadows. Ask of every element: does the person need it right now to act or to read? If not, remove it or hide it until hover. Yellow (--mark) is only the AI's mark. Copy the example's token block unchanged, set "darkMode": true, toggle body.dark from mup.onReady and mup.onThemeChange, and use only those variables.

### Casing (the frame)
- Near-monochrome: greys, white, ink. Colour only in content that is itself coloured (sectors, series, a board), in the AI's mark, and --bad for a failure.
- Separate by space and tone, never by lines: no borders, hairlines, shadows, stripes or cards inside cards; areas differ by --surface vs --surface-2 and 8 to 16px of space. The dashboard draws the frame and name.
- No chips, badges, count labels, status line, status words or state indicators, and nothing the hero already shows (chips repeating a wheel's labels are noise). Counts, ids, durations and rare buttons are hidden at rest, shown on hover (also :focus-within, always under @media (hover: none), space reserved) or in an inline ellipsis menu (--surface, radius 10px, --float, 32px rows).
- Type: system fonts only. --font-ui 13px/1.5, 12 secondary; --font-num with tabular-nums for readings (score, time, total), never for words. Weights 400 and 600. No letter-spacing or all-caps.
- Icons: a control is a 30x30 icon button as in the example with a Chinese title and aria-label, using only the Lucide icons below in a hidden sprite: <svg class="ic"><use href="#i-name"/></svg>. Never emoji or a sparkle for AI. Radius 6px; nothing pill-shaped.
- Top row: first row, 40px, --surface, no fill, line or panel name. Left: the main action (at most one, styled as .btn.main in the example), then icon buttons, 12px between groups; a word only where the icon alone is a guess. Right: the transient note, then an ellipsis for rare commands.
- Inputs: 30px, --surface-2 fill, no border, focus inset 0 0 0 1px var(--line-strong). Selection: 2px --ink outline or --surface-3 fill, weight 600.
- The transient note: 12px --ink-2, one line, ellipsis, in the top row's right slack. It says what the AI just did behind an 8px --mark square (■ 設為 7), gone after 4s; the user's own actions print nothing. No toasts.
- Empty state, centred: the topic's icon at 28px in --ink-3 (no tile), one line (14px, 600), one example request in quotation marks (12px --ink-2).
- The AI's mark. The handler's second argument is "llm" for model calls: apply the mark only then, never for the user's own actions. A change the AI just made gets a temporary highlighter stroke: copy the example's .mk CSS and markChange() unchanged (never a permanent fill). Where the AI is pointing: a static 2px --mark outline. An element that is itself yellow gets that outline plus a 1px --ink line outside it.

### Content (the working area: wheel, chart, board, grid, big reading)
- One hero. Decide what the person looks at (the wheel, the chart, the grid, the result) and give it the stage: .stage is flex:1; min-height:0; 16px padding; the hero fills it, centred. A graphic is an <svg viewBox> with width:100%; height:100%. An add field goes in the top row (30px, flex:1, max-width 240px). Items the hero labels get no list, key or chips: remove one with an x that shows on hover or selection, or from a list inside an ellipsis menu. A list the hero does not show (tasks, notes) is rows without dividers, scrolling inside, with a hover-only remove button.
- Colour carries content. Different things (sectors, series, tags) use --c1 to --c8 in order, adjacent ones differ, 2px --surface gap between neighbours. Text on --c1..--c4 is #FFFFFF, on --c5..--c8 --ink, weight 600. Beyond eight, group; never invent colours or use yellow. The bars of ONE series are all --c1; gridlines --line. Never colour alone: add a label, value or position.
- Labels in a graphic are 13px or more at the smallest size (size SVG text in viewBox units). The hero reading: 28 to 40px weight 600 for words, 48 to 96px --font-num for numbers, with clamp() and vw.
- Reveal the result large, beside or below the hero. The chosen element gets a 2px --ink outline drawn on top of its neighbours, not under them, and a slight enlargement; never lower the opacity of anything with text. If source is "llm", the result gets the AI's mark and the top row its note.
- Motion answers an action and nothing else. A spin, count-up or fill 0.6 to 4s with ease-out (cubic-bezier(.2,.7,.1,1)): decide the outcome first, animate to it, finish the function call when the animation ends (at most about 4.5s), return the outcome in the result text and data; disable the trigger meanwhile. If matchMedia('(prefers-reduced-motion: reduce)').matches, jump to the end. No idle, bounce or entrance animation.
- Good from 260px to full width and from 300px tall: the hero scales with its stage (never a fixed size above 230px), nothing overflows horizontally, lists scroll inside. Never declare a top-level name that exists on window (top, name, status, parent, length, event). 16px around the stage, 12px between groups, 8px inside.

### Icons (Lucide, inner markup for <symbol viewBox="0 0 24 24">; plus and minus are in the example; use the nearest of these, never draw your own)
x: <path d="M18 6 6 18"/><path d="m6 6 12 12"/>
trash-2: <path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
play: <path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>
ellipsis: <circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>

## 9. Workflow
1. Call create_panel with { id, html }. The host checks: manifest JSON, required fields, script syntax, declared vs registered functions, external references. It then loads the panel and watches about a second for runtime errors.
2. If it returns errors, fix exactly what they list and call create_panel again with the same id (it replaces the panel).
3. On success the panel's functions are available as tools on your next step: call one to demonstrate it, then tell the user briefly what you built.
4. To change a panel you made, call read_panel_source, edit that HTML, and call create_panel with the same id.
`;
}
