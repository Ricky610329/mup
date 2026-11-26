# MUP interface design

This is the visual and writing standard for the dashboard and for every panel in `mups/`. Panels are self-contained files, so each one carries its own copy of the tokens and of the icons it uses; this document is the reference they are copied from.

The first version of this standard removed the habits that make an interface look machine-made, and went too far: controls became rows of words, there were no icons and almost no colour, and a person had to read everything to find anything. This version keeps what worked (the highlighter, the numeric face, the tool surfaces) and gives the casing a visual vocabulary: **icons carry the controls, every panel has an identity, and words are for what an icon cannot say.**

## The idea: one desk, a pen and a highlighter

MUP puts a person and an AI at the same desk, working on the same things.

- **What the person does is in ink.** Buttons, selection, focus and the person's own edits use the ink colour.
- **What the AI does is marked with a highlighter.** Anything the AI just created or changed gets a yellow highlighter stroke that sweeps in and then fades. The panel the AI is working on carries the same yellow on its edge. In chat, the AI's running step has a yellow marker beside it.

Highlighter yellow is reserved for the AI. Nothing else in the interface is yellow. A viewer should learn in ten seconds that yellow means "the AI did this".

The tool inside each panel (a chessboard, the night sky, a piano roll, a slide) keeps the materials that belong to it. The casing around it is consistent, recognisable at a glance, and mostly wordless.

## Three rules for less reading

1. **A control is an icon first.** Commands everyone knows are an icon alone, with a tooltip. Only the one main action of a tool row, and actions that no icon can express, get a word next to the icon.
2. **A panel is recognised by its icon and colour, not by reading its name.** The same icon tile appears on the panel's title bar, in the panel library and beside its activity in chat.
3. **State is shown, not described.** A check mark, a filled bar, a count badge, a coloured square. The status line is one short phrase, not a sentence.

## Tokens

Copy this block into each panel and use the variables.

```css
:root {
  --paper: #EEF0EE;        /* dashboard canvas, panel insets */
  --surface: #FFFFFF;      /* panel body */
  --surface-2: #F6F7F6;    /* tool row, hovered control, quiet fills */
  --ink: #17202C;          /* text, primary buttons, selection */
  --ink-2: #4B5563;        /* secondary text, icons at rest */
  --ink-3: #8B94A1;        /* placeholder, disabled */
  --line: #DADEE2;         /* hairlines, control borders */
  --line-strong: #AEB6C0;  /* dividers that carry structure, focused borders */
  --mark: #FFD84A;         /* the AI's highlighter: fills and edges */
  --mark-ink: #6B5200;     /* small text that sits on --mark */
  --ok: #2F7D5C;   --ok-tint: #E4F1EB;
  --warn: #A9650F; --warn-tint: #F6ECDD;
  --bad: #BE3B30;  --bad-tint: #F7E4E2;
  --radius: 6px;           /* controls, chips */
  --radius-case: 10px;     /* panel casing, menus, dialogs */
  --lift: 0 1px 2px rgba(15, 23, 32, .06), 0 4px 12px rgba(15, 23, 32, .06);   /* a panel resting on the canvas */
  --float: 0 10px 28px rgba(15, 23, 32, .16);                                   /* menus, dialogs, the drawer */
  /* panel families: the hue of the panel's icon tile and of nothing else */
  --fam-doc: #2C6E9B;   --fam-doc-tint: #E2EDF4;     /* 文件與知識 */
  --fam-plan: #1F7A74;  --fam-plan-tint: #DFEFED;    /* 整理與規劃 */
  --fam-sound: #C2552B; --fam-sound-tint: #F7E7DF;   /* 聲音 */
  --fam-play: #A23E6A;  --fam-play-tint: #F4E3EA;    /* 創作與遊戲 */
}
body.dark {
  --paper: #0F1318;
  --surface: #1A2028;
  --surface-2: #212833;
  --ink: #E9EDF2;
  --ink-2: #A8B1BD;
  --ink-3: #6E7886;
  --line: #2C3440;
  --line-strong: #46505E;
  --mark: #FFD84A;
  --mark-ink: #FFE9A0;
  --ok: #58B58D;   --ok-tint: #1D3A30;
  --warn: #E0A04A; --warn-tint: #3A2E1B;
  --bad: #EB6B5E;  --bad-tint: #3D2422;
  --lift: 0 1px 2px rgba(0, 0, 0, .4), 0 4px 12px rgba(0, 0, 0, .3);
  --float: 0 10px 28px rgba(0, 0, 0, .5);
  --fam-doc: #7FB4DA;   --fam-doc-tint: #1D2F3D;
  --fam-plan: #6CC2BA;  --fam-plan-tint: #1A3432;
  --fam-sound: #E89470; --fam-sound-tint: #3B261D;
  --fam-play: #DC8AAE;  --fam-play-tint: #3A2230;
}
```

On dark surfaces a highlighter fill would hide text, so in dark mode the mark is drawn as an edge or underline and never as a filled background behind text.

Colour has three jobs and no others: the family hue identifies a panel, the status colours say how something went, and yellow is the AI. There are no gradients, no glows and no decorative tints.

## Type

System fonts only; panels must work offline.

```css
--font-ui: "Segoe UI Variable Text", "Segoe UI", -apple-system, "PingFang TC", "Microsoft JhengHei UI", "Microsoft JhengHei", "Noto Sans TC", sans-serif;
--font-num: "Bahnschrift", "DIN Alternate", "Segoe UI Variable Display", "Segoe UI", -apple-system, sans-serif;
```

- `--font-ui` for interface text. Base 13px, line-height 1.5 for Chinese. Sizes: 12 (secondary), 13 (body), 15 (titles), then free for content.
- `--font-num` for numbers that are read as readings: timer digits, tempo, page numbers, percentages, counts in badges. Always with `font-variant-numeric: tabular-nums`. Not for words.
- Weights: 400 for text, 600 for titles and the selected item.
- Interface text is Traditional Chinese as used in Taiwan. No letter-spacing on Chinese, no all-caps labels.

## Icons

One set: [Lucide](https://lucide.dev) (ISC licence, text in `docs/icons/LICENSE-lucide.txt`). The icons this project uses are in `docs/icons/icons.json` as `{ "name": "<inner svg markup>" }`; `docs/icons/preview.html` shows them all. Do not draw your own and do not mix in another set. If an icon you need is missing from the file, pick the nearest one that is there and say so.

Inline each icon as:

```html
<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">…inner markup from icons.json…</svg>
```
```css
.ic { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; flex: none; }
```

16px in controls, 18px in a panel's icon tile, 14px inline with 12px text. Icons take the colour of their text. Never an emoji as an icon, and no sparkle for the AI (the AI's sign is the yellow mark).

## Panel identity

Every panel has one icon and belongs to one family. The **icon tile** is a 24px square, radius 6px, family tint as background, family hue as icon colour. It is drawn by the dashboard on the panel's title bar, in the library and in chat; a panel does not draw its own tile, but uses its family hue for the accent of its empty state.

| Panel (manifest `name`) | id | icon | family |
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

A panel made on the spot, which has no entry here, gets the `puzzle` icon on a neutral tile (`--surface-2`, `--ink-2`).

## Shape and depth

- Corners: 6px on controls and chips, 10px on the panel casing, menus and dialogs. Nothing is pill-shaped except a physical-looking toggle.
- A panel rests on the canvas with `--lift` and a 1px `--line` border. Menus, dialogs and the drawer use `--float`. Nothing else has a shadow; no cards inside cards.
- The canvas is `--paper` with a faint dot grid, the way a cutting mat shows where things snap: `background-image: radial-gradient(var(--line) 1px, transparent 1px); background-size: 24px 24px;`.
- Spacing on a 4px grid; 8 and 12 are the common steps.

## Components

**Panel casing (drawn by the dashboard).** Title bar 36px: icon tile, name in 600, then on the right icon-only buttons (`maximize-2`, `x`). The panel the AI is operating has a 2px `--mark` edge.

**Tool row (first row inside a panel).** 40px, `--surface-2` background, bottom hairline, 8px gaps, left-aligned. It starts with the main action. Related icon buttons sit together in a group; a 1px vertical hairline separates groups. Rarely used actions go in a `ellipsis` menu at the right end. The row must still work at 320px wide: lower-priority groups move into the menu.

**Buttons.** Height 30px.
- **Main action** (at most one per row): `--ink` background, `--surface` icon and word, padding 0 12px, for example ▶ 播放, ＋ 新增便利貼.
- **Icon button**: 30×30px, icon only in `--ink-2`, no border; hover `--surface-2` fill and `--ink` icon; pressed or active `--ink` icon on `--line` fill. Always `title` and `aria-label` in Chinese. Use for: play, pause, stop, previous, next, undo, redo, zoom in, zoom out, fit, add, delete, upload, download, search, settings, more, close, loop, flip, reset.
- **Icon and word**: 1px `--line` border, `--surface` background, icon in `--ink-2`, word in `--ink`. Only where the icon alone would be a guess (匯入資料夾, 選取區域, 新遊戲). A tool row has at most three buttons that carry a word, the main action included.
- **Segmented group** for modes and tools (pencil, eraser, fill; tree, layered, force): icon buttons joined in one bordered group, the active one with `--ink` background and `--surface` icon.

**Readouts.** A value the person adjusts (tempo, zoom, page) is shown between its minus and plus icon buttons in `--font-num`, with the unit in 12px `--ink-3`.

**Badges and chips.** Rectangular, radius 6px, 12px text. A count is a `--font-num` number on `--surface-2`. A status chip pairs an icon with at most two characters on the status tint: `circle-check` 完成 on `--ok-tint`, `loader-circle` 進行 on `--surface-2`, `circle-alert` 失敗 on `--bad-tint`.

**Progress and levels.** Bars are 6px high, radius 3px, `--line` track, `--ink` fill (`--ok` when complete).

**Selection and focus.** Selected item: 2px `--ink` outline, or `--surface-2` fill with 600 weight. Keyboard focus: 2px `--ink` outline with 2px offset.

**Inputs.** 30px high, 1px `--line` border, `--surface` background, focus border `--ink`. A search field has the `search` icon inside on the left.

**Status line.** One 26px line at the bottom, 12px `--ink-2`: small icons with numbers or two-to-six-character phrases (`file-text` sample.pdf · 3/8 頁 · 120%). It also shows the note of the last AI action. No floating toasts.

**Empty state.** Centred in the body: the panel's icon at 40px in its family hue on a 72px family-tint tile, one line saying what the tool is for (at most 16 characters), and below it one or two example requests in quotation marks in `--ink-2`. Nothing else.

**Menus and dialogs.** `--surface`, 1px `--line`, radius 10px, `--float`. Menu rows are 32px: icon, word, and a shortcut or value at the right. The sandbox blocks `alert`, `confirm` and `prompt`; build them inline.

**Tooltips.** Use the native `title`. Every icon button has one.

## The dashboard

- **Header** 44px on `--surface`: the product mark (MUP in `--font-num` 600 with a short `--mark` underline), then icon buttons: `panel-left` 對話, `library` 面板庫 (icon and word, with the open-panel count as a badge), `layout-grid` 自動排列 (active state when automatic), `save`, `sun`/`moon`, and the connection state as an 8px square.
- **Panel library**: a grid of tiles, one per panel: icon tile at 36px, name, and one line of what it is for. Grouped by family with the family name as a small heading.
- **Chat**: the person's message is an ink-bordered block; the AI's reply is plain text. Activity is shown as compact rows: the panel's icon tile at 18px, the panel name, and a result icon (`check`, or `loader-circle` while running, or `circle-alert`), with the function name in 12px `--ink-3` only on hover or when expanded. Consecutive calls to the same panel collapse into one row with a count badge. A report from a panel reads 面板回報 with the panel's tile.
- **Composer**: a bordered box with the text field, an `image` icon button and a `send` main-action button (icon only, with tooltip).

## The AI's mark

One treatment, used the same way in every panel.

- **A change the AI just made:** the affected element gets a highlighter stroke. Light mode: background sweeps to `--mark` from left to right in 240ms, holds, then fades over 1.6s starting 1.2s after it appeared. Dark mode: the same timing on an inset bottom edge or outline. Under reduced motion, show the mark without the sweep and remove it after 2.8s.
- **Where the AI is looking or pointing** (a selected region, a located star, a chess move's squares): a 2px `--mark` outline, static, until the next action.
- **A note of what it did:** the status line shows it with a small `--mark` square in front, for example ■ 新增第 3 頁, replaced by the normal status after 4s.
- **Elements that are themselves yellow** (a yellow sticky note, a yellow pixel): use the outline form with `--ink` 1px outside it.

Function handlers receive the caller as their second argument; the host sends `"llm"` for the model. Apply the mark only for model calls.

## Words

- Fewer of them. If an icon and a tooltip say it, there is no visible word.
- Plain Traditional Chinese for what remains: 新增, 刪除, 復原, 重做, 儲存, 匯出, 上傳, 搜尋, 設定, 播放, 停止.
- Name a thing the same way everywhere.
- Errors say what happened and what to do: 找不到這個檔案，請確認檔名。
- Numbers and units: 3/8 頁; 25:00; 120 BPM; 60%.
- Panel names are the ones in the identity table above. A name says what the tool is (進度追蹤, 語音對話, 和弦鍵盤), not a bare topic (進度, 語音, 和弦).
- What the model reads stays in English: function names, parameter names, `description` texts, result texts, `updateState` and `notifyInteraction` summaries are unchanged by this standard.

## Tool surfaces

The working area of a panel is not casing and is not restyled by this standard: the chessboard and pieces, the sticky notes' paper colours, the timer's ring, the night sky, the pads and piano roll, the slide. Those keep the look their author gave them. The sound of the two music panels is frozen: no change to audio, timing or pattern parsing.

## What not to do

- Yellow for anything but the AI. Gradients, glows, glass blur.
- Inter or any web font; all-caps labels with letter-spacing; a small label above every heading.
- A row of four or more buttons that are all words. A sentence in the status line.
- Pill badges and pill buttons; emoji as icons; sparkle icons for AI; icons from a second set or drawn by hand.
- Cards inside cards; a coloured stripe down one side of a card or row; the family hue used for buttons, links or selection.
- Entrance animations on load; hover animation on every row. Motion is for the AI's mark and for answering the person's action.
