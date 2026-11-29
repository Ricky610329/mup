# MUP — Model UI Protocol

[![GitHub Stars](https://img.shields.io/github/stars/Ricky610329/mup?style=social)](https://github.com/Ricky610329/mup/stargazers)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[English](README.md)

> 在 LLM 聊天介面裡放進可互動的 UI — 讓每個人都能體驗 agentic AI，不只是開發者。

目前版本：0.2.11 | 協議版本：`mup/2026-03-17`

## 示範

以下錄影都是用[獨立 Agent](#獨立-agent)搭配真實模型錄製的，介面是繁體中文。每一段都從一則輸入的訊息開始。畫面中「使用者」的點擊與輕點，是錄影腳本（`scripts/agent-tasks.mjs`）以真實的滑鼠事件送出的，並以繪製的游標標示。

### 西洋棋 — 你下一步，AI 自己回應

![西洋棋：使用者點棋盤走 e4，AI 自己回 e5，接著 Nf3、Nc6](docs/images/chess-exchange.gif)

使用者在棋盤上點擊，先走 e4、再走 Nf3；每一步都會立刻回報給 AI，AI 不用再收到任何訊息就走出 e5 和 Nc6。即時錄製，使用 Claude Haiku 5.5。

### AI 做出一個新的 MUP，然後直接使用

![AI 寫出抽籤轉盤 MUP、放進四個選項並轉動](docs/images/wheel-built-and-spun.gif)

被要求做一個抽籤轉盤時，AI 先讀 MUP 撰寫指南、寫出這個 MUP，由主機驗證並載入，再填入四個午餐選項並轉動（Claude Sonnet 5.5、medium effort，`npm run agent:builder`）。這次錄影中，訊息送出 34.9 秒後 MUP 載入並檢查完成，36.3 秒時選項填好、可以使用。GIF 把約 30 秒的撰寫階段加快為 8 倍播放，其餘都是即時。

### 同一批錄影的更多畫面

| | |
|---|---|
| ![星圖：台南 21:00，標出獵戶座並選取參宿二](docs/images/star-map.jpg)<br>**星圖** — AI 設定地點與時間並標出獵戶座；使用者點一顆星，AI 說出它的名字。 | ![簡報：番茄鐘工作法的六頁簡報，編輯器中的表格頁](docs/images/slides.jpg)<br>**簡報** — AI 做出六頁簡報，含圖表與表格；螢光黃標出它剛改動的地方。 |
| ![PDF 閱讀器：範例課程大綱的評分表，其中一列被框起來](docs/images/pdf-reader.jpg)<br>**PDF 閱讀器** — AI 讀一份虛構的課程大綱，依內容回答並框出那一列。 | ![筆記：讀書會筆記，含比較表、待辦事項與旁註](docs/images/markdown-notes.jpg)<br>**筆記** — AI 寫出含表格與待辦事項的筆記，再加上一則旁註。 |
| ![流程圖：五個節點的購物系統架構](docs/images/diagram.jpg)<br>**流程圖** — 五個節點、四條箭頭，由 MUP 自動排版。 | ![便利貼：九個點子分成三個命名的群組](docs/images/sticky-notes.jpg)<br>**便利貼** — 九個點子分成三個有名稱、有顏色的群組。 |
| ![像素畫板：淺藍底 16×16 畫布上的紅色愛心](docs/images/pixel-art.jpg)<br>**像素畫板** — 一顆 16×16 的愛心，AI 看過預覽後才回覆。 | ![計時器：倒數 6 秒，已到 00:00](docs/images/timer.jpg)<br>**計時器** — 倒數結束時，AI 沒被詢問就先開口提醒。 |

---

## MUP 是什麼？

**MUP** 是一個能嵌入 LLM 聊天介面的互動式 UI 元件。（早期文件與部分程式碼的名稱稱它為 panel。）

它把畫面和功能綁在一起。使用者按按鈕操作，LLM 用 function call 操作，雙方都看得到對方做了什麼：使用者在 MUP 裡的操作會回報給 LLM。

最簡單的 MUP 就是一個 `.html` 檔 — 不用打包、不用框架、不用裝任何東西。

## 為什麼要做這個？

Agentic AI 很強，但現在被鎖在文字指令和開發工具的高牆後面。大多數人根本碰不到。

MUP 把可以點、可以看、可以操作的 UI 直接放進聊天裡 — 不用會寫 prompt，也能使用 AI agent 的能力。

| | 傳統聊天介面 | 加上 MUP |
|---|---|---|
| **使用者怎麼操作** | 打字下指令 | 按按鈕、拉滑桿、即時看到視覺化結果 |
| **工具的回傳結果** | 使用者看不到，只有 LLM 知道 | 雙方都看得到，而且可以互動 |
| **誰能用** | 會下 prompt 的進階使用者 | 所有人 |

## 核心概念

- **共用函式。** 函式可以被 LLM 當 tool 呼叫，也可以被使用者從 UI 觸發。雙方透過同一份程式碼操作同一個狀態。
- **LLM 居中協調。** MUP 之間不直接溝通。LLM 讀取各個 MUP 的輸出，決定下一步要做什麼。
- **就是 HTML。** 寫好 manifest、註冊函式，一個檔案就能上線。
- **即時動作。** 使用者的操作預設只是排進佇列，等 LLM 來讀。MUP 可以在 `notifications.immediate` 列出少數需要立刻回應的動作（走一步棋、計時結束、選取），[獨立 Agent](#獨立-agent) 會馬上把它們交給模型；MCP server 目前還不套用這個欄位。詳見[規格](spec/MUP-Spec.zh-TW.md)。
- **版面提示。** manifest 可以寫 `grid.maxWidth`、`grid.maxHeight` 和 `grid.aspectRatio`，讓 dashboard 自動排版填滿畫面，又不會把計時器拉得過大，或把棋盤壓扁。

## 可用的 MUP

[`mups/`](mups/) 裡有 13 個 MUP，另外還有內建的 Chat。名稱是 dashboard 上顯示的名稱。

| MUP | ID | 功能 |
|---|---|---|
| **簡報** | `mup-slides` | 簡報編輯器：六種主題、四種長寬比、長條／折線／圓餅圖、表格、講者備註、MUP 內的簡報模式、匯出 HTML |
| **PDF 閱讀器** | `mup-pdf-reader` | 可捲動的 PDF 閱覽器：讀取頁面文字、搜尋、框選區域並截成圖片 |
| **筆記** | `mup-markdown` | Markdown 筆記：檔案清單、編輯器、預覽與標註（螢光標記、註解、待辦、問題、重點） |
| **便利貼** | `mup-notes` | 便利貼工作區：顏色、命名群組、匯出 |
| **進度追蹤** | `mup-progress` | 步驟追蹤：等待中、進行中、完成或失敗，含進度與整體進度條 |
| **計時器** | `mup-timer` | 可調整樣式的倒數計時器；時間到會立刻回報給 AI |
| **流程圖** | `mup-diagram` | 自動排版的節點圖（流程圖、心智圖、架構圖），有樹狀、水平、泳道與力導向版面 |
| **語音對話** | `mup-voice` | 說話與聆聽：透過獨立 Agent 使用 OpenAI 語音，其他情況使用瀏覽器內建語音 |
| **鼓機** | `mup-sound-pad` | 16 鍵鼓機與步進音序器，含命名段落，音色在瀏覽器內合成 |
| **和弦鍵盤** | `mup-chord-pad` | 和弦與旋律樂器：三個八度的鍵盤、五種音色、和弦與旋律的時間軸 |
| **西洋棋** | `mup-chess` | 完整規則的西洋棋（合法走法、將軍、將死、逼和、王車易位、吃過路兵、升變、和棋）；支援 SAN、FEN、PGN；使用者走的每一步會立刻回報 |
| **像素畫板** | `mup-pixel-art` | 每邊 4 到 64 像素的畫布、16 色調色盤、形狀、圖樣、匯出 PNG |
| **星圖** | `mup-star-map` | 依地點與時間顯示的星空：325 顆有名字的恆星、39 個星座、17 個深空天體、黃道與銀河（沒有月亮與行星） |

更多早期版本的範例在 [`archive/examples/`](archive/examples/)（遊戲、生產力工具等）。

## 聚焦式開發

如果想一邊跟 Claude 對話、一邊迭代開發單一 MUP（改 `.html` → Chrome 自動 hot reload → 使用者操作 → channel 推回 Claude → 重複），請改用 [`mup-mini-mcp-server`](mup-mini-mcp-server/) — 這是一個 scaffolding 風格的姊妹 server，只載入一個 MUP，只提供 plumbing：hot reload、WebSocket bridge、channel push。沒有目錄、沒有格狀排版、沒有附加功能。

## 文件

- **[規格](spec/MUP-Spec.zh-TW.md)** — 協議定義：manifest、函式、生命週期、錯誤處理
- **[設計哲學](spec/MUP-Philosophy.zh-TW.md)** — 為什麼這樣設計，以及刻意不做的功能
- **[範例集](spec/MUP-Examples.zh-TW.md)** — 範例 MUP 與詳細說明
- **[介面設計標準](docs/DESIGN.md)** — 第 3 版：安靜、近乎單色的介面，只有螢光黃標出 AI 做的事；`mups/` 裡的每個 MUP 都遵循這份標準（英文）
- **[審查紀錄](docs/REVIEW.md)** — 修正內容與驗證範圍

## 安裝

### npm（推薦）

```bash
npm install -g mup-mcp-server
```

或直接執行：

```bash
npx mup-mcp-server --mups-dir ./my-mups
```

也可在 [MCP Server Registry](https://registry.modelcontextprotocol.io/) 找到。

npm 套件不含 `mups/` 裡的 MUP 和開發工具。要用這些，以及要執行 `npm run agent`，請從複製下來的本倉庫操作。

### 從原始碼安裝

```bash
git clone https://github.com/Ricky610329/mup.git
cd mup
npm run setup    # 安裝並編譯兩個伺服器
```

## 獨立 Agent

`mup-agent` 是不需要 MCP client 的主機：它直接呼叫 Anthropic 或 OpenAI API，你在 dashboard 的對話欄和它聊天。它會依要求開啟 MUP，並用 function call 操作。

```bash
cp .env.example .env     # 填入所選 provider 的 key（與 model）
npm run setup            # 只需一次
npm run agent            # 編譯並以 ./mups 啟動，瀏覽器會自動開啟 dashboard
npm run agent:builder    # 同上，而且 agent 可以依要求做出新的 MUP（Claude Sonnet 5.5）
```

- **Provider。** 用 `.env` 的 `MUP_AGENT_PROVIDER=anthropic|openai|fake` 或 `npm run agent -- --provider fake` 選擇（命令列優先）。`fake` 是離線的腳本化 provider，不需要 key。Anthropic 預設的模型是 Claude Haiku 5.5、high effort；`--model` 與 `--effort` 可以只針對這一次執行覆寫。使用 Anthropic provider 時，回覆會邊寫邊顯示；OpenAI provider 則是整段回覆一次顯示。
- **Key。** `anthropic` 需要 `ANTHROPIC_API_KEY`（`ANTHROPIC_MODEL` 與 `ANTHROPIC_EFFORT` 可省略）；`openai` 需要 `OPENAI_API_KEY` 與 `OPENAI_MODEL`（沒有預設 model）。
- **`.env`** 先讀目前目錄，再讀專案根目錄；已存在的環境變數不會被覆蓋。`.env` 已被 git 忽略。
- **其他選項：** `--port <n>`、`--no-open`、`--mups-dir <dir>`（可重複）、`--generated-dir <dir>`、`--no-env-file`。

### 一次執行是怎麼進行的

- **由 agent 決定什麼時候做完。** 一個任務可以有很多步。Agent 會持續呼叫函式，步驟之間說一兩句話，等任務完成，或需要你回答時才停下。它有一個 `wait` 工具（1 到 60 秒），讓你看一下畫面上的內容，例如在星圖裡導覽夜空時，每個停靠點之間暫停。只要一兩個動作的要求，做完就結束。
- **你可以隨時打斷。** Agent 工作時，送出按鈕會變成停止鍵。直接送出新訊息也會結束目前這次執行，並把新訊息當成它接下來要做的事。你操作了要求立即回應的 MUP，或手動開啟、關閉 MUP，agent 會在下一步得知。
- **每次執行的上限。** 上限只用來擋下拖太久的執行；在 `.env` 設定（見 [`.env.example`](.env.example)）。

  | 變數 | 預設值 | 限制 |
  |---|---|---|
  | `MUP_AGENT_MAX_STEPS` | 100 | 一次執行中的模型呼叫數 |
  | `MUP_AGENT_MAX_RUN_SECONDS` | 1200（20 分鐘） | 實際經過的時間，含它自己選擇的暫停 |
  | `MUP_AGENT_MAX_RUN_TOKENS` | 5000000 | 讀入與寫出的 token 總數（provider 有回報用量時才計算） |

- **對話。** 開新對話，對 agent 來說也是全新的開始；從歷史紀錄切回先前的對話，會還原 agent 當時所知道的內容。
- **哪些 MUP 開著。** Agent 每一步都會被告知哪些 MUP 開著、哪些關著，包括你手動做的更動，而且只會呼叫開著的 MUP 的函式。
- **活動紀錄。** 工作時，對話欄只顯示一行（agent 現在在做什麼），點開可以看到各步驟的紀錄。
- **即時動作。** MUP 在 `notifications.immediate` 列出的動作（走一步棋、計時結束、選取）會馬上送到 agent，agent 在該 MUP 裡回應。
- **語音。** 設定了 `OPENAI_API_KEY` 時，語音辨識（`gpt-transcribe`）與語音合成（`gpt-4o-mini-tts`）由主機程序呼叫 OpenAI API，key 不會到瀏覽器；沒有設定時，語音對話 MUP 使用瀏覽器內建語音。模型、聲音與語言可以在 `.env` 更改。
- **做出新的 MUP。** 用 `npm run agent:builder`，agent 可以依要求寫出新的 MUP（`create_panel`）：主機驗證並載入，有錯誤就把具體的訊息回報給模型，直到可以運作。每個 MUP 存成 `mups-generated/` 裡的一個 `.html` 檔（已被 git 忽略），下次啟動時會再載入。

### 一次量測

在最終版本上（2026-11-27），用 Claude Haiku 5.5 跑 14 個任務、各 3 次（開啟 MUP、做簡報、下一輪西洋棋、會結束的計時器等），以執行前就固定、會讀取 MUP 狀態的逐任務正確性檢查判定，結果是：42 次中 41 次正確、41 次乾淨（回合結束時沒有錯誤、沒有碰到步數上限、沒有任何函式呼叫失敗），共 170 次函式呼叫，其中 1 次被拒後模型自行修正，每次執行時間的中位數 8.7 秒。唯一不正確的那次把投影片的步驟寫成標題，固定的檢查沒有計入。這是一次單獨回報的執行，不是倉庫的測試能重現的，任務清單與檢查也沒有放在倉庫裡。想量自己的，請依 [`scripts/agent-tasks.mjs`](scripts/agent-tasks.mjs) 檔頭說明的格式寫一份任務檔（任務可以在最後加一個 `eval` 步驟去讀 MUP 的狀態，這樣能檢查結果是否正確，而不只是沒有出錯）再執行（會呼叫模型，要花錢）：

```bash
npm run build
node scripts/agent-tasks.mjs --tasks my-tasks.json --out ../mup-task-runs --runs 3
# 加上 --record --quality high 可錄 4K 影片（需要 ffmpeg）
```

## 開發與專案結構

需要 Node.js 22.13 以上。在專案根目錄執行：

```bash
npm run setup  # 按 lockfile 安裝並編譯兩個伺服器
npm test       # 編譯、執行兩個伺服器測試，檢查 MUP manifest 與腳本
npm run check  # 只做 manifest 與腳本檢查
```

`npm test` 會執行 `mup-mcp-server` 的 589 個測試、`mup-mini-mcp-server` 的 32 個測試，以及專案檢查（`scripts/check-project.mjs`：每個 manifest 都通過驗證、MUP ID 不重複、每支腳本都能解析、兩個伺服器共用的程式沒有分歧）。

| 路徑 | 用途 |
|---|---|
| `mup-mcp-server/` | Dashboard 主機（MCP server）、獨立 Agent（`src/agent/`）、工作區、資料管線與排程 |
| `mup-mini-mcp-server/` | 單一 MUP 主機、熱更新與 channel 事件 |
| `mups/` | 維護中的 13 個 MUP |
| `mups-generated/` | Agent 做出來的 MUP（第一次使用時建立，已被 git 忽略） |
| `spec/` | 協定文件、schema 與範例 |
| `docs/` | 介面設計標準、審查紀錄、圖示（Lucide，ISC 授權） |
| `scripts/` | 專案檢查與開發工具（見下） |
| `archive/` | 歷史實作與範例 |

`scripts/` 裡的開發工具（需要已編譯的 `mup-mcp-server` 與 Chrome）：

- `panel-shot.mjs` 透過真正的主機在無頭 Chrome 載入 MUP、執行一串呼叫、截圖並回報頁面錯誤。`scripts/panel-calls/<id>.json` 是每個 MUP 的驗收腳本：`node scripts/panel-shot.mjs --panel mup-timer --calls scripts/panel-calls/mup-timer.json --grid 3x3 --out timer.png`
- `agent-tasks.mjs` 用真實模型讓真正的 agent 執行自然語言任務並量測（見上）。
- `check-project.mjs` 是 `npm run check` 執行的 manifest 與腳本檢查。

兩個套件仍可獨立安裝；各自的 `npm test` 會先編譯。CI 在 Node.js 22 執行兩者的測試。[審查紀錄](docs/REVIEW.md) 說明修正內容與驗證範圍。

兩個主機都只綁定 `127.0.0.1`，並檢查本機 UI 的來源。請載入可信任的 MUP：為支援瀏覽器儲存與媒體 API，iframe 使用同源設定，不能作為不可信 HTML 的安全隔離。Dashboard 註冊工作區時會授予目前工作目錄的存取權。

## 快速開始

### 搭配 Claude Code（推薦）

```bash
claude mcp add --transport stdio --scope user mup -- npx mup-mcp-server
```

重啟 Claude Code，瀏覽器會自動開啟 `http://localhost:3200`。打開標題列的「MUP 庫」，把來源資料夾設成放著 MUP `.html` 檔案的資料夾（或啟動 server 時加上 `--mups-dir <資料夾>`），也可以直接使用內建的 Chat。

#### 即時 Channel 模式

MUP 可以透過 channel notification 即時推送互動到 Claude 的對話中。啟動方式：

```bash
claude --dangerously-load-development-channels server:mup
```

這讓 MUP 可以即時將使用者的操作傳遞給 Claude。不加此 flag 時，所有功能仍然正常運作，只是互動會透過 polling 而非即時推送。

### 搭配 Claude Desktop

在 `claude_desktop_config.json` 加入：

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

### 不使用 MCP client

用[獨立 Agent](#獨立-agent)：`npm run setup`，填好 `.env`，執行 `npm run agent`。

## 快速範例

```html
<script type="application/mup-manifest">
{
  "name": "Counter",
  "description": "計數器。使用者按 +/-，LLM 可以設定或讀取數值。",
  "functions": [
    {
      "name": "setCount",
      "description": "將計數器設為指定數值",
      "inputSchema": {
        "type": "object",
        "properties": { "value": { "type": "number" } },
        "required": ["value"]
      }
    },
    {
      "name": "getCount",
      "description": "取得目前的計數器數值",
      "inputSchema": { "type": "object", "properties": {} }
    }
  ]
}
</script>
```

丟進支援 MUP 的 host，直接就能用。

## 架構

```
┌──────────────────────────────────────────┐
│             MUP (.html file)             │
│        manifest + UI + functions         │
└──────────────────┬───────────────────────┘
                   │ loaded by a host
      ┌────────────┼─────────────────┐
      ▼            ▼                 ▼
┌───────────┐ ┌───────────┐ ┌─────────────────┐
│ MCP server│ │ mini      │ │ agent host      │
│ (Claude   │ │ server    │ │ (Anthropic /    │
│ Code /    │ │ (one MUP, │ │ OpenAI API, no  │
│ Desktop)  │ │ hot reload│ │ MCP client)     │
└─────┬─────┘ └─────┬─────┘ └────────┬────────┘
      └─────────────┼────────────────┘
                    │ WebSocket
                    ▼
      ┌─────────────────────────────┐
      │     Browser (127.0.0.1)     │
      │ dashboard: chat + MUPs +    │
      │ workspace (mini: one MUP)   │
      └─────────────────────────────┘
```

MUP 由主機載入，主機透過 WebSocket 把 MUP 顯示在瀏覽器的 dashboard（對話欄、MUP、工作區）；mini server 只在整個畫面顯示一個 MUP。

## Star History

[![Star History Chart](https://api.star-history.com/image?repos=Ricky610329/mup&type=date&legend=top-left)](https://www.star-history.com/?repos=Ricky610329%2Fmup&type=date&legend=top-left)

## 授權

[MIT](LICENSE)
