# MUP — Model UI Protocol

版本：`mup/2026-03-17`（草案）

---

# 協議

## 1. MUP 是什麼

**MUP** 是嵌入在 LLM 聊天介面中的互動式 UI 元件。它把視覺介面和可呼叫的函式綁在一起 — 使用者透過 UI 操作它，LLM 透過 function call 操作它，雙方都能看到彼此的動作。

最簡單的 MUP 就是一個 `.html` 檔案 — 不需要建置工具、不需要框架、不需要安裝 SDK。較大的 MUP 可以使用[目錄格式](#12-檔案格式)以提升可維護性。

```
          使用者
         ↗    ↖
    (視覺介面)  (自然語言)
       ↙          ↘
   MUP UI  ←→  LLM
        ↘    ↙
       Host Runtime
```

**核心概念：**

- **共用函式。** manifest 中宣告的函式，LLM 可以當 tool 呼叫，使用者也可以透過 UI 觸發。不是每個函式都需要對應按鈕，也不是每個按鈕都需要對應函式 — 但重疊的部分共用同一份實作。
- **LLM 作為協調者。** MUP 之間不直接通訊。LLM 居中調度：MUP A 的輸出送給 LLM，LLM 決定是否呼叫 MUP B。
- **Host 無關。** 本規格定義 MUP 的格式和通訊協議。Host 怎麼渲染、隔離、管理 MUP 是 host 的事。

---

## 2. 快速開始

一個完整的、可運作的 MUP：

```html
<!DOCTYPE html>
<html>
<head>
  <script type="application/mup-manifest">
  {
    "name": "Counter",
    "description": "一個計數器。使用者點 +/-，LLM 可以設定或讀取數值。",
    "grid": { "minWidth": 1, "minHeight": 1 },
    "functions": [
      {
        "name": "setCount",
        "description": "Set the counter to a specific value",
        "inputSchema": {
          "type": "object",
          "properties": { "value": { "type": "number" } },
          "required": ["value"]
        }
      },
      {
        "name": "getCount",
        "description": "Get the current counter value",
        "inputSchema": { "type": "object", "properties": {} }
      }
    ]
  }
  </script>
</head>
<body>
  <div id="count" style="font-size:48px; text-align:center; padding:20px;">0</div>
  <div style="text-align:center;">
    <button id="dec">−</button>
    <button id="inc">+</button>
  </div>
  <script>
    let count = 0;
    const el = document.getElementById('count');

    document.getElementById('dec').addEventListener('click', () => adjust(-1));
    document.getElementById('inc').addEventListener('click', () => adjust(+1));

    function adjust(delta) {
      count += delta;
      el.textContent = count;
      mup.notifyInteraction(
        delta > 0 ? 'increment' : 'decrement',
        `Counter is now ${count}`,
        { count }
      );
    }

    mup.registerFunction('setCount', async (params) => {
      count = params.value;
      el.textContent = count;
      return { content: [{ type: 'text', text: `Counter set to ${count}` }], isError: false };
    });

    mup.registerFunction('getCount', async () => {
      return { content: [{ type: 'text', text: `Counter is at ${count}` }, { type: 'data', data: { count } }], isError: false };
    });

    mup.onReady(() => {
      mup.updateState(`Counter: ${count}`, { count });
    });
  </script>
</body>
</html>
```

把這個檔案拖進任何 MUP 相容的 host，就可以運作了。（`grid` 是選填的 — 省略則使用 host 預設大小。）

---

## 3. Manifest

每個 MUP 在 `<script type="application/mup-manifest">` 標籤內宣告一個 JSON manifest。這告訴 host 你的 MUP 是什麼、需要多少空間、提供哪些函式。

### 必要欄位

| 欄位 | 型別 | 說明 |
|------|------|------|
| `name` | string | 顯示名稱。會出現在 host UI 中。 |
| `description` | string | 這個 MUP 做什麼。**LLM 會讀這段文字**來決定何時使用你的 MUP。同時為人類和 LLM 撰寫。 |

### 選填欄位

| 欄位 | 型別 | 預設值 | 說明 |
|------|------|--------|------|
| `protocol` | string | 當前版本 | 協議版本（如 `"mup/2026-03-17"`）。 |
| `id` | string | Host 生成 | 唯一識別碼。建議用反向域名（如 `"com.example.my-chart"`）。穩定的 ID 有助於 LLM 在跨 session 時記住你的 MUP。 |
| `version` | string | `"1.0.0"` | MUP 的語意版本。 |
| `grid` | object | Host 預設 | 大小偏好。見 [Grid](#4-grid)。 |
| `functions` | Function[] | `[]` | 可呼叫的函式。省略或空陣列 = 純展示用 MUP。 |
| `permissions` | string[] | `[]` | 需要的瀏覽器權限（如 `["camera", "microphone"]`）。Host 會限制你的容器只能使用宣告的權限。 |
| `author` | string | — | 作者名稱。 |
| `icon` | string | — | 圖示的 URL 或 data URI。 |
| `multiInstance` | boolean | `false` | 允許此 MUP 的多個實例。 |
| `notifications` | object | — | 預設通知層級設定。包含 `level`（`"immediate"` \| `"notify"` \| `"silent"`）和 `overridable`（boolean），另可選 `immediate`（即時傳遞的互動 action 名稱陣列，見「即時動作」）。 |

---

## 4. Grid

`grid` 物件是一個**選填的提示**，告訴 host 你的 MUP 偏好多少空間（以抽象的 grid cell 為單位）。Host 決定最終佈局——可以用 grid、浮動視窗、tab、sidebar 或任何其他排列方式。沒有 `grid` 的 MUP 會得到 host 的預設大小。

```json
{
  "minWidth": 2,
  "minHeight": 2,
  "maxWidth": 4,
  "maxHeight": 3,
  "preferredWidth": 2,
  "preferredHeight": 2,
  "resizable": true
}
```

所有欄位皆為選填：

| 欄位 | 型別 | 預設值 | 說明 |
|------|------|--------|------|
| `minWidth` | integer | 1 | 建議最小欄數（≥ 0） |
| `minHeight` | integer | 1 | 建議最小列數（≥ 0） |
| `maxWidth` | integer | minWidth | 建議最大欄數 |
| `maxHeight` | integer | minHeight | 建議最大列數 |
| `preferredWidth` | integer | minWidth | 理想欄數 |
| `preferredHeight` | integer | minHeight | 理想列數 |
| `resizable` | boolean | false | 提示此 MUP 適合讓使用者調整大小 |

這些是**提示，不是保證**。Host 可能根據可用空間、螢幕大小或自身的佈局策略分配不同的大小。

**Headless MUP：** 設定 `minWidth: 0, minHeight: 0` 表示沒有 UI、只有函式的 MUP。Host 不會為它顯示視覺介面。

---

## 5. 函式

函式是 MUP 的核心。每個函式可被 LLM 呼叫（作為 tool），也可以由你自己的 UI 觸發。

### 在 Manifest 中宣告

```json
{
  "name": "renderChart",
  "description": "Render a chart from the given data",
  "inputSchema": {
    "type": "object",
    "properties": {
      "type": { "type": "string", "enum": ["bar", "line", "pie"] },
      "data": { "type": "array", "items": { "type": "number" } }
    },
    "required": ["type", "data"]
  }
}
```

| 欄位 | 型別 | 必要 | 說明 |
|------|------|------|------|
| `name` | string | 是 | 函式名稱。必須符合 `^[a-zA-Z][a-zA-Z0-9_]*$`。 |
| `description` | string | 是 | 這個函式做什麼。**LLM 會讀這段文字**來決定何時呼叫它。 |
| `inputSchema` | JSON Schema | 是 | 函式參數的 JSON Schema。 |

### Function Result 格式

每個函式必須回傳一個 `FunctionCallResult`：

```typescript
{
  content: ContentItem[];
  isError: boolean;
}
```

每個 `ContentItem` 是以下之一：

| 型別 | 欄位 | 用途 |
|------|------|------|
| `text` | `{ type: "text", text: "..." }` | 人類/LLM 可讀的結果描述 |
| `data` | `{ type: "data", data: {...} }` | 讓 LLM 處理的結構化 JSON 資料 |
| `image` | `{ type: "image", data: "base64...", mimeType: "image/jpeg" }` | 圖片（如相機快照） |

至少包含一個 `text` 項目 — LLM 需要它來理解結果。

---

## 6. 生命週期

MUP 依循固定的階段順序：

```
load → initialize → onReady → active → shutdown → destroyed
```

**規則：**

1. **`registerFunction` 必須在 script 求值時同步呼叫** — 在 host 發送 `initialize` 之前。Host 在初始化時讀取已註冊的函式名稱；遲到的註冊會被忽略。
2. **Host 必須發送 `initialize` 恰好一次**，作為 MUP 載入後的第一個 JSON-RPC 訊息。
3. **Host 在收到 `initialize` 回應之前，不得發送 `functions/call`。** 在此之前的任何函式呼叫都是無效的。
4. **`gracePeriodMs` 到期後，host 可以直接銷毀容器**，不需等待 `notifications/shutdown/complete`。MUP 應盡快完成清理。
5. **`onReady` 在 `initialize` 成功後觸發。** 這是進行初始狀態設定、DOM 渲染和第一次 `updateState` 呼叫的正確時機。

---

## 7. 錯誤處理

### 函式錯誤

如果函式 handler 拋出例外，SDK 會攔截並回傳：

```json
{ "content": [{ "type": "text", "text": "Error: <message>" }], "isError": true }
```

Host 將此轉發給 LLM，讓它可以做出相應反應。

### 無效的函式呼叫

| 情境 | Host 行為 |
|------|----------|
| LLM 呼叫了 manifest 中不存在的函式名稱 | Host 回傳 JSON-RPC 錯誤（`-32601 Method not found`）。呼叫**不會**轉發給 MUP。 |
| `registerFunction` 使用了 manifest 中未宣告的名稱 | Host 應記錄警告。該函式**不可**被呼叫。 |
| 函式呼叫逾時（handler 沒有回應） | Host 可以在實作定義的逾時後回傳 `{ isError: true }`。 |

### 未知方法

雙方都可能遇到不認識的方法 — 例如，MUP 使用了 host 不支援的擴展方法。

- **Host** 收到不認識的 MUP→Host request，必須回傳 JSON-RPC 錯誤碼 `-32601`（Method not found）。
- **MUP** 收到不認識的 Host→MUP request，必須回傳 JSON-RPC 錯誤碼 `-32601`（Method not found）。
- 不認識的 **notification**（無 `id`）雙方應靜默忽略。
- 呼叫方收到 `-32601` 後，應優雅降級（如退回替代行為），而非視為致命錯誤。

### JSON-RPC 錯誤碼

Host 和 MUP 皆應使用標準 JSON-RPC 2.0 錯誤碼：

| 代碼 | 意義 |
|------|------|
| `-32600` | 無效的請求 |
| `-32601` | 方法未找到 |
| `-32603` | 內部錯誤 |

## 8. 安全模型

MUP 採用分層信任模型。**Host 是唯一的權限守門員** — MUP 對 sandbox 之外的一切沒有直接存取權。

### 信任層級

```
LLM / 使用者          ← 最高信任。決定策略。
     ↓ 設定權限
Host（執行環境）       ← 守門員。執行策略，中介所有存取。
     ↓ 批准 / 拒絕
MUP（沙箱化）          ← 零信任。任何事都必須請求。
```

### 原則

1. **MUP 是不受信任的。** MUP 在隔離容器中執行（例如 sandboxed iframe）。它無法直接存取檔案系統、網路或其他 MUP。

2. **所有能力都經過 host。** MUP 使用 `mup.system(action, params)` 請求 host 提供的服務。Host 根據每個 MUP 的權限決定是否執行請求。

3. **權限是被授予的，不是自行宣告的。** Manifest 的 `permissions` 欄位是「請求」，不是「授權」。Host 可以拒絕或過濾它認為不安全的權限。

4. **每個 MUP 獨立隔離。** 每個 MUP 有自己的權限範圍。MUP A 的權限不影響 MUP B。

5. **預設為 session 範圍。** 權限授予在 session 結束後應清除，除非 host 明確選擇持久化。

### Host 的職責

| 職責 | 說明 |
|------|------|
| **沙箱執行** | 在隔離容器中執行每個 MUP，預設無任何能力 |
| **請求中介** | 攔截所有 `system/request` 呼叫，檢查權限，然後執行或拒絕 |
| **權限範圍管理** | 維護每個 MUP 的權限表（如允許的檔案路徑、允許的網域） |
| **速率限制** | 限制每個 MUP 的 system request 頻率（如每秒最多 20 次）防止濫用 |
| **輸入驗證** | 在執行前驗證 MUP 傳來的所有路徑、URL 和參數 |

### MUP 的職責

| 職責 | 說明 |
|------|------|
| **宣告需求** | 在 `manifest.permissions` 中列出需要的權限 |
| **處理拒絕** | 如果 `mup.system()` 回傳錯誤，優雅降級 — 不要崩潰 |
| **最小請求** | 只請求你確實需要的能力 |

### `system/request` 安全流程

```
MUP 呼叫: mup.system('readFile', { path: '/some/file.md' })
  ↓
Host 檢查:
  1. 'readFile' 是已知的 action 嗎？（未知 → error -32601）
  2. 這個 MUP 被允許存取這個路徑嗎？（拒絕 → error）
  3. MUP 是否在速率限制內？（超過 → error）
  4. 路徑是否合法？（path traversal 攻擊 → error）
  ↓
Host 執行 action 並回傳結果。
```

### Spec 定義的 vs. Host 決定的

| Spec 定義（協議層） | Host 決定（實作層） |
|---------------------|---------------------|
| `mup.system()` 作為通用請求機制 | 提供哪些 action（readFile、fetchUrl 等） |
| Manifest `permissions` 作為請求欄位 | 實際授予哪些權限 |
| 每個 MUP 必須隔離的要求 | 如何實現隔離（iframe、VM、container） |
| 被拒絕時優雅處理錯誤 | 速率限制、路徑限制、網域白名單 |

> **給 host 實作者的提示：** 具體的 system actions（如 `readFile`、`writeFile`、`scanDirectory`、`fetchUrl`）是實作選擇，不是協議要求。不同的 host 可以根據其環境提供不同的能力。瀏覽器擴充套件 host 可能提供 `fetchUrl` 但不提供 `readFile`。本地開發 host 可能兩者都提供。生產環境 host 可能都不提供，而完全依賴 LLM 中介存取。

---

# 指引

## 9. SDK 參考

Host 會在你的 MUP 中注入一個全域 `mup` 物件。不需要 import。

### `mup.registerFunction(name, handler)`

註冊 manifest 中宣告的函式。

```javascript
mup.registerFunction('myFunc', async (params, source) => {
  // params: 符合 inputSchema 的物件
  // source: "llm" | "user"
  return { content: [...], isError: false };
});
```

### `mup.onReady(callback)`

Host 完成初始化後呼叫一次。用來設定初始狀態。

```javascript
mup.onReady((params) => {
  // params.gridAllocation = { width, height } — 你被分配到的 grid 大小
  // params.savedState = { ... } — 選用，host 提供的前次狀態（見「狀態持久化」）
  if (params.savedState) {
    restoreFrom(params.savedState);
  }
  mup.updateState('Ready', { initialized: true });
});
```

### `mup.updateState(summary, data?)`

告訴 host 你目前的狀態。Host 會把 `summary` 轉發給 LLM，讓 LLM 隨時知道你的 MUP 在做什麼。

```javascript
mup.updateState('Timer running: 45s remaining', { status: 'running', remaining: 45 });
```

**節流** — host 可能靜默丟棄過於頻繁的呼叫。呼叫頻率應與所回報的資料合理匹配。

### `mup.notifyInteraction(action, summary, data?)`

告訴 host 使用者在你的 UI 中做了什麼。Host 會把 `summary` 轉發給 LLM。

```javascript
mup.notifyInteraction('paint', 'User painted 12 pixels in red', { color: '#ff0000', count: 12 });
```

- `action`：機器可讀的識別碼（如 `"click"`、`"drag"`、`"toggle"`）
- `summary`：LLM 可讀的使用者行為描述
- `data`：選填的結構化資料

#### 通知層級（選用）

MUP 可以在 manifest 中宣告通知層級，控制 host 如何將互動事件傳遞給 LLM：

```json
{
  "notifications": {
    "level": "immediate",
    "overridable": false
  }
}
```

| 層級 | 行為 | 適用場景 |
|------|------|---------|
| `immediate` | Host 即時推送互動給 LLM（例如透過 channel 通知），LLM 應立即回應。 | 聊天、回合制遊戲 |
| `notify` | 互動排隊等待 LLM 主動查詢（如 `checkInteractions`）。**這是預設值。** | 看板更新、繪圖編輯 |
| `silent` | `notifyInteraction` 呼叫完全被忽略，只有 `updateState` 有效。 | 滑桿、小幅度 UI 調整 |

`overridable` 控制 LLM 能否在執行期間動態調整層級（例如使用者說「注意我的操作」，LLM 將 MUP 從 `notify` 升級為 `immediate`）。預設為 `true`。設為 `false` 代表層級不可變更（如聊天面板必須永遠是 `immediate`）。

若 manifest 省略 `notifications`，MUP 預設為 `notify`，且 `overridable: true`。

**防止自我通知：** 當 LLM 呼叫某個 MUP 的函式時，該 MUP 在呼叫期間產生的互動事件應被抑制，避免循環通知。

**即時動作（`notifications.immediate`，選用）：** MUP 可以只把特定的互動動作標為即時，而不必讓它回報的所有互動都變成緊急。`immediate` 是 `action` 名稱的陣列（也就是 `notifyInteraction` 的第一個參數）：

```json
{ "notifications": { "level": "notify", "overridable": true, "immediate": ["user-move"] } }
```

當 MUP 回報的互動，其 `action` 在清單中，支援此欄位的 host 會把這一筆互動當作 `immediate`：立刻交給 LLM，LLM 應立即回應（同一個 MUP 短時間內連續的幾筆會合併成一個回合；如果 LLM 正在進行一段較長的工作，host 會把它交給那段工作，LLM 在下一步就會看到）。無論該 MUP 的層級是什麼都適用，唯一的例外是層級為 `silent`：靜音的 MUP 仍然保持靜音。其他動作照原本的層級傳遞。防止自我通知的規則仍然成立：LLM 呼叫該 MUP 期間及剛結束後，MUP 回報的互動不會被傳遞。請只用在需要立刻回應的少數動作（一步棋、計時結束、一次選取），不要用在一般編輯。不認得此欄位的 host 會直接忽略。Agent host（`mup-agent`）已實作；MCP 入口（`mup-mcp-server`）尚未實作，會依 MUP 的層級處理清單中的動作。

```javascript
// 聊天 MUP：永遠 immediate，不可覆蓋
// manifest: { "notifications": { "level": "immediate", "overridable": false } }
mup.notifyInteraction('message', 'Hello!', { text: 'Hello!' });

// 計數器 MUP：預設（notify），LLM 可升級
mup.notifyInteraction('increment', 'Counter is now 5', { count: 5 });
```

### `mup.system(action, params)`（選用）

請求 host 提供的服務。回傳一個 promise，resolve 為 host 的回應。並非所有 host 都支援 — 請妥善處理錯誤。

```javascript
const results = await mup.system('webSearch', { query: 'MUP protocol' });
```

- `action`：要呼叫的服務（由 host 定義，如 `"webSearch"`、`"fetchUrl"`）
- `params`：action 專屬的參數

這會發送一個 `system/request` JSON-RPC 呼叫給 host。如果 host 不支援該 action，會回傳 `-32601` 錯誤。MUP 應捕捉此錯誤並優雅降級。

---

## 10. 寫好 Description

Manifest 和函式中的 `description` 欄位是 **LLM 唯一看到的東西**。它看不到你的 UI、你的 CSS、你的 HTML。寫 description 時，想像你在向同事解釋這個 MUP 做什麼、每個函式什麼時候該用。

**Manifest description — 好的：**
> A 16×16 pixel art canvas. Users paint by clicking/dragging. LLM can set pixels, draw shapes, or clear the canvas. Both sides work on the same grid.

**Manifest description — 不好的：**
> Pixel art tool.

**Function description — 好的：**
> Take a photo from the camera and return it as a base64 JPEG image. Use this when the user asks you to look at something or analyze what's in front of them.

**Function description — 不好的：**
> Capture photo.

---

## 11. 最佳實踐

### updateState vs. notifyInteraction

| | `updateState` | `notifyInteraction` |
|--|---------------|---------------------|
| **何時** | 狀態改變（計時器跳動、資料載入完成） | 使用者做了什麼（點擊、打字、拖拉） |
| **目的** | 讓 LLM 知道目前狀態 | 告訴 LLM 使用者的動作 |
| **節流** | Host 可丟棄過頻呼叫 | 每個事件，但快速動作請批次處理 |

### 處理並發函式呼叫

Host 可能在上一個呼叫還在執行時再次呼叫你的函式。兩種策略：

1. **排隊** — 用簡單的 promise chain 依序處理。適合函式會修改共享狀態的情況。
2. **冪等** — 每次呼叫都是完整的狀態替換（如 `setPixels` 覆蓋所有像素）。不可能衝突。

避免依賴呼叫順序，或假設同一時間只有一個呼叫在執行。

### 狀態持久化（選用）

Host 可以在不同 session 之間保存 MUP 的狀態，並在重新載入時恢復。這是一個合作機制 — 需要 host 和 MUP 雙方配合。

**運作方式：**

1. **MUP 回報狀態** — 呼叫 `updateState(summary, data)`，其中 `data` 包含恢復所需的所有狀態。這和你平常用來通知 LLM 的呼叫是同一個。

2. **Host 保存 `data`** — host 將最近一次 `updateState` 的 `data` 作為 session 儲存的一部分持久化。

3. **Host 在重新載入時傳回 `savedState`** — 當 host 重新初始化 MUP 時，在 `initialize` 參數中包含 `savedState` 欄位：

```json
{
  "method": "initialize",
  "params": {
    "protocolVersion": "mup/2026-03-17",
    "hostInfo": { "name": "MUP Host", "version": "0.1.0" },
    "gridAllocation": { "width": 2, "height": 2 },
    "savedState": { "count": 42 }
  }
}
```

4. **MUP 恢復** — 在 `onReady` 中檢查 `params.savedState` 並恢復：

```javascript
mup.onReady((params) => {
  if (params.savedState) {
    count = params.savedState.count;
    updateDisplay();
  }
  mup.updateState('Counter: ' + count, { count });
});
```

**規則：**

- `savedState` 在 `initialize` 參數中是**選用的**。MUP 不得假設它一定存在。
- 不支援持久化的 MUP 直接忽略 `savedState`。不需要修改任何程式碼。
- `updateState` 的 `data` 參數應該是**可 JSON 序列化的**，並包含恢復 MUP 視覺和邏輯狀態所需的一切。
- Host 不被要求實作狀態持久化。這是 host 的能力，不是協議要求。

### 保持 MUP 自包含

**單檔 MUP** 應完全自包含 — 內嵌你的 CSS、打包你的 JS、嵌入你的素材。

**目錄 MUP** 將檔案分開以提升可維護性。Host 會解析本地的 `<link>` 和 `<script>` 引用，產生等同自包含的結果。請確保所有本地引用使用 MUP 目錄內的相對路徑。

外部資源的可用性（CDN 腳本、遠端 API）取決於執行環境，不在本規格的範疇內。

### 權限

如果你需要瀏覽器 API（相機、麥克風、地理位置），在 `permissions` 中宣告。Host 只會授予你宣告的權限。不要要求你不需要的權限。

---

## 12. 檔案格式

MUP 可以使用兩種格式撰寫：**單檔**或**目錄**。

### 單檔格式

一個 `.html` 檔案，包含 manifest、樣式、標記和腳本。這是最簡單的格式，適用於小型到中型的 MUP。

```
my-counter.html
```

未在 manifest 中指定 `id` 時，預設 ID 從檔名（去除 `.html` 副檔名）推導：`my-counter.html` → `mup-my-counter`。

### 目錄格式

一個目錄，包含帶有 manifest 的 `index.html` 以及輔助檔案。當單一檔案變得難以維護時使用此格式。

```
my-slides/
  index.html        ← manifest + 標記 + 本地檔案引用
  styles.css
  app.js
```

**規則：**

1. 目錄內必須（MUST）包含一個帶有有效 `<script type="application/mup-manifest">` 區塊的 `index.html`。
2. `index.html` 可以（MAY）使用相對路徑引用本地檔案（例如 `<link href="./styles.css">`、`<script src="./app.js">`）。
3. 引用必須（MUST）使用相對於 MUP 目錄的路徑。引用不得（MUST NOT）跳出目錄（例如 `../` 無效）。
4. Host 必須（MUST）解析所有本地 `<link>` 和 `<script>` 引用，使 MUP 正確運作。解析機制（內嵌、HTTP 提供或其他方式）是 host 的實作細節。
5. 超出靜態 `<link>` 和 `<script>` 標籤的本地檔案存取（例如 `fetch()`、動態 `import()`）不保證（NOT guaranteed）在所有 host 上可用。
6. MUP 目錄內的子目錄屬於該 MUP 的一部分，不是巢狀 MUP。Host 不得（MUST NOT）在已識別的 MUP 目錄內部掃描其他 MUP。
7. 預設 `id` 從目錄名稱推導：`my-slides/` → `mup-my-slides`。

### 格式等價性

從 host 和 LLM 的角度來看，兩種格式在功能上完全等價。目錄 MUP 在所有引用解析後，產生的結果與單檔 MUP 相同。格式的選擇純粹是撰寫上的便利性考量。

---

# 附錄

## 附錄 A：JSON-RPC 2.0（給 host 實作者）

所有 host↔MUP 通訊使用 JSON-RPC 2.0，經由 `MessageChannel`（或等效機制）。SDK 處理序列化 — MUP 作者不需要知道這些。Host 實作者請參考 [JSON-RPC 2.0 規格](https://www.jsonrpc.org/specification)。

### Host → MUP 訊息

| 方法 | 類型 | 說明 |
|------|------|------|
| `initialize` | Request | 載入後的第一個訊息。參數：`protocolVersion`、`hostInfo`、`gridAllocation`、`savedState?`（選用，用於狀態持久化）。MUP 回覆協議版本和資訊。觸發 `onReady`。 |
| `functions/call` | Request | 呼叫已註冊的函式。參數：`name`、`arguments`、`source`（`"llm"` 或 `"user"`）。 |
| `notifications/grid/resize` | Notification | Host 調整了 MUP 的分配空間。參數：`width`、`height`。 |
| `notifications/shutdown` | Notification | Host 即將銷毀容器。參數：`reason`、`gracePeriodMs`。 |

### MUP → Host 訊息

| 方法 | 類型 | 說明 |
|------|------|------|
| `notifications/state/update` | Notification | MUP 狀態變更。參數：`summary`、`data?`。 |
| `notifications/interaction` | Notification | 使用者與 MUP UI 互動。參數：`action`、`summary`、`data?`。 |
| `notifications/shutdown/complete` | Notification | MUP 確認收到關閉通知。無參數。 |
| `system/request` | Request（選用） | 請求 host 服務。參數：`action`、`params`。Host 回傳結果，或在不支援時回傳 `-32601`。 |

## 附錄 B：與 MCP 的比較

MUP 和 MCP 是互補的 — MCP 負責連接 LLM 與後端工具及資料；MUP 負責將互動式 UI 帶給使用者。Host 可以同時支援兩個協議。

| | MCP | MUP |
|--|-----|-----|
| **目的** | 連接 LLM 與資料/工具 | 將互動式 UI 嵌入 LLM 聊天 |
| **有 UI** | 否 | 是 |
| **使用者能互動** | 否 | 是 |
| **執行環境** | 伺服器（任何語言） | 瀏覽器 |
| **格式** | 伺服器程序 | HTML 檔案或目錄 |
| **傳輸** | JSON-RPC 2.0 (stdio/SSE/HTTP) | JSON-RPC 2.0 (MessageChannel) |
| **LLM 看到** | Tool 定義 | Tool 定義 |
| **使用者看到** | 無 | 互動式 UI |
| **瀏覽器 API** | 否 | 是（相機、檔案、音訊、GPU） |

---

## Schema 檔案

MUP manifest 格式的機器可讀定義：

- [`schema/manifest.schema.json`](schema/manifest.schema.json) — 用於 manifest 驗證的 JSON Schema
- [`schema/types.ts`](schema/types.ts) — 完整協議的 TypeScript 型別定義
