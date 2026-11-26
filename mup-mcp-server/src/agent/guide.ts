// The authoring guide returned by get_panel_authoring_guide, and the minimal example it contains.
// The SDK facts below come from ui/mup-sdk.js and ui/app.js (setupMupIframe); keep them in sync with those files.

/** A complete, valid panel. Also used by the fake provider, and a test keeps it passing validation. */
export function minimalExample(id = "counter"): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Counter</title>
<script type="application/mup-manifest">
{
  "id": "${id}",
  "name": "Counter",
  "description": "A counter. The user changes it with the + and - buttons; the model can read it or set it to an exact number. Both act on the same value.",
  "darkMode": true,
  "grid": { "minWidth": 1, "minHeight": 1 },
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
  :root { --bg:#FFFFFF; --subtle:#F8FAFC; --border:#E2E8F0; --text:#0F172A; --muted:#475569; --accent:#2563EB; --accent-soft:#DBEAFE; }
  body.dark { --bg:#0F172A; --subtle:#1E293B; --border:#334155; --text:#F1F5F9; --muted:#94A3B8; --accent:#60A5FA; --accent-soft:#1E3A5F; }
  * { box-sizing: border-box; margin: 0; }
  body { font: 13px/1.5 Inter, "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif; background: var(--bg); color: var(--text); height: 100vh; display: flex; align-items: center; justify-content: center; padding: 12px; }
  .card { width: 100%; max-width: 320px; background: var(--subtle); border: 1px solid var(--border); border-radius: 12px; padding: 16px; display: flex; flex-direction: column; align-items: center; gap: 12px; }
  .value { font-size: 40px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .label { color: var(--muted); }
  .row { display: flex; gap: 8px; }
  button { width: 40px; height: 40px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--accent); cursor: pointer; display: grid; place-items: center; }
  button:hover { background: var(--accent-soft); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
</style>
</head>
<body>
<div class="card">
  <div class="label">Count</div>
  <div id="count" class="value">0</div>
  <div class="row">
    <button id="dec" aria-label="Decrease"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 8h10"/></svg></button>
    <button id="inc" aria-label="Increase"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 8h10M8 3v10"/></svg></button>
  </div>
</div>
<script>
  let count = 0;
  const el = document.getElementById('count');

  function render() {
    el.textContent = String(count);
    mup.updateState('Counter is ' + count, { count });
  }
  function userChange(delta) {
    count += delta;
    render();
    mup.notifyInteraction(delta > 0 ? 'increment' : 'decrement', 'User changed the counter to ' + count, { count });
  }
  document.getElementById('inc').addEventListener('click', () => userChange(1));
  document.getElementById('dec').addEventListener('click', () => userChange(-1));

  mup.registerFunction('getCount', async () => ({
    content: [{ type: 'text', text: 'Counter is ' + count }, { type: 'data', data: { count } }],
    isError: false
  }));
  mup.registerFunction('setCount', async (args) => {
    if (!args || !Number.isInteger(args.value)) {
      return { content: [{ type: 'text', text: 'Expected {"value": <integer>}, got ' + JSON.stringify(args) }], isError: true };
    }
    count = args.value;
    render();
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
A panel (a "MUP") is ONE self-contained .html file shown in the user's dashboard. It has (a) a JSON manifest that declares functions with JSON Schema, (b) a UI the user clicks, and (c) the implementations of those functions, registered with mup.registerFunction. You and the user call the SAME functions and see the same state. Nothing runs on a server: you write the tool and its UI together in one file, and it works as soon as create_panel succeeds. Each declared function becomes a tool for you named <panelId>__<functionName>.

## 2. The manifest
Put exactly one <script type="application/mup-manifest"> containing a JSON object in the <head>. It must be STRICT JSON: double quotes, no comments, no trailing commas.
- id (required here): the same slug you pass to create_panel.
- name (required): short display name.
- description (required): what the panel does and when to use it. A model reads this to decide; be specific.
- functions: array. Each needs name (letters, digits, underscore, starting with a letter), description (what it does, when to call it, what it returns), inputSchema (JSON Schema, "type":"object", describe every property, list "required").
- darkMode: true if the panel supports body.dark (see Visual baseline). Theme changes are only pushed to panels that set it.
- grid: optional {"minWidth":1,"minHeight":1} (integers; both required if grid is present). It is only a hint: every panel starts in a 1x1 cell (about 260x260 px) and the user can resize it.
- notifications: leave it out (default: the model is told about interactions between its steps).

## 3. The mup SDK
The global \`mup\` is injected for you. These are ALL the members you should use:
- mup.registerFunction(name, handler): handler(args, source) may be async and returns a result (section 4). source is "llm" for model calls.
- mup.onReady(cb): cb(params) runs once after initialisation; params.theme is "light" or "dark". Only ONE callback is kept: a second call replaces the first.
- mup.onThemeChange(cb): cb(theme) runs immediately with the current theme and again when the user switches theme (only if darkMode is true). Also single-callback. mup.theme holds the current value.
- mup.updateState(summary, data?): tell the model the current state (short summary string + small JSON). Call after every state change; it may be throttled.
- mup.notifyInteraction(action, summary, data?): tell the model what the USER just did. action is a machine id ("add_task"), summary is a plain sentence ("User added task 'Buy milk'").
- mup.emitEvent(name, data?), mup.system(...), mup.readFile / writeFile and the other file helpers exist but need host permissions; do not use them in generated panels.

## 4. Function result format
Every handler returns { content: [...], isError: boolean }. Items: { type: "text", text } (always include one), { type: "data", data: <JSON> } for structured values. Anything else (a bare string, undefined) reaches the model as an empty result ("No result" or "(no output)"). If a handler throws, the model only gets the error message, so prefer returning isError: true with a clear message.

## 5. Lifecycle and shared state
- Call mup.registerFunction synchronously at the top level of a script, with a literal name string, once per declared function. Late or computed registration is not detected by create_panel.
- Use mup.onReady for first rendering and the first updateState; the file's top level may build the DOM too.
- Keep ONE state object. Both the UI handlers and the registered functions change it through the same code, then re-render and call updateState.
- Call mup.notifyInteraction for every meaningful USER action (add, delete, toggle, drag, choose, submit). Without it the model cannot see what the user did. Do not call it from inside a function the model invoked.
- Functions can be called at any time, including while the UI is busy: make them tolerant and idempotent where possible.

## 6. Minimal complete example
\`\`\`html
${minimalExample("counter")}\`\`\`

## 7. Rules
1. One file, classic scripts only. Do NOT include a <script src="mup-sdk.js"> tag (or any <script src>): the mup global is injected. No type="module". Put your <script> at the END of <body>, after the markup: the mup global is injected just before </head>, so a script in <head> that touches mup fails with "mup is not defined".
2. No external resources: no CDN scripts, web fonts, remote images, remote CSS, no fetch/WebSocket to http(s) URLs. Panels must work offline. Use inline SVG for icons and CSS for everything else; images only as data: URIs.
3. The manifest must be strict JSON and every declared function must be registered with mup.registerFunction("name", ...), and every registered name must be declared. create_panel rejects mismatches in both directions.
4. Layout must work from 260x260 px upward: fluid widths, no fixed widths above 240px, body height 100vh with overflow handled inside (scroll the list, not the page), controls at least 32px high. It must not rely on a large window.
5. Panels share one browser origin: prefix every localStorage key with the panel id (for example "pomodoro-timer:settings"). Prefer keeping state in memory and reporting it with updateState.
6. Write function and property descriptions carefully: another model call reads them with no other context. State units, ranges, allowed values (use enum), defaults and what the function returns.
7. Validate arguments inside every handler. On bad input return { content: [{type:"text", text:'Expected {"value": <integer>}, got ...'}], isError: true } that states the expected shape. Never trust args to be present.
8. The panel is sandboxed: alert(), confirm(), prompt(), <form> submission do not work, and do not use window.open. Use inline UI (buttons, inputs with click or Enter handlers) instead.
9. Escape or use textContent for any text that came from args or the user; never build HTML from them with innerHTML.
10. Do not touch window.parent, document.cookie, or the host's globals. Do not start timers that run forever without need.
11. Make the first view useful: sensible initial content, no empty blank card. Write UI text in the language the user is using; keep ids and function names in ASCII.

## 8. Visual baseline (match the built-in panels)
- Font stack: Inter, "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif; 13px base size.
- Light tokens: background #FFFFFF, subtle background #F8FAFC, border #E2E8F0, text #0F172A, secondary text #475569, accent #2563EB, accent soft #DBEAFE.
- Dark theme: define the same CSS variables under body.dark: background #0F172A, subtle #1E293B, border #334155, text #F1F5F9, accent #60A5FA (suggested: secondary text #94A3B8, accent soft #1E3A5F). Toggle it with document.body.classList.toggle('dark', theme === 'dark') from mup.onReady(({theme}) => ...) and mup.onThemeChange(theme => ...), and set "darkMode": true in the manifest.
- Shape: 8px radius for controls (buttons, inputs), 12px for cards. Spacing in multiples of 4px. Icons as inline SVG using currentColor. Visible :focus-visible outlines. Use CSS variables, not hard-coded colours.

## 9. Workflow
1. Call create_panel with { id, html }. The host checks: manifest JSON, required fields, script syntax, declared vs registered functions, external references. It then loads the panel and watches about a second for runtime errors.
2. If it returns errors, fix exactly what they list and call create_panel again with the same id (it replaces the panel). Do not rewrite everything.
3. On success the panel's functions are available as tools on your next step: call one to demonstrate it, then tell the user briefly what you built.
4. To change a panel you made, call read_panel_source, edit that HTML, and call create_panel with the same id.
`;
}
