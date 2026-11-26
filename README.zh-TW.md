# MUP — Model UI Protocol

[![GitHub Stars](https://img.shields.io/github/stars/Ricky610329/mup?style=social)](https://github.com/Ricky610329/mup/stargazers)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[English](README.md)

> 在 LLM 聊天介面裡放進可互動的 UI — 讓每個人都能體驗 agentic AI，不只是開發者。

目前版本：0.2.11 | 協議版本：`mup/2026-03-17`

## 示範

### Slides — AI 即時建立簡報

[![Slides Demo](https://img.youtube.com/vi/GKeDc1DMLH0/maxresdefault.jpg)](https://youtu.be/GKeDc1DMLH0)

Claude 透過 function call 建立完整簡報 — 含圖表、表格、主題切換。

### PDF to Presentation — AI 讀論文、做簡報、上台報告

[![PDF to Presentation Demo](https://img.youtube.com/vi/GviEqEq88b4/maxresdefault.jpg)](https://youtu.be/GviEqEq88b4)

Claude 讀取 AlexNet 論文 PDF、撰寫 Markdown 筆記、與使用者協作截取圖表、建立 19 張投影片（含圖表與表格），最後用面板內閱讀模式逐頁簡報 — 全程語音旁白。

### Sound Pad — AI 從零作曲

[![Sound Pad Demo](https://img.youtube.com/vi/e5JqRT9t5vU/maxresdefault.jpg)](https://youtu.be/e5JqRT9t5vU)

16 個瀏覽器合成樂器，零取樣。Claude 逐層堆疊 electro swing 曲目，旁白透過事件系統精確同步每個段落轉換。

---

## MUP 是什麼？

**MUP** 是一個能嵌入 LLM 聊天介面的互動式 UI 元件。

它把畫面和功能綁在一起。使用者按按鈕操作，LLM 用 function call 操作，雙方即時看到對方做了什麼。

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

## 可用的 MUP

- **Chat** — 內建，隨時可用
- **Slides** — 簡報編輯器，含圖表、表格、主題、閱讀模式、匯出（[示範](https://youtu.be/GKeDc1DMLH0)）
- **PDF Reader** — PDF 閱覽器，支援頁面文字擷取與區域選取/截圖
- **Markdown** — Markdown 工作區，支援標註與文件管理
- **Sound Pad** — 16 鍵合成器，含音序器、獨立音量、事件系統（[示範](https://youtu.be/e5JqRT9t5vU)）
- **Chord Pad** — 音樂理論鍵盤，5 種合成音色、和弦進行與旋律播放
- **Diagram** — 自動排版的節點圖（流程圖、心智圖、架構圖），多種版面演算法
- **Star Map** — 位置感知的互動星空圖，含星座、黃道與銀河
- **Voice** — 語音合成與辨識（Jarvis 模式）
- **Notes** — 便利貼工作區，支援分組、樣式、匯出
- **Pixel Art** — 像素畫板，含形狀、ASCII 模板、填色、PNG 匯出
- **Timer** — 倒數計時 / 碼錶，含事件驅動的完成通知
- **Progress** — 任務進度追蹤
- 更多範例在 [`archive/examples/`](archive/examples/)（遊戲、生產力工具等）

## 聚焦式開發

如果想一邊跟 Claude 對話、一邊迭代開發單一 MUP（改 `.html` → Chrome 自動 hot reload → 使用者操作 → channel 推回 Claude → 重複），請改用 [`mup-mini-mcp-server`](mup-mini-mcp-server/) — 這是一個 scaffolding 風格的姊妹 server，只載入一個 MUP，只提供 plumbing：hot reload、WebSocket bridge、channel push。沒有目錄、沒有格狀面板、沒有附加功能。

## 文件

- **[規格](spec/MUP-Spec.zh-TW.md)** — 協議定義：manifest、函式、生命週期、錯誤處理
- **[設計哲學](spec/MUP-Philosophy.zh-TW.md)** — 為什麼這樣設計，以及刻意不做的功能
- **[範例集](spec/MUP-Examples.zh-TW.md)** — 範例 MUP 與詳細說明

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

### 從原始碼安裝

```bash
git clone https://github.com/Ricky610329/mup.git
cd mup/mup-mcp-server
npm install && npm run build
```

## 獨立 Agent

`mup-agent` 是不需要 MCP client 的主機：它直接呼叫 Anthropic 或 OpenAI API，你在 dashboard 內建的 Chat 面板和它對話。

```bash
cp .env.example .env     # 填入所選 provider 的 key（與 model）
npm run setup            # 只需一次
npm run agent            # 編譯並以 ./mups 啟動，瀏覽器會自動開啟 dashboard
```

- 用 `.env` 的 `MUP_AGENT_PROVIDER=anthropic|openai|fake` 或 `npm run agent -- --provider fake` 選擇 provider（命令列優先）。`fake` 是離線的腳本化 provider，不需要 key。
- `anthropic` 需要 `ANTHROPIC_API_KEY`（`ANTHROPIC_MODEL` 可省略）；`openai` 需要 `OPENAI_API_KEY` 與 `OPENAI_MODEL`（沒有預設 model）。
- `.env` 先讀目前目錄，再讀專案根目錄；已存在的環境變數不會被覆蓋。`.env` 已被 git 忽略。
- 其他選項：`--port <n>`、`--no-open`、`--mups-dir <dir>`（可重複）、`--no-env-file`。

## 開發與專案結構

需要 Node.js 22.13 以上。在專案根目錄執行：

```bash
npm run setup  # 按 lockfile 安裝並編譯兩個伺服器
npm test       # 編譯、執行兩個伺服器測試，檢查 MUP manifest 與腳本
```

| 路徑 | 用途 |
|---|---|
| `mup-mcp-server/` | Dashboard 主機、工作區、資料管線與排程 |
| `mup-mini-mcp-server/` | 單一面板主機、熱更新與 channel 事件 |
| `mups/` | 現行面板與示範，包括基本規則的 Chess（未實作將軍、將死與吃過路兵） |
| `spec/` | 協定文件、schema 與範例 |
| `scripts/` | 專案檢查工具 |
| `archive/` | 歷史實作與範例 |

兩個套件仍可獨立安裝；各自的 `npm test` 會先編譯。CI 在 Node.js 22 執行兩者的測試。[審查紀錄](docs/REVIEW.md) 說明修正內容與驗證範圍。

兩個主機都只綁定 `127.0.0.1`，並檢查本機 UI 的來源。請載入可信任的 MUP：為支援瀏覽器儲存與媒體 API，iframe 使用同源設定，不能作為不可信 HTML 的安全隔離。Dashboard 註冊工作區時會授予目前工作目錄的存取權。

## 快速開始

### 搭配 Claude Code（推薦）

```bash
claude mcp add --transport stdio --scope user mup -- npx mup-mcp-server
```

重啟 Claude Code，瀏覽器會自動開啟 `http://localhost:3200`。用 MUPs 面板載入 MUP `.html` 檔案資料夾，或直接使用內建的 Chat widget。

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
│             MUP（.html 檔案）              │
│        manifest + UI + functions         │
└──────────────────┬───────────────────────┘
                   │ 載入
                   ▼
            ┌──────────────┐
            │  MCP Server  │
            │ (Claude Code │
            │  / Desktop)  │
            └──────┬───────┘
                   │ WebSocket
                   ▼
      ┌─────────────────────────────┐
      │          瀏覽器面板          │
      │  （MUP 格狀面板 + Chat     │
      │    widget + 工作區管理）    │
      └─────────────────────────────┘
```

## Star History

[![Star History Chart](https://api.star-history.com/image?repos=Ricky610329/mup&type=date&legend=top-left)](https://www.star-history.com/?repos=Ricky610329%2Fmup&type=date&legend=top-left)

## 授權

[MIT](LICENSE)
