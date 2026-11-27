# MUP Setup Guide for Claude Code

This guide is for Claude Code to set up MUP automatically. If you are Claude Code and a user asks you to "install MUP" or "set up MUP", follow these steps:

Requires Node.js 22.13 or newer. For developing the servers, run `npm run setup` and `npm test` from the repository root.

This guide registers the MCP server (`mup-mcp-server`) with Claude Code. To use MUPs without Claude Code or any other MCP client, the repository also has a standalone agent: see "Standalone agent" in `README.md` (`npm run setup`, fill in `.env`, `npm run agent`).

## Steps

1. Clone the repo (if not already cloned):
```bash
git clone https://github.com/Ricky610329/mup.git
cd mup
```

2. Install and build the MCP server (`npm ci` also builds it, through the package's `prepare` script, so `dist/index.js` exists afterwards):
```bash
cd mup-mcp-server
npm ci
```

3. Register as MCP server:
```bash
claude mcp add --transport stdio --scope user mup -- node /absolute/path/to/mup-mcp-server/dist/index.js --mups-dir /absolute/path/to/mup/mups
```

**Important:** Use absolute paths, not relative ones.

4. Tell the user to restart Claude Code (start a new conversation).

## After Setup

Once connected, Claude Code has access to a single `mup` tool that handles everything:

- Call MUP functions: `{ "mupId": "mup-chess", "functionName": "move", "functionArgs": { "move": "e2e4" } }`
- Check user interactions: `{ "action": "checkInteractions" }`
- List available MUPs: `{ "action": "list" }`
- See a MUP's functions before calling them: `{ "action": "detail", "mupId": "mup-timer" }`
- View call history: `{ "action": "history" }`
- Open another instance of a MUP that allows several (`multiInstance` in its manifest; none of the MUPs in `mups/` does): `{ "action": "new-instance", "mupId": "..." }`
- Manage data pipes: `{ "action": "pipe", "subAction": "create", ... }`
- Set notification level: `{ "action": "setNotificationLevel", "mupId": "...", "level": "immediate" }`
- Set layout: `{ "action": "setLayout", "layout": [{ "id": "mup-chat", "x": 0, "y": 0, "w": 1, "h": 1 }] }`

MUPs are auto-activated on first use — no need to activate manually.

## Available MUPs

Built-in (no file needed):

| MUP ID | Name | What it does |
|--------|------|-------------|
| mup-chat | Chat | Built-in chat widget (always available) |

MUPs in `mups/` (the names are what the dashboard shows, in Traditional Chinese):

| MUP ID | Name | What it does |
|--------|------|-------------|
| mup-slides | 簡報 | Slide-deck editor: themes, charts, tables, speaker notes, presentation mode, HTML export |
| mup-pdf-reader | PDF 閱讀器 | PDF viewer: page text, search, region selection and capture |
| mup-markdown | 筆記 | Markdown notes with preview and annotations |
| mup-notes | 便利貼 | Sticky-note board with colours and named groups |
| mup-progress | 進度追蹤 | Step tracker with status, progress and an overall bar |
| mup-timer | 計時器 | Styleable countdown timer; its end is reported at once |
| mup-diagram | 流程圖 | Auto-laid-out node-and-edge diagrams |
| mup-voice | 語音對話 | Voice channel: speech recognition and speech synthesis |
| mup-sound-pad | 鼓機 | 16-pad drum machine and step sequencer |
| mup-chord-pad | 和弦鍵盤 | Chord and melody instrument with a three-octave keyboard |
| mup-chess | 西洋棋 | Chess with the full rules; the person's moves are reported to the LLM |
| mup-pixel-art | 像素畫板 | Pixel canvas with shapes, patterns and PNG export |
| mup-star-map | 星圖 | Planetarium for a place and time (stars, constellations, ecliptic; no Moon or planets) |

Archived examples in `archive/examples/` (tracked historical examples):

| Category | Examples |
|----------|----------|
| `basic/` | Chess, Counter, Dice, Input Controller, Timer |
| `creative/` | Pixel Art, Slides |
| `data/` | Chart |
| `games/` | Snake Engine |
| `media/` | Camera, Voice |
| `music/` | Drums, and 7 other music MUPs |
| `productivity/` | Kanban, Markdown, Sticky Notes |

## First-time CLAUDE.md Setup

`CLAUDE.md` is not included in the repo — each user generates their own. Copy the template or paste this prompt to Claude Code:

```
I just set up MUP. Please create a CLAUDE.md file for this project based on CLAUDE.md.example.
Customize it for me:
- My preferred language is: [your language, e.g., English / 繁體中文 / 日本語]
- When I speak through Voice MUP, respond via speak(). When I type in Chat MUP, respond via sendMessage().
- All heavy tasks should run in the background so I can keep chatting.
- If mup-progress is active, track all task progress there.
```

You can also copy `CLAUDE.md.example` directly and edit the language section yourself.

## Notes

- The dashboard opens at `http://localhost:3200` (auto-finds available port if taken)
- `functionArgs` can be passed as JSON object or JSON string — both work
- Workspace state is saved automatically in `.mup/workspace.json` (relative to working directory)
- MUPs manage their own state via browser `localStorage`
- Use the dashboard's 「MUP 庫」 drawer (its source-folder control) to load MUP files from any directory
- A manifest's `notifications.immediate` (the few actions that need an answer at once) is applied by the standalone agent but not yet by this MCP server; here those actions follow the MUP's notification level. The layout hints (`grid.maxWidth`, `grid.maxHeight`, `grid.aspectRatio`) are applied by the dashboard in both cases
