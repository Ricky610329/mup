# mup-mini-mcp-server

Scaffolding-style MCP server for iterative development of a single MUP. Loads one `.html` MUP, serves it full-screen in your browser, hot-reloads on file changes, and pipes every user interaction back to Claude through the MCP `claude/channel` extension.

It is intentionally minimal: no catalog, no grid, no workspace, no pipelines, no convenience tools. Just the plumbing you need to iterate on one MUP with an LLM in the loop.

## Install

Requires Node.js 22.13 or newer.

```bash
npm install -g mup-mini-mcp-server
# or
npx mup-mini-mcp-server ./path/to/mup.html
```

## Claude Code setup

Register the server:

```bash
claude mcp add --transport stdio --scope user mup-mini -- \
  npx mup-mini-mcp-server ./path/to/mup.html
```

### Real-time channel events (the dev flag)

The MUP pushes interactions back to the agent through `notifications/claude/channel` —
an experimental mechanism that Claude Code only honors when started with:

```bash
claude --dangerously-load-development-channels server:mup-mini
```

**Without this flag, channel events are silently dropped on the client side.**
The agent can still call MUP functions, but it won't see what the user does
in the MUP.

You need the flag when the agent must react to user actions:

- Games where the agent responds to user moves (chess, go, cards, board games)
- Chat or voice assistants embedded in the MUP
- Drawing or editing copilots that react to user strokes
- Any "user does X, agent does Y in response" pattern

You can skip the flag for one-shot rendering:

- "Generate a pixel art of X" (agent draws, user views)
- "Make slides about Y" (agent builds, user reviews)
- "Show me a flowchart of Z" (agent creates, user observes)

If the agent does not react to clicks, check `/mcp` for a connected server and confirm that channels are enabled. For this custom server, restart with the development flag above. Organization channel policy can still block it. See the [official channels reference](https://code.claude.com/docs/en/channels-reference).

> The server's MCP `instructions` field also tells the agent about this
> requirement, so it should proactively warn you when you describe a real-time
> use case without the flag enabled.

## Design scope

> **mup-mini is the MUP protocol's faithful implementation in the "single MUP" case.**
>
> It is **not** a slimmed-down `mup-mcp-server`. It is a different host that intentionally does not implement any platform extensions. The MUP protocol itself is one spec, one SDK — what differs is which host you run a MUP on.

### Host assumptions

- Browser host (Chrome / Safari / Firefox / Chromium-based)
- A sandboxed, same-origin iframe for trusted MUPs; same-origin access is retained for browser storage and media APIs
- JSON-RPC 2.0 over `MessageChannel` between the host shell and the iframe-loaded MUP

### What mup-mini implements (the protocol core)

| SDK method | Behavior on mup-mini |
|---|---|
| `mup.registerFunction(name, handler)` | Register a function the agent can call |
| `mup.onReady(cb)` / `mup.onThemeChange(cb)` | Lifecycle callbacks (theme is hardcoded `"light"`) |
| `mup.notifyInteraction(action, summary, data?)` | Pushed to agent as `<channel action="<action>">summary</channel>` |
| `mup.updateState(summary, data?)` | Pushed to agent as `<channel action="state">summary</channel>` |
| `mup.emitEvent(event, data?)` | Pushed to agent as `<channel action="event:<event>">event</channel>` |
| Manifest parsing | Required fields, function declarations, no platform-extension fields |
| Hot reload | File watcher → re-bundle → rebuild iframe |

All three notification methods share a per-MUP 500 ms debounce. If the manifest declares a function named `sendMessage` or `speak`, the channel push automatically adds `reply_function` / `reply_mup_id` meta so the agent knows how to reply through the MUP.

### What mup-mini deliberately does NOT implement

| Feature | Why not |
|---|---|
| `mup.system(*)` — `readFile`, `writeFile`, `deleteFile`, `scanDirectory`, etc. | Platform extension. The agent has filesystem tools through its own harness; pass data to the MUP via `functionArgs` instead. |
| `mup.registerWorkspace` / `.mup/<mupId>/` dedicated dirs | Platform extension. |
| HTTP `/ws-file?path=` endpoint for iframe-side asset loading | Platform extension. |
| Multi-MUP catalog / grid / pipes / scheduler / multi-instance | Out of scope — mup-mini is single-MUP. |
| The built-in system MUP (mup-chat) | If you need a chat UI, build it as your own MUP. The voice MUP in `mups/` (`voice.html`, 語音對話) is an ordinary MUP and can be loaded on its own. |
| Permission relay (forwarding MCP tool prompts to the browser) | Browser handles its own permission prompts natively. |
| Workspace persistence across sessions | No state to persist. |
| Polling / `checkInteractions` tool | Channel push is the only event path (see flag requirement above). |
| `--enable=...` / capability system / runtime permission tools | No platform extensions to toggle. |

### Which MUPs are mup-mini-friendly?

A MUP runs on mup-mini if it uses only:

1. The protocol-core SDK methods listed above
2. Browser-native APIs (`fetch`, `getUserMedia`, `localStorage`, `navigator.clipboard`, drag-and-drop, `FileReader`, etc.)

A MUP needs `mup-mcp-server` (the dashboard host) if it relies on:

- `mup.system(*)` for filesystem I/O
- `registerWorkspace` for dedicated storage
- Communication with other MUPs

In this repo's `mups/` folder:

- **mup-mini-friendly**: `notes` (便利貼), `timer` (計時器), `pixel-art` (像素畫板), `chord-pad` (和弦鍵盤), `sound-pad` (鼓機), `progress` (進度追蹤), `voice` (語音對話), `diagram` (流程圖), `star-map` (星圖), `chess` (西洋棋)
- **dashboard-only**: `pdf-reader` (PDF 閱讀器), `markdown` (筆記), `slides` (簡報); they use `mup.system` for file I/O

`voice` also calls `mup.system` to ask the host for an OpenAI speech service (only the standalone agent offers one); where the host has none, as on mup-mini, it falls back to the browser's built-in speech.

A manifest's `notifications.immediate` makes no difference here: mup-mini delivers every reported interaction through the channel.

## Browser permissions

The iframe is created with:

```
allow="microphone; camera; clipboard-read; clipboard-write"
```

The browser itself shows the actual permission dialog the first time a MUP calls `getUserMedia()` / `navigator.clipboard.*` / etc. mup-mini does not gate, mediate, or persist these grants — that's the browser's job.

To restrict what the iframe can request, edit the `allow` attribute in `ui/index.html`. There is no CLI flag for this; mup-mini is a dev tool, not a runtime permission system.

The HTTP/WebSocket listener binds to `127.0.0.1` and rejects unrelated browser origins. The iframe's same-origin setting means it is not a security boundary for untrusted HTML. Load MUPs you trust.

## Development

From this package directory, run `npm ci` then `npm test`. Tests rebuild TypeScript first. From the repository root, `npm run setup` and `npm test` cover both hosts.

## Comparison vs `mup-mcp-server`

| | `mup-mcp-server` | `mup-mini-mcp-server` |
|---|---|---|
| Role | Platform showcasing MUP collaboration features | Protocol-core host for a single MUP |
| MUPs loaded | Many (catalog + grid + chat coexistence) | Exactly one |
| Platform extensions (`mup.system(*)`, workspace, etc.) | Implemented | **Not implemented** |
| Tools | `mup` with many actions | `mup` (call function) + `load` (switch target) |
| UI | Dashboard with chat, MUP library drawer, tiled MUPs | Full-screen iframe, no chrome |
| Use case | Daily-driver assistant, multi-tool workflows | Build / iterate on one agentic app's UI |

## Workflow

Edit the `.html` file → the watcher detects the change, re-bundles, and pushes a fresh copy to the browser iframe → the user clicks / types → the MUP calls `mup.notifyInteraction(...)` (or `updateState` / `emitEvent`) → a `<channel>` event arrives at the agent → the agent calls the `mup` tool to react → loop.

## CLI

```
mup-mini [mup-file.html | mup-directory/]
  --port <port>     UI port (default 3210)
  --no-open         Do not auto-open the browser
  -h, --help        Show help
```

The target is optional. If omitted, the server starts empty; Claude can load a MUP at runtime with the `load` tool. If you pass a directory, the server treats `<dir>/index.html` as the entry point and bundles local `<link>` / `<script>` references on every reload.

## Tools

- **`mup`** — call a function on the currently focused MUP. Schema: `{ functionName: string, functionArgs?: object }`. The tool description is rebuilt from the manifest on every hot reload, so it always reflects the current function list.
- **`load`** — switch the focused MUP at runtime. Schema: `{ path: string }`. Replaces the current MUP, repoints the file watcher, and updates the browser. Lets you (or Claude) jump between MUPs without editing config or restarting.

## License

MIT
