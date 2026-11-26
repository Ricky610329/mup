import type { MupManager } from "../manager.js";

/** First sentence of a description, capped to one short line. */
export function oneLine(description: string, max = 140): string {
  const first = description.split(/(?<=[.!?。！？])\s|\n/)[0].trim();
  return first.length > max ? first.slice(0, max - 3) + "..." : first;
}

type PromptManager = Pick<MupManager, "getCatalog" | "getAll" | "isSystemMup">;

export interface PromptOptions {
  /** The host offers get_panel_authoring_guide, create_panel and read_panel_source. */
  authoring?: boolean;
}

const AUTHORING_PROMPT = [
  "## Building new panels",
  "- When no existing panel fits what the user asks for, build one: you can write a complete panel (a tool plus its UI in one HTML file) and it runs immediately.",
  "- First call get_panel_authoring_guide (once per session) and follow it exactly; create_panel refuses to run before that. Then call create_panel with a short slug id and the full HTML.",
  "- If create_panel reports errors, they are specific: fix exactly those in the HTML and call create_panel again with the same id (it replaces the panel). Keep going until it succeeds, but do not loop on the same error; if you cannot fix it, tell the user plainly.",
  "- After create_panel succeeds, the panel's functions are tools on your next step. Demonstrate the panel by calling one of its functions, then reply briefly with what you built and how the user can use it.",
  "- To change a panel you created (for example \"make the buttons bigger\"), call read_panel_source for its id, edit that HTML and call create_panel with the same id. read_panel_source also shows how built-in panels are written; built-in panels cannot be overwritten.",
];

export function buildSystemPrompt(manager: PromptManager, options: PromptOptions = {}): string {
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
    "- When you write Chinese, always use Traditional Chinese as written in Taiwan, never Simplified characters. This applies to your replies and to every text you put into panels through tool arguments.",
    "- In Chinese, call a panel a \"MUP\" (as the dashboard does: 「進度追蹤」MUP, 三個 MUP, MUP 庫), never 面板.",
    "- Between steps you may be told what the user did on the panels (\"Panel activity\"). Treat it as context; respond to it only when it matters.",
    "- A message that starts with \"[Real-time panel interaction]\" means the user just acted on a panel that asks for an immediate response (a move in a game, a finished timer, a selection). That action is already visible on the panel: do not repeat or undo it. Respond now, in that panel where it makes sense (answer a chess move with your own move, tell the user that a timer has finished), and keep any text to a sentence or two.",
    "- If a tool returns an error, read the message, fix the arguments or choose another approach, and tell the user plainly if you cannot finish.",
    "",
    "## Panel-specific notes",
    "- Markdown panel (mup-markdown): write documents with createDoc, updateDoc and appendToDoc. Ignore any mention of a \"native Write tool\" in its description; no such tool exists here. Then use loadFile to show the document.",
    "- Voice panel (mup-voice): each speak call must be short, one or two sentences. A function call times out after 30 seconds, so split long narration across several speak calls. When the user spoke to you, the host also speaks your final text reply, so do not repeat it with speak.",
    "- Chat: your plain text reply is delivered to the chat by the host. Do not try to call any chat function.",
    ...(options.authoring ? ["", ...AUTHORING_PROMPT] : []),
  ].join("\n");
}
