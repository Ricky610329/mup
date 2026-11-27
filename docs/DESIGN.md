# MUP interface design

This is the visual and writing standard for the dashboard and for every MUP in `mups/`. MUPs are self-contained files, so each one carries its own copy of the tokens and of the icons it uses; this document is the reference they are copied from.

Version 2 gave every control an icon and every MUP an identity, then kept adding: count chips, status chips, a status line under every MUP, a dot grid, borders and shadows on every card, a duration and a tick on every step. Each was defensible; together they were noise. Version 3 takes things away. Ask of every element: **does a person need it, right now, to act or to read the content?** If not, remove it, or let it wait behind hover, a click or the `ellipsis` menu.

## The idea: one desk, a pen and a highlighter

MUP puts a person and an AI at the same desk, working on the same things.

- **What the person does is in ink.** Buttons, selection, focus and the person's own edits use the ink colour.
- **What the AI does is marked with a highlighter.** Anything the AI just created or changed gets a yellow highlighter stroke that sweeps in and then fades. The MUP the AI is working on carries the same yellow on its edge. In chat, the AI's running step has a yellow square beside it.

Highlighter yellow is reserved for the AI; nothing else is yellow. With everything around it quiet, the mark is the most visible thing on screen when it appears. That is the point.

## Five rules

1. **Near-monochrome casing.** Greys, white and ink. Colour appears in three places only: (a) a MUP's identity mark, small; (b) content that is itself coloured (a sticky note's paper, a chart, the chessboard, the sky); (c) the AI's highlighter. The one exception is `--bad` for something that failed and needs the person.
2. **Separate by space and tone, not lines.** No borders around MUPs, rows, groups or the chat column; no hairlines between list rows; no shadows at rest; no card inside a card. Areas differ by a step of background tone (`--paper` / `--surface` / `--surface-2`) and by 8–16px of space.
3. **At rest, only what you act on or read.** Counts, durations, ids, timestamps, model names and secondary buttons are not shown permanently. They move to hover (with the space reserved), to a tooltip, to an opened detail view, or to the `ellipsis` menu, or they are removed.
4. **One quiet place for transient information.** In the dashboard it is the middle of the header; inside a MUP it is the slack at the right end of its top row. Notes appear there for a few seconds and leave nothing behind. No toasts, no status bars.
5. **Fewer, smaller icons, in the text colour.** An icon is used where a word would be longer and no less clear. At rest icons are `--ink-2` or `--ink-3`, never tinted.

## Tokens

Copy this block into each MUP and use the variables. Names are kept from version 2 so that converted and unconverted MUPs sit together without seams; `--surface-3` is new.

```css
:root {
  --paper: #EDEEF0;        /* dashboard canvas: the tone between MUPs */
  --surface: #FFFFFF;      /* MUP body and title bar, header, chat column, menus */
  --surface-2: #F3F4F6;    /* the person's message, inputs, hovered row, a grouped area */
  --surface-3: #E7E9EC;    /* pressed or selected fill, progress track */
  --ink: #17202C;          /* text, main action, selection */
  --ink-2: #4B5563;        /* secondary text, icons at rest */
  --ink-3: #8B94A1;        /* tertiary text, quiet icons, placeholder */
  --line: #DADEE2;         /* only inside content that needs rules: tables, a ruler, a grid */
  --line-strong: #AEB6C0;  /* focus ring of a filled input */
  --mark: #FFD84A;         /* the AI's highlighter: fills and edges */
  --mark-ink: #6B5200;     /* small text that sits on --mark */
  --bad: #BE3B30;  --bad-tint: #F7E4E2;   /* failed, needs the person */
  --radius: 6px;           /* controls */
  --radius-case: 10px;     /* MUP casing, message blocks, menus, dialogs */
  --float: 0 10px 28px rgba(15, 23, 32, .16);   /* menus, dialogs, the drawer: things that float */
  /* families: the hue of a MUP's identity mark and of nothing else */
  --fam-doc: #2C6E9B;   --fam-doc-tint: #E2EDF4;     /* 文件與知識 */
  --fam-plan: #1F7A74;  --fam-plan-tint: #DFEFED;    /* 整理與規劃 */
  --fam-sound: #C2552B; --fam-sound-tint: #F7E7DF;   /* 聲音 */
  --fam-play: #A23E6A;  --fam-play-tint: #F4E3EA;    /* 創作與遊戲 */
}
body.dark {
  --paper: #0F1318;  --surface: #1A2028;  --surface-2: #232A35;  --surface-3: #2D3542;
  --ink: #E9EDF2;    --ink-2: #A8B1BD;    --ink-3: #6E7886;
  --line: #2C3440;   --line-strong: #46505E;
  --mark: #FFD84A;   --mark-ink: #FFE9A0;
  --bad: #EB6B5E;    --bad-tint: #3D2422;
  --float: 0 10px 28px rgba(0, 0, 0, .5);
  --fam-doc: #7FB4DA;   --fam-doc-tint: #1D2F3D;
  --fam-plan: #6CC2BA;  --fam-plan-tint: #1A3432;
  --fam-sound: #E89470; --fam-sound-tint: #3B261D;
  --fam-play: #DC8AAE;  --fam-play-tint: #3A2230;
}
```

Light is the default; dark follows the host's theme message. In dark mode the mark is an edge or underline, never a fill behind text. Version 2's `--ok`, `--warn` and `--lift` are retired: done is an ink check, and nothing rests on a shadow.

## Type

System fonts only; MUPs must work offline.

```css
--font-ui: "Segoe UI Variable Text", "Segoe UI", -apple-system, "PingFang TC", "Microsoft JhengHei UI", "Microsoft JhengHei", "Noto Sans TC", sans-serif;
--font-num: "Bahnschrift", "DIN Alternate", "Segoe UI Variable Display", "Segoe UI", -apple-system, sans-serif;
```

- `--font-ui` for interface text. Base 13px, line-height 1.5 for Chinese. Sizes: 12 (secondary), 13 (body), 14 (chat text), 15 (a heading inside a MUP), then free for content.
- `--font-num` for numbers read as readings (timer digits, tempo, page, percentage), with `font-variant-numeric: tabular-nums`. Not for words.
- Weights: 400 for text, 600 for names, titles and the selected item. Hierarchy comes from weight and from `--ink` / `--ink-2` / `--ink-3`, not from boxes.
- Interface text is Traditional Chinese as used in Taiwan. No letter-spacing on Chinese, no all-caps labels.

## Icons

One set: [Lucide](https://lucide.dev) (ISC licence, `docs/icons/LICENSE-lucide.txt`), from `docs/icons/icons.json` as `{ "name": "<inner svg markup>" }`; `docs/icons/preview.html` shows them all. Do not draw your own or mix in another set; if one is missing, pick the nearest one in the file.

```html
<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">…inner markup from icons.json…</svg>
```
```css
.ic { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; flex: none; }
```

16px in controls, 14px inline with 12px text, 12px inside an identity mark. Icons take the colour of their text. Never an emoji, and no sparkle for the AI (the AI's sign is the yellow mark). A status is one icon (`circle`, `circle-dot`, `circle-check`, `circle-alert`), never an icon plus a word in a chip.

## MUP identity

Every MUP has one icon and one family. The **identity mark** is the only colour in the casing: a square with radius 5px, family tint as background, the icon in the family hue. Sizes: 18px on a title bar (12px icon, stroke 2), 16px in chat, 28px in the MUP 庫 (16px icon). The dashboard draws it; a MUP never draws its own mark and does not use its family hue anywhere else.

| MUP (manifest `name`) | id | icon | family |
|---|---|---|---|
| 簡報 | mup-slides | `presentation` | doc |
| PDF 閱讀器 | mup-pdf-reader | `book-open` | doc |
| 筆記 | mup-markdown | `notebook-pen` | doc |
| 便利貼 | mup-notes | `sticky-note` | plan |
| 進度追蹤 | mup-progress | `list-checks` | plan |
| 計時器 | mup-timer | `timer` | plan |
| 流程圖 | mup-diagram | `workflow` | plan |
| 語音對話 | mup-voice | `mic` | sound |
| 鼓機 | mup-sound-pad | `drum` | sound |
| 和弦鍵盤 | mup-chord-pad | `piano` | sound |
| 西洋棋 | mup-chess | `chess-knight` | play |
| 像素畫板 | mup-pixel-art | `grid-3x3` | play |
| 星圖 | mup-star-map | `telescope` | play |

A MUP made on the spot gets the `puzzle` icon on `--surface-2` in `--ink-2`.

## Shape, space and depth

- Corners: 6px on controls, 10px on the MUP casing, message blocks, menus and dialogs. Nothing is pill-shaped.
- The canvas is plain `--paper`. MUPs are `--surface` with no border and no shadow, 12px apart. Only things that float (menus, dialogs, the MUP 庫 drawer, a panel being dragged or maximised) use `--float`.
- Space on a 4px grid; 8, 12 and 16 are the common steps. Where version 2 drew a line, use the next larger step of space or a change of tone.

## What is visible at rest, and what waits

| Element | At rest | On hover / focus / when opened |
|---|---|---|
| MUP title bar | identity mark, name | maximise and close (restore stays visible while maximised) |
| List row | leading status icon or mark, text, one secondary line, one value | row actions (delete, edit); space is reserved so nothing moves |
| Chat message | the text | its time (11px `--ink-3`, below the message) |
| AI activity | one line per group of calls | the log: one row per call with function name, duration and result |
| Counts, ids, durations, model name | not shown | tooltip, the opened log, or the `ellipsis` menu |
| Rare commands (clear all, export, settings) | `ellipsis` button | menu |

Hover-only controls also show on `:focus-within` and always under `@media (hover: none)`, and each has a `title` and `aria-label`. Screenshots and videos show the rest state: judge a design by it.

## Components

**Buttons.** Height 30px; every icon button has a Chinese `title` and `aria-label`.
- **Main action** (at most one per MUP, often none): `--ink` background, `--surface` icon and word, padding 0 12px.
- **Icon button**: 30×30 (28×28 on a title bar), no border, icon `--ink-2` (`--ink-3` on title bars); hover `--surface-2` fill and `--ink` icon; pressed or active `--surface-3`.
- **Quiet word button**: no border or fill at rest, hover `--surface-2`. Only where an icon alone would be a guess (MUP 庫, 新遊戲).
- **Segmented group** for modes: icon buttons on one `--surface-2` strip, the active one `--surface` with `--ink` icon. No outline.

**Top row** (first row inside a MUP). 40px, same `--surface` as the body: no fill, no bottom line, no vertical separators (groups 12px apart). Left: the main action, then the tools; right: the transient note, then `ellipsis`. At 320px wide, lower-priority tools move into the menu. A MUP whose first row is its main reading (進度追蹤's percentage) may make that row as tall as the reading needs.

**Readouts.** A value the person reads or adjusts (tempo, zoom, page, overall percentage) is a number in `--font-num` in `--ink`, its unit or word in 12px `--ink-3`. One readout per value; never repeated as a chip.

**Lists.** Rows with 8–12px padding, no dividers; hover fill `--surface-2` only when the row is clickable. A row: an optional 16px leading icon, the text (13px; 600 for the active item), at most one secondary line (12px `--ink-2`, one line), a right-aligned value in `--font-num`. Show a value only when it says something: no 0% on a task that has not started, no 100% beside a check.

**Status** is one 16px icon: `circle` `--ink-3` (waiting), `circle-dot` `--ink` (running), `circle-check` `--ink-2` (done), `circle-alert` `--bad` (failed). No status words in chips, no green.

**Progress.** Bars 4px high, radius 2px, `--surface-3` track, `--ink` fill, `--bad` when failed. Draw a bar only while something is under way.

**Grouped area.** When items belong together (a sticky-note group, a diagram layer): a `--surface-2` fill, radius 10px, 12px inset. No outline, never a group inside a group.

**Selection and focus.** Selected item: `--surface-3` fill with 600 weight, or a 2px `--ink` outline on canvases. Keyboard focus: 2px `--ink` outline, 2px offset.

**Inputs.** 30px, `--surface-2` fill, no border; focus `inset 0 0 0 1px var(--line-strong)`. A search field has `search` inside on the left in `--ink-3`.

**The transient note.** 12px `--ink-2`, one line with ellipsis, in the slack at the right of the top row (with no top row: a 24px line overlaid at the bottom-left on `--surface`). It says what the AI just did, behind the 8px `--mark` square (■ 新增第 3 頁), or what went wrong, in `--bad`. Gone after 4s; nothing else is printed there.

**Empty state.** Centred: the MUP's icon at 28px in `--ink-3` (no tile), one line of at most 16 characters (14px, 600), one or two example requests in quotation marks (12px `--ink-2`).

**Menus and dialogs.** `--surface`, no border, radius 10px, `--float`, 4px padding. Rows 32px: icon, word, a check or value at the right in `--ink-3`. The sandbox blocks `alert`, `confirm` and `prompt`; build them inline.

## The dashboard

- **Header** 44px on `--surface`, no line. Left: `panel-left` (chat), **MUP** in `--font-num` 15px 600, the workspace name in `--ink-2`. Middle: the transient status. Right: **MUP 庫** (quiet word button, no count) and `ellipsis` (自動排列 with a check, 立即儲存, 深色/淺色模式).
- **Transient status** (header middle, 12px `--ink-2`): ■ AI 正在操作「進度追蹤」 while a call runs (held at least 0.8s, like the ring); 已儲存 after a manual save (autosave is silent); 連線中斷，正在重新連線 behind a 6px `--bad` square; errors in `--bad`. Otherwise empty.
- **Canvas and casing**: `--paper`, MUPs tiled automatically 12px apart, dragged by the title bar, resized from the corner (handle on hover). Title bar 36px: identity mark 18px, name 13px 600. The MUP the AI is operating has a 2px `--mark` ring (`box-shadow: 0 0 0 2px var(--mark)`), held at least 0.8s; a MUP the AI just opened gets it for 1.2s, faded by 2.8s.
- **MUP 庫** (drawer, 360px, `--float`): rows grouped by family (12px 600 `--ink-3` heading); 28px mark, name, one-line blurb; an open MUP says 已開啟 in `--ink-3`, replaced on hover by 再開一份 and 關閉.
- **Chat column**, `--surface`, separated from the canvas by tone. Head 40px: 對話 in 13px 600 `--ink-2`, `square-pen` and `history`; the model name is the head's tooltip. The person's message: a `--surface-2` block, radius 10px, padding 8px 12px, right-aligned, at most 85% wide. The AI's reply: plain 14px text. 16px between messages.
- **AI activity**: one 28px line per stretch of calls, 13px `--ink-2`. While a call runs: the blinking ■, the MUP's mark, its name in `--ink`, the function in `--ink-3`. Afterwards: the marks of the MUPs touched and their names joined by 、, `circle-alert` in `--bad` if a call failed, and `chevron-right`. A click opens the log: one row per call with mark, name, function, duration, result.
- **MUP 回報** (a turn started on a MUP): one line, the MUP's mark and name and MUP 回報 in `--ink-3`; what was reported is the tooltip.
- **Notice** (the person stopped the AI, or a limit ended its work): one line of 12px `--ink-3` text, no bubble, kept in the conversation.
- **Composer**: a `--surface-2` block, radius 10px, no border; the text field, a quiet `image` button, `send` as an icon on `--ink` (disabled: `--ink-3`, no fill). While the AI works and nothing is typed, the same button is the stop control: a filled `square` (12px) on `--ink`. It exists only then; typing turns it back into `send`, and sending stops the run and starts with the new message.

## The AI's mark

One treatment, the same in every MUP. As in version 2, except that the note of what it did moved from the status line to the transient note.

- **A change the AI just made:** the affected element gets a highlighter stroke. Light mode: background sweeps to `--mark` from left to right in 240ms, holds, then fades over 1.6s starting 1.2s after it appeared. Dark mode: the same timing on an inset bottom edge or outline. Under reduced motion, show the mark without the sweep and remove it after 2.8s.
- **Where the AI is looking or pointing** (a selected region, a located star, a chess move's squares): a 2px `--mark` outline, static, until the next action.
- **A note of what it did:** the transient note with the `--mark` square, for 4s.
- **Elements that are themselves yellow** (a yellow sticky note, a yellow pixel): use the outline form with `--ink` 1px outside it.

Function handlers receive the caller as their second argument; the host sends `"llm"` for the model. Apply the mark only for model calls.

## Words

- Fewer of them. If an icon and a tooltip say it, there is no visible word.
- These tools are called **MUP** in the interface, never 面板: MUP 庫, 開啟 MUP, 新的 MUP, MUP 回報. A MUP's own name is the one in the identity table (進度追蹤, not 進度面板).
- Plain Traditional Chinese for what remains: 新增, 刪除, 復原, 重做, 儲存, 匯出, 上傳, 搜尋, 設定, 播放, 停止.
- Errors say what happened and what to do: 找不到這個檔案，請確認檔名。
- Numbers and units: 3/8 頁; 25:00; 120 BPM; 60%.
- What the model reads stays in English: function names, parameter names, `description` texts, result texts, `updateState` and `notifyInteraction` summaries are unchanged by this standard.

## Tool surfaces

The working area of a MUP is not casing and is not restyled by this standard: the chessboard and pieces, the sticky notes' paper colours, the timer's ring, the night sky, the pads and piano roll, the slide. Those keep their look. The sound of the two music MUPs is frozen: no change to audio, timing or pattern parsing.

## Converting a version 2 MUP

1. Replace the token block with the one above (names stay; add `--surface-3`; stop using `--ok`, `--warn`, `--lift`).
2. Delete the status line. Move the AI's note into the top row's slack (or the overlaid line) with the same 4s; drop the counts it showed.
3. Delete count chips and badges. If a number is needed to read the content, show it once as a readout.
4. Top row: remove its fill, its bottom line and the vertical separators; keep the main action and the `ellipsis` menu.
5. Remove hairlines between rows and outlines around cards; use space, or one `--surface-2` grouped area.
6. Status chips become one status icon; green becomes ink; keep `--bad` for failures only.
7. Ids, timestamps and durations go to `title` or are removed. Values that say nothing (0%, 100% beside a check) are hidden.
8. Row actions appear on hover and `:focus-within`, always under `(hover: none)`, with their space reserved.
9. Empty state: icon 28px `--ink-3`, no tile.
10. Do not touch functions, arguments, results, `updateState`, `notifyInteraction` or the AI mark. Run the MUP's `scripts/panel-calls/<id>.json` with `scripts/panel-shot.mjs`, at `--grid 2x2` and `3x3`, light and dark, and look at the result.

`mups/progress.html` is the worked example.

## What not to do

- Yellow for anything but the AI; green for "done"; gradients, glows, glass blur, decorative tints, a dot grid or texture on the canvas.
- Borders around MUPs, rows or groups; hairlines between rows; shadows at rest; cards inside cards; a coloured stripe down one side.
- Count chips, badges, pills, status bars, status words in chips, per-row durations or timestamps at rest.
- Rarely used buttons left visible; four or more word buttons in a row; Inter or any web font; all-caps labels; a small label above every heading.
- Entrance animations on load; hover animation on every row. Motion is for the AI's mark and for answering the person's action.
