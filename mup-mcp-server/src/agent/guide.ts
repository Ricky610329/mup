// The authoring guide returned by get_panel_authoring_guide, and the minimal example it contains.
// The SDK facts below come from ui/mup-sdk.js and ui/app.js (setupMupIframe); keep them in sync with those files.
// Section 8 is docs/DESIGN.md (version 2) in compact form, plus guidance for designing a panel's content.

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
    --paper:#EEF0EE; --surface:#FFFFFF; --surface-2:#F6F7F6; --ink:#17202C; --ink-2:#4B5563; --ink-3:#8B94A1; --line:#DADEE2; --line-strong:#AEB6C0;
    --mark:#FFD84A; --mark-ink:#6B5200; --ok:#2F7D5C; --ok-tint:#E4F1EB; --warn:#A9650F; --warn-tint:#F6ECDD; --bad:#BE3B30; --bad-tint:#F7E4E2;
    --radius:6px; --radius-case:10px; --float:0 10px 28px rgba(15,23,32,.16);
    --fam-doc:#2C6E9B; --fam-doc-tint:#E2EDF4; --fam-plan:#1F7A74; --fam-plan-tint:#DFEFED; --fam-sound:#C2552B; --fam-sound-tint:#F7E7DF; --fam-play:#A23E6A; --fam-play-tint:#F4E3EA;
    --c1:#2C6E9B; --c2:#C2552B; --c3:#1F7A74; --c4:#A23E6A; --c5:#7FB4DA; --c6:#E89470; --c7:#6CC2BA; --c8:#DC8AAE;
    --font-ui:"Segoe UI Variable Text","Segoe UI",-apple-system,"PingFang TC","Microsoft JhengHei UI","Microsoft JhengHei","Noto Sans TC",sans-serif;
    --font-num:"Bahnschrift","DIN Alternate","Segoe UI Variable Display","Segoe UI",-apple-system,sans-serif;
  }
  body.dark {
    --paper:#0F1318; --surface:#1A2028; --surface-2:#212833; --ink:#E9EDF2; --ink-2:#A8B1BD; --ink-3:#6E7886; --line:#2C3440; --line-strong:#46505E;
    --mark-ink:#FFE9A0; --ok:#58B58D; --ok-tint:#1D3A30; --warn:#E0A04A; --warn-tint:#3A2E1B; --bad:#EB6B5E; --bad-tint:#3D2422; --float:0 10px 28px rgba(0,0,0,.5);
    --fam-doc:#7FB4DA; --fam-doc-tint:#1D2F3D; --fam-plan:#6CC2BA; --fam-plan-tint:#1A3432; --fam-sound:#E89470; --fam-sound-tint:#3B261D; --fam-play:#DC8AAE; --fam-play-tint:#3A2230;
  }
  * { box-sizing: border-box; margin: 0; }
  .ic { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; flex: none; }
  body { font: 13px/1.5 var(--font-ui); background: var(--surface); color: var(--ink); height: 100vh; display: flex; flex-direction: column; overflow: hidden; }
  .tools { height: 40px; flex: none; display: flex; align-items: center; gap: 8px; padding: 0 8px; background: var(--surface-2); border-bottom: 1px solid var(--line); }
  .btn { height: 30px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 0; border-radius: var(--radius); background: transparent; color: var(--ink-2); font: inherit; cursor: pointer; flex: none; }
  .btn.icon { width: 30px; }
  .btn:hover { background: color-mix(in srgb, var(--line) 60%, transparent); color: var(--ink); }
  .btn.main { padding: 0 12px; background: var(--ink); color: var(--surface); }
  .btn.main:hover { opacity: .88; }
  .btn:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
  .stage { flex: 1; min-height: 0; padding: 16px; display: flex; align-items: center; justify-content: center; }
  .value { position: relative; isolation: isolate; padding: 0 12px; font: 600 clamp(56px, 20vw, 112px)/1.1 var(--font-num); font-variant-numeric: tabular-nums; }
  .status { height: 26px; flex: none; padding: 0 12px; display: flex; align-items: center; gap: 6px; color: var(--ink-2); font-size: 12px; border-top: 1px solid var(--line); }
  .sq { width: 8px; height: 8px; background: var(--mark); }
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
  <symbol id="i-rotate-ccw" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></symbol>
</svg>
<div class="tools">
  <button id="inc" class="btn main" title="加一" aria-label="加一"><svg class="ic"><use href="#i-plus"/></svg>加一</button>
  <button id="dec" class="btn icon" title="減一" aria-label="減一"><svg class="ic"><use href="#i-minus"/></svg></button>
  <button id="zero" class="btn icon" title="歸零" aria-label="歸零"><svg class="ic"><use href="#i-rotate-ccw"/></svg></button>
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
  function userChange(next, action) {
    count = next;
    render();
    status('目前為 ' + count, false);
    mup.notifyInteraction(action, 'User changed the counter to ' + count, { count });
  }
  document.getElementById('inc').addEventListener('click', () => userChange(count + 1, 'increment'));
  document.getElementById('dec').addEventListener('click', () => userChange(count - 1, 'decrement'));
  document.getElementById('zero').addEventListener('click', () => userChange(0, 'reset'));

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
4. Layout must work from about 230px wide upward: fluid widths, no fixed widths above 230px, body height 100vh with overflow handled inside (scroll the list, not the page).
5. Panels share one browser origin: prefix every localStorage key with the panel id (for example "pomodoro-timer:settings").
6. Write function and property descriptions for a reader with no other context: units, ranges, allowed values (use enum), defaults, what the function returns.
7. Validate arguments inside every handler. On bad input return { content: [{type:"text", text:'Expected {"value": <integer>}, got ...'}], isError: true } that states the expected shape. Never trust args to be present.
8. The panel is sandboxed: alert(), confirm(), prompt(), <form> submission do not work, and do not use window.open. Use inline UI (buttons, inputs with click or Enter handlers) instead.
9. Escape or use textContent for any text that came from args or the user; never build HTML from them with innerHTML.
10. Do not touch window.parent, document.cookie or the host's globals.
11. Make the first view useful: sensible initial content, no empty blank card. Text the user sees (labels, buttons, messages, errors) is in the user's language, Traditional Chinese as written in Taiwan by default (never Simplified); keep ids and function names in ASCII. Text the model reads (manifest descriptions, updateState and notifyInteraction summaries, function results) is English.

## 8. Visual design (the dashboard's design standard, version 2)
Tone: restrained and precise, clear and well proportioned. No emoji, cartoon styling, gradients, glows, blur or decoration. What the person does is ink; what the AI does is the highlighter (--mark, yellow, used for nothing else). Copy the token block of the example (:root and body.dark) unchanged, set "darkMode": true, toggle body.dark from mup.onReady and mup.onThemeChange, and use only those variables.

### Chrome (the frame)
- Type: system fonts only (--font-ui; --font-num with font-variant-numeric: tabular-nums for readings: digits, scores, percentages, counts, never for words). 13px/1.5 base, 12 secondary, 15 titles, content sizes free. Weights 400 and 600. No letter-spacing, no all-caps.
- Shape: radius 6px (--radius) on controls and chips, 10px (--radius-case) on menus and dialogs; nothing pill-shaped. The dashboard draws the panel's card and shadow, so use none; only inline menus and dialogs get --float. No cards inside cards, no coloured stripe down a row. 4px grid.
- Icons first: a control is an icon button with a Chinese title and aria-label. Use the icon set below (Lucide, 24 viewBox), pasted once into a hidden sprite and drawn with <svg class="ic"><use href="#i-name"/></svg> (.ic as in the example; works in JS-built markup too). Paste only those you use. Never emoji or text glyphs as icons; no sparkle for AI.
- Tool row: first row, 40px, --surface-2, bottom hairline, 8px gaps, left-aligned, no panel name (the dashboard shows it). It starts with the main action (at most one: .btn.main, --ink background, --surface icon and word, 30px high, padding 0 12px). Then 30x30 icon buttons (--ink-2, no border, hover fill) in groups with a 1px --line-strong hairline between groups; modes as a joined group, the active button on --ink. A word beside an icon only where the icon alone is a guess; at most three buttons per row carry one.
- Chips: radius 6px, 12px text: an icon plus at most two characters on a status tint (circle-check 完成 on --ok-tint, circle-alert 失敗 on --bad-tint).
- Selection: 2px --ink outline, or --surface-2 fill with weight 600. Focus: 2px --ink outline, 2px offset. Inputs: 30px high, 1px --line border, focus border --ink. Progress bars: 6px, --line track, --ink fill.
- Status line: bottom, 26px, 12px --ink-2, top hairline: small icons with numbers or a phrase of two to six characters, never a sentence; it also shows the last AI action. No toasts; build menus and dialogs inline.
- Empty state, centred in the body: 72px tile (radius 10px, background --fam-X-tint) holding the topic's icon at 40px in --fam-X (stroke-width 1.5), one line of at most 16 characters (15px, 600), then one or two example requests in quotation marks (「幫我出五題台灣地理選擇題」, 12px --ink-2). Pick X by topic: doc (text, knowledge), plan (time, tracking, lists), sound, play (games, creative, random).
- The AI's mark (the ONLY use of --mark). The handler's second argument is "llm" for model calls: apply the mark only then, never for the user's own actions. A change the AI just made: the element gets a highlighter stroke (temporary, never a permanent yellow fill; a lasting highlight such as the top bar uses the --ink outline); light mode: background sweeps to --mark from left to right in 240ms, holds, then fades over 1.6s starting 1.2s after it appeared; dark mode: the same timing on an inset bottom edge or outline, never a fill behind text; reduced motion: no sweep, remove after 2.8s. Where the AI is looking or pointing: a static 2px --mark outline until the next action. A note of what it did: the status line shows a small --mark square before it (■ 新增第 3 頁), replaced by the normal status after 4s. An element that is itself yellow gets the outline form with a 1px --ink line outside it.
- Do not use: web fonts, a small label above every heading, pill badges or buttons, hover or entrance animation on rows, icons from other sets or drawn by hand.

### Content (the working area: wheel, chart, board, grid, big reading)
- One hero. Decide what the person looks at (the wheel, the chart, the grid, the result) and give it the stage: .stage is flex:1; min-height:0 with 16px padding, and the hero fills it, centred: a graphic (wheel, chart, board) is an <svg viewBox> with width:100%; height:100%. Tabular content (a weekly grid, a list) keeps comfortable cells (rows 40 to 64px, columns of equal width, never stretched tall) and uses the width. It is never a small widget in one corner of empty space. Inputs and lists go in the tool row or in one compact strip under the stage (at most two rows, scrolling inside).
- Colour carries content, sparingly. Items that are different things (sectors, habits, series, tags) use --c1 to --c8 in that order: the four family hues (blue, rust, teal, plum), then their lighter versions; adjacent items always differ, with a 2px --surface gap or stroke between neighbours. Text on --c1..--c4 is #FFFFFF, on --c5..--c8 is --ink, weight 600. Beyond eight categories group them, never invent colours; never yellow. The bars or points of ONE series are all --c1, with --line for gridlines. --ok/--warn/--bad only mean status. Colour never carries meaning alone: add a label, a value or a position.
- Type in content: labels inside a graphic must render at 13px or more at the smallest size (SVG text scales with its viewBox, so size it in viewBox units; shorten long labels with an ellipsis rather than shrinking them). The hero reading, such as a drawn option or a total, is 28 to 40px weight 600 for words, 48 to 96px --font-num for numbers, sized with clamp() and vw so it shrinks gracefully, with a 12px --ink-2 caption under it.
- Reveal the result. State the answer in large type next to or below the hero. The chosen or selected element gets a 2px --ink outline (and a slight enlargement); never lower the opacity of anything that carries text, because labels lose contrast. If the model triggered it (source "llm"), the readout gets the AI's mark and the status line its note.
- Motion answers an action and nothing else. Hover and toggles 120 to 200ms. A spin, count-up or fill 0.6 to 4s with ease-out (cubic-bezier(.2,.7,.1,1)): decide the outcome first, animate to it, and finish the function call when the animation ends (at most about 4.5s), returning the outcome in the result text and data. Disable the trigger while it runs. If matchMedia('(prefers-reduced-motion: reduce)').matches, jump to the end state. No idle, bounce or entrance animation.
- Spacing: 16px around the stage, 12px between groups, 8px inside a group. It must be good from 260px to full width and from 300px tall. The hero scales with its stage (never a fixed size above 230px), the tool row keeps icons and hides button words below 340px (@media (max-width: 340px)), nothing overflows horizontally, and lists scroll inside their own area.
- Identity: the dashboard draws the title-bar tile itself (a panel made on the spot gets the puzzle icon on a neutral tile) and the manifest has no field for it, so add none. The panel's family hue (--fam-X) appears only in its empty state.

### Icons (Lucide; inner markup for <symbol viewBox="0 0 24 24">)
plus: <path d="M5 12h14"/><path d="M12 5v14"/>
minus: <path d="M5 12h14"/>
x: <path d="M18 6 6 18"/><path d="m6 6 12 12"/>
check: <path d="M20 6 9 17l-5-5"/>
trash-2: <path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
play: <path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>
pause: <rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>
rotate-ccw: <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>
shuffle: <path d="m18 14 4 4-4 4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22"/><path d="M2 6h1.972a4 4 0 0 1 3.6 2.2"/><path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45"/>
undo-2: <path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>
pencil: <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>
download: <path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>
search: <path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>
chart-column: <path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>
circle-check: <circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>
circle-alert: <circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>
chevron-left: <path d="m15 18-6-6 6-6"/>
chevron-right: <path d="m9 18 6-6-6-6"/>
ellipsis: <circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>

## 9. Workflow
1. Call create_panel with { id, html }. The host checks: manifest JSON, required fields, script syntax, declared vs registered functions, external references. It then loads the panel and watches about a second for runtime errors.
2. If it returns errors, fix exactly what they list and call create_panel again with the same id (it replaces the panel).
3. On success the panel's functions are available as tools on your next step: call one to demonstrate it, then tell the user briefly what you built.
4. To change a panel you made, call read_panel_source, edit that HTML, and call create_panel with the same id.
`;
}
