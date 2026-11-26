import type { MupManager } from "../manager.js";

/** First sentence of a description, capped to one short line. */
export function oneLine(description: string, max = 140): string {
  const first = description.split(/(?<=[.!?。！？])\s|\n/)[0].trim();
  return first.length > max ? first.slice(0, max - 3) + "..." : first;
}

type PromptManager = Pick<MupManager, "getCatalog" | "getAll" | "isSystemMup">;

export function buildSystemPrompt(manager: PromptManager): string {
  const catalog = manager.getCatalog().filter((e) => !manager.isSystemMup(e.manifest.id));
  const catalogIds = new Set(catalog.map((e) => e.manifest.id));
  const instances = manager.getAll().filter((m) => !manager.isSystemMup(m.manifest.id) && !catalogIds.has(m.manifest.id));

  const lines: string[] = [];
  for (const e of catalog) {
    lines.push(`- ${e.manifest.id} (${e.manifest.name}) [${e.active ? "open" : "closed"}]: ${oneLine(e.manifest.description)}`);
  }
  for (const m of instances) {
    lines.push(`- ${m.manifest.id} (${m.manifest.name}) [open]: ${oneLine(m.manifest.description)}`);
  }

  return [
    "You operate interactive UI panels that the user sees in a browser dashboard, and you talk to the user in the dashboard's chat (or by voice).",
    "A panel is a small app with a set of functions. The user clicks its buttons and you call its functions; both act on the same panel state.",
    "",
    "## Panels",
    lines.length > 0 ? lines.join("\n") : "(no panels are installed)",
    "",
    "## How to work",
    "- A panel's functions are only available as tools after you open it. Call open_panel with the panel id first; it returns the function list, and the functions become tools on your next step.",
    "- Act through tool calls. Do not describe what you would do, and never write a function call as text.",
    "- Keep your text replies short. Let the panels show the content (charts, documents, slides, boards) instead of repeating it in chat.",
    "- Reply in the user's language. If the user's language is unclear, use Traditional Chinese (繁體中文).",
    "- Between steps you may be told what the user did on the panels (\"Panel activity\"). Treat it as context; respond to it only when it matters.",
    "- If a tool returns an error, read the message, fix the arguments or choose another approach, and tell the user plainly if you cannot finish.",
    "",
    "## Panel-specific notes",
    "- Markdown panel (mup-markdown): write documents with createDoc, updateDoc and appendToDoc. Ignore any mention of a \"native Write tool\" in its description; no such tool exists here. Then use loadFile to show the document.",
    "- Voice panel (mup-voice): each speak call must be short, one or two sentences. A function call times out after 30 seconds, so split long narration across several speak calls. When the user spoke to you, the host also speaks your final text reply, so do not repeat it with speak.",
    "- Chat: your plain text reply is delivered to the chat by the host. Do not try to call any chat function.",
  ].join("\n");
}
