# mup-mcp-server

MCP server that turns HTML [MUP](https://github.com/Ricky610329/mup) panels into interactive tools for LLMs — render UI, call functions, and pipe data between panels.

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
--port <port>        UI panel port (default: 3200)
--no-open            Don't auto-open the browser
```

## Development

Run `npm ci` and `npm test` in this directory. Tests rebuild TypeScript first. The repository root also provides `npm run setup` and `npm test` for both servers.

The server binds to `127.0.0.1`, checks browser origins, and resolves symlinks when checking file access. MUPs run with same-origin browser access and must be trusted; workspace registration grants access to the working directory.

## What is MUP?

A **MUP** is an interactive UI component that lives inside an LLM chat. It's a single `.html` file with a manifest and callable functions — no build step, no framework.

The user operates it by clicking buttons; the LLM operates it through function calls. Both sides see each other's actions in real time.

Includes a built-in Chat widget. Load your own MUP `.html` files via `--mups-dir`, or use the ones in the [mups/](https://github.com/Ricky610329/mup/tree/main/mups) folder (Slides, PDF Reader, Markdown, Sound Pad, Chord Pad, Diagram, Star Map, Voice, Notes, Pixel Art, Timer, Progress).

## Iterating on a single MUP?

If you're developing one MUP with Claude — editing the `.html` and watching it hot-reload — use the sibling [`mup-mini-mcp-server`](https://github.com/Ricky610329/mup/tree/main/mup-mini-mcp-server) instead. It's a scaffolding-only variant: one MUP, full screen, hot reload, channel push. No catalog, no grid, no built-in chat.

## Links

- [GitHub](https://github.com/Ricky610329/mup)
- [Spec](https://github.com/Ricky610329/mup/blob/main/spec/MUP-Spec.md)
- [MUPs](https://github.com/Ricky610329/mup/tree/main/mups)
- [Demo Videos](https://github.com/Ricky610329/mup#demo)

## License

MIT
