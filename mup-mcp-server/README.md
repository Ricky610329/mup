# mup-mcp-server

MCP server that turns HTML [MUP](https://github.com/Ricky610329/mup) files into interactive tools for LLMs — render UI, call functions, and pipe data between MUPs.

## Install

Requires Node.js 22.13 or newer.

```bash
npm install -g mup-mcp-server
```

Or use directly:

```bash
npx mup-mcp-server --mups-dir ./my-mups
```

## Usage with Claude Code

```bash
claude mcp add --transport stdio --scope user mup -- npx mup-mcp-server
```

Optionally point to a folder of MUP files:

```bash
claude mcp add --transport stdio --scope user mup -- npx mup-mcp-server --mups-dir /path/to/mups
```

## Usage with Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "mup": {
      "command": "npx",
      "args": ["mup-mcp-server"]
    }
  }
}
```

## Options

```
--mups-dir <dir>     Load all .html MUP files from a directory
--port <port>        Dashboard port (default: 3200)
--no-open            Don't auto-open the browser
```

## Development

Run `npm ci` and `npm test` in this directory. Tests rebuild TypeScript first. The repository root also provides `npm run setup` and `npm test` for both servers.

The server binds to `127.0.0.1`, checks browser origins, and resolves symlinks when checking file access. MUPs run with same-origin browser access and must be trusted; workspace registration grants access to the working directory.

## What is MUP?

A **MUP** is an interactive UI component that lives inside an LLM chat. It's a single `.html` file with a manifest and callable functions — no build step, no framework.

The user operates it by clicking buttons; the LLM operates it through function calls. Both sides see each other's actions in real time.

Includes a built-in Chat widget. Load your own MUP `.html` files via `--mups-dir`, or use the 13 in the [mups/](https://github.com/Ricky610329/mup/tree/main/mups) folder of the repository (not part of the npm package): 簡報 (slides), PDF 閱讀器 (PDF reader), 筆記 (Markdown notes), 便利貼 (sticky notes), 進度追蹤 (progress), 計時器 (timer), 流程圖 (diagram), 語音對話 (voice), 鼓機 (drum machine), 和弦鍵盤 (chord keyboard), 西洋棋 (chess), 像素畫板 (pixel board) and 星圖 (star map).

## Without an MCP client

The same dashboard also runs as a standalone agent that talks to the Anthropic or OpenAI API itself (`mup-agent`, `npm run agent` from a clone of the repository). It is described in the [repository README](https://github.com/Ricky610329/mup#standalone-agent).

## Iterating on a single MUP?

If you're developing one MUP with Claude — editing the `.html` and watching it hot-reload — use the sibling [`mup-mini-mcp-server`](https://github.com/Ricky610329/mup/tree/main/mup-mini-mcp-server) instead. It's a scaffolding-only variant: one MUP, full screen, hot reload, channel push. No catalog, no grid, no built-in chat.

## Links

- [GitHub](https://github.com/Ricky610329/mup)
- [Spec](https://github.com/Ricky610329/mup/blob/main/spec/MUP-Spec.md)
- [MUPs](https://github.com/Ricky610329/mup/tree/main/mups)
- [Demos](https://github.com/Ricky610329/mup#demos)

## License

MIT
