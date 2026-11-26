# MUP interface design

This is the visual and writing standard for the dashboard and for every panel in `mups/`. Panels are self-contained files, so each one carries its own copy of the tokens below; this document is the reference they are copied from.

## The idea: one desk, a pen and a highlighter

MUP puts a person and an AI at the same desk, working on the same things. The interface says so with one device that appears everywhere and nowhere else:

- **What the person does is written in ink.** Buttons, selection, focus and the person's own edits use the ink colour.
- **What the AI does is marked with a highlighter.** Anything the AI just created or changed gets a yellow highlighter stroke that sweeps in and then fades. The panel the AI is working on right now carries the same yellow on its edge. In chat, the AI's running step has a yellow marker beside it.

Highlighter yellow is reserved for the AI. Nothing else in the interface is yellow: not warnings, not decoration, not a brand accent. A viewer should be able to learn in ten seconds that yellow means "the AI did this".

Everything else stays quiet so that this reads. The casing around each tool is plain and consistent, like the housing of an instrument; the tool inside (a chessboard, the night sky, a piano roll, a slide) keeps the materials that belong to it.

## Tokens

Copy this block into each panel and use the variables; do not introduce other chrome colours.

```css
:root {
  --paper: #F4F5F3;        /* dashboard canvas, panel insets */
  --surface: #FFFFFF;      /* panel body */
  --ink: #17202C;          /* text, primary buttons, selection */
  --ink-2: #4B5563;        /* secondary text */
  --ink-3: #8B94A1;        /* placeholder, disabled */
  --line: #D8DCE0;         /* hairlines, control borders */
  --line-strong: #AEB6C0;  /* dividers that carry structure, focused borders */
  --mark: #FFD84A;         /* the AI's highlighter: fills and edges */
  --mark-ink: #6B5200;     /* small text that sits on --mark */
  --ok: #2F7D5C;
  --warn: #A9650F;
  --bad: #BE3B30;
  --radius: 4px;           /* controls */
  --radius-case: 6px;      /* panel casing, menus */
}
body.dark {
  --paper: #12161C;
  --surface: #1A2028;
  --ink: #E9EDF2;
  --ink-2: #A8B1BD;
  --ink-3: #6E7886;
  --line: #2C3440;
  --line-strong: #46505E;
  --mark: #FFD84A;
  --mark-ink: #FFE9A0;
  --ok: #58B58D;
  --warn: #E0A04A;
  --bad: #EB6B5E;
}
```

On dark surfaces a highlighter fill would hide text, so in dark mode the mark is drawn as an edge or underline (`box-shadow: inset 0 -2px var(--mark)` or a 2px outline) and never as a filled background behind text.

There is no blue accent, no gradient, and no tint scale. Emphasis comes from ink weight, size and position.

## Type

System fonts only; panels must work offline.

```css
--font-ui: "Segoe UI Variable Text", "Segoe UI", -apple-system, "PingFang TC", "Microsoft JhengHei UI", "Microsoft JhengHei", "Noto Sans TC", sans-serif;
--font-num: "Bahnschrift", "DIN Alternate", "Segoe UI Variable Display", "Segoe UI", -apple-system, sans-serif;
```

- `--font-ui` for all interface text. Base 13px, line-height 1.5 for Chinese. Sizes: 12 (secondary), 13 (body), 15 (panel titles and section headings), then free for content.
- `--font-num` for numbers that are read as readings: timer digits, tempo, page and slide numbers, percentages, coordinates, scores, clock times. Always with `font-variant-numeric: tabular-nums`. This is the one typographic signature of the system; do not use it for words.
- Weights: 400 for text, 600 for headings and the selected item. No 500, no light weights.
- Interface text is Traditional Chinese as used in Taiwan. No letter-spacing on Chinese. Latin text is sentence case; there are no all-caps labels anywhere.

## Shape and depth

- Corners: 4px on controls, 6px on the panel casing and on menus. Nothing is pill-shaped except a physical-looking toggle.
- Flat. Panels and cards have a 1px `--line` border and no shadow. Only things that float above the page (menus, dialogs, the drawer) get a shadow: `0 8px 24px rgba(15, 23, 32, .14)`.
- Separation is done with hairlines and spacing, not with tinted cards inside cards. Do not put a coloured stripe down one side of a row or card.
- Spacing on a 4px grid; 8 and 12 are the common steps. Dense is fine: these are tools.

## Components

**Panel casing.** Body `--surface`. First row is the tool row: 36px high, bottom hairline, left-aligned. The dashboard already shows the panel's name above it, so the tool row does not repeat the name; it starts with the main action.

**Buttons.** Three kinds only.
- Primary: `--ink` background, `--surface` text. At most one per tool row.
- Plain: 1px `--line` border, `--surface` background, `--ink` text. Hover: border `--line-strong`.
- Bare: text only, `--ink-2`, for low-weight actions. Hover: `--ink`.

Height 28px, padding 0 10px, labels are words (播放, 新增便利貼, 匯出), two to four characters where possible. Use an icon alone only when it is universal (close, undo, redo, zoom, play, stop); never an icon plus a word. Icons are inline SVG, 1.5px stroke, `currentColor`.

**Selection and focus.** Selected item: 2px `--ink` outline or a `--paper` fill with 600 weight. Keyboard focus: 2px `--ink` outline with 2px offset. Never a glow.

**Inputs.** 28px high, 1px `--line` border, `--surface` background. Focus: border `--ink`.

**Tags and counts.** Rectangular, 2px radius, 1px `--line` border, 12px text, no fill. A count is just a number in `--font-num` beside its label.

**Status.** Use a word with a colour, not a coloured chip: 完成 in `--ok`, 失敗 in `--bad`. A small 8px square (not a circle) may precede it.

**Status line.** Panels that have something to report keep a single 24px line at the bottom, left-aligned, 12px `--ink-2`: what is open, how many items, where the view is. This is also where a short note about the last AI action appears (see below). No floating toasts.

**Empty state.** Left-aligned in the body with 16px padding: one sentence saying what this tool does, then one or two example requests, each on its own line in quotation marks, 「幫我把這篇論文做成八頁簡報」. No centred icon, no dashed box, no heading that says to ask the AI.

**Menus and dialogs.** `--surface`, 1px `--line`, 6px radius, the float shadow. The sandbox blocks `alert`, `confirm` and `prompt`; build them inline.

## The AI's mark

One treatment, used the same way in every panel.

- **A change the AI just made:** the affected element gets a highlighter stroke. Light mode: background sweeps to `--mark` from left to right in 240ms, holds, then fades over 1.6s starting 1.2s after it appeared. Dark mode: the same timing on an inset bottom edge or outline. Under reduced motion, show the mark without the sweep and remove it after 2.8s; never drop the mark itself.
- **Where the AI is looking or pointing** (a selected region, a located star, a chess move's squares): a 2px `--mark` outline, static, until the next action.
- **A note of what it did:** the status line shows it as text with a small `--mark` square in front, for example ■ 新增了第 3 頁, replaced by the normal status after 4s.
- **Elements that are themselves yellow** (a yellow sticky note, a yellow pixel): use the outline form with `--ink` 1px outside it so it stays visible.

Function handlers receive the caller as their second argument; the host sends `"llm"` for the model. Apply the mark only for model calls. The person's own actions get no mark: they already saw their own hand move.

## Words

- Write for the person using the tool, in plain Traditional Chinese: 新增, 刪除, 復原, 重做, 儲存, 匯出, 上傳, 搜尋, 設定, 播放, 停止, 上一頁, 下一頁.
- Name a thing the same way everywhere. The button that says 匯出 produces the note 已匯出.
- Errors say what happened and what to do, without apology: 找不到這個檔案，請確認檔名。
- Numbers and units: 第 3 頁，共 8 頁; 25:00; 120 BPM; 60%.
- Panel names shown to people (the manifest `name`): 簡報, PDF 閱讀器, 筆記, 便利貼, 進度, 計時器, 圖表, 鼓機, 和弦, 語音, 西洋棋, 像素畫, 星圖.
- What the model reads stays in English: function names, parameter names, `description` texts and result texts are unchanged by this standard. Only what a person sees on screen is Chinese. `updateState` summaries and `notifyInteraction` summaries are read by the model and stay in English.

## What not to do

These are the habits that make an interface look machine-made. None of them appear in MUP:

- Blue or purple as an accent; gradients; glows; glass blur.
- Inter or any web font; all-caps labels with letter-spacing; a small label above every heading; monospace for small data labels.
- Everything in rounded cards with the same soft shadow; cards inside cards; a coloured left border on a card or row.
- Pill badges and pill buttons; icon-plus-word buttons everywhere; emoji as icons.
- Metadata joined with middle dots; arrows appended to button text; sparkle icons for AI.
- Centred empty states with a big icon and a dashed call-to-action box.
- Entrance animations on load; hover animation on every row. Motion is for the AI's mark and for answering the person's action, nothing else.
