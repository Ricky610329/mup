# 專案審查紀錄

日期：2026-09-05

本次以兩個現行伺服器、13 個 MUP、CI、npm 套件、manifest/schema 使用方式及開發文件為範圍。保留並納入原有 mini server 未提交修改與 Chess 示範。`archive/` 維持歷史資料，不納入現行套件的更新或測試保證。

## 已修正

| 問題 | 修正與驗證 |
|---|---|
| Chat 將 Markdown 輸出直接插入 HTML，容許事件屬性或危險連結 | 透過本機供應的 DOMPurify 清理訊息與圖片說明；用 DOM 測試驗證注入被移除 |
| 本機伺服器接受外部網頁的 WebSocket，workspace endpoint 允許任意 CORS 來源 | 綁定 loopback，驗證 Host/Origin，移除萬用 CORS；HTTP 與 WebSocket 整合測試 |
| 路徑字串檢查可被 symlink 越界繞過 | 解析真實路徑與尚未建立檔案的父目錄；驗證讀、寫、刪除、掃描與 bundler |
| 舊瀏覽器關閉後清掉新連線；兩個分頁反覆搶連線 | 忽略舊連線的關閉與訊息，取消舊呼叫；被取代的 UI 停止自動重連 |
| Port 啟動失敗未正確回報，WebSocket error 可造成未處理例外 | 啟動 Promise 回報失敗，接住 socket error；驗證 occupied port 與 CLI port 範圍 |
| dashboard 已載入面板忽略熱更新；切換資料夾留下舊 watcher | 更新現有 iframe，關閉舊 MessagePort 與 watcher，忽略舊面板訊息 |
| 未更新 state 的面板，每次呼叫都可能多等 30 秒 | bridge 記住載入完成通知，在 reload/reconnect 時重設 |
| mini 的檔案 watcher 在編輯器 atomic save 後失去追蹤 | 改監看父目錄與目標檔名；驗證連續兩次 rename 儲存 |
| mini 回傳 MUP `data` content 不符合 MCP 工具結果格式 | 將資料序列化為 text；透過真正的 MCP stdio client 驗證 |
| mini 接受未知工具、錯誤參數；熱更新後工具描述無通知 | 驗證 tool name 與 arguments，宣告並傳送 tools/list_changed，載入失敗保留原面板 |
| manifest 僅做型別斷言，壞資料會讓工具描述或 UI 失敗 | 驗證主機會使用的核心欄位、函式名稱、ID、重複函式及 schema 結構；保留既有省略欄位的預設值 |
| 一次性排程在非同步呼叫尚未完成時重複觸發 | await 前移除 listener；clearAll 中止尚未送出的後續呼叫；並行回歸測試 |
| 重新啟用 pipeline 可建立循環；isError 結果被記為成功 | 啟用時檢查循環，正確記錄來源與目標失敗，停用後不再送出下一個呼叫 |
| 空工作區不恢復名稱；舊 metadata 缺 customNames 會失敗 | 容錯恢復、保留空工作區 metadata，移除關閉面板的殘留 layout |
| catalog 與面板共用 manifest；內建面板可能被 HTML 覆寫 | 啟用時複製 manifest，拒絕覆寫內建 MUP，更新重新載入的 catalog，保留 instance 啟用狀態 |
| Chess 描述與實作不符、座標接受不完整或多餘字元 | 明列示範規則限制，嚴格接受 a1–h8 座標 |
| CI 漏測 mini，npm test 可能測到舊 dist | 加入雙套件 CI matrix 與 pretest build；根目錄統一 setup/test/check |
| 主套件 9 項、mini 7 項 production dependency 安全公告 | 在既有 semver 範圍內更新 lockfile；兩者 npm audit 結果為 0 |

## 驗證方式

最終結果：主伺服器 247 項、mini 32 項測試通過（合計 279 項）；兩個 production dependency audit 均為 0 項漏洞。兩個 npm 套件 dry-run 打包通過，發佈內容排除測試檔。

- `npm test`：編譯與執行兩個套件的單元／整合測試。
- `npm run check`：檢查現行 MUP manifest、重複 ID、27 支瀏覽器腳本語法與兩套件共用 helper 的一致性。
- `npm pack --dry-run`：確認兩個套件包含編譯結果與 UI。
- `npm audit --omit=dev`：查詢兩個 production dependency tree。
- `git diff --check`：檢查 patch 空白問題。

## 驗證界線與後續工作

本次沒有可連線的瀏覽器，因此未完成實際畫面、點擊、麥克風與剪貼簿測試。HTTP/WebSocket/MCP 與檔案監看已用整合測試涵蓋；介面仍需要瀏覽器實測。

兩個主機的同源 iframe 支援 localStorage 和媒體 API，並非不可信 HTML 的安全隔離。Dashboard 的 registerWorkspace 仍會授予目前工作目錄存取權。本次加強外部來源與路徑檢查，沒有改成可執行不可信面板的平台。

Manifest 驗證覆蓋主機消費的欄位，並非完整 JSON Schema 驗證器。Chess 是互動示範，仍未實作將軍、將死與吃過路兵。

協定格式參照 [MCP schema](https://modelcontextprotocol.io/specification/2025-11-25/schema)。Claude 自訂 channel 的啟用方式與組織政策參照 [官方 channels reference](https://code.claude.com/docs/en/channels-reference)。
