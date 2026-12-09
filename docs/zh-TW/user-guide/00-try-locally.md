[English](../../user-guide/00-try-locally.md) | 繁體中文

# 00 — 本機試跑

## 你要做的事

不需外部 API 金鑰，直接在本機啟動範例 Backstage 應用、後端與模擬 LLM 伺服器。

## 前提

- 已安裝 Node.js 22 並啟用 Corepack。
- 已在本機取得 `backstage-plugin-ai-chat` 程式碼庫。

## 步驟

1. 安裝相依套件：

   ```bash
   corepack yarn install
   ```

2. 在第一個終端機啟動模擬 LLM 伺服器：

   ```bash
   corepack yarn start:fake-llm
   ```

3. 在第二個終端機啟動 Backstage：

   ```bash
   corepack yarn start
   ```

4. 在瀏覽器開啟 `http://localhost:3000/ai-chat`。
5. 在輸入框送出測試訊息。

## 結果

後端會建立 `Session`、啟動 `Run`，並透過 SSE 串流模擬 LLM 伺服器的回覆。

## 出問題時

- 若埠號 `3000` 或 `7007` 已被佔用，請停止佔用程序後重新執行 `corepack yarn start`。
- 若瀏覽器顯示模型連線錯誤，請確認 `corepack yarn start:fake-llm` 仍在執行。

---

下一篇：[01 — 安裝前後端與設定 LLM](01-install-and-connect.md) ｜ 回到[使用手冊索引](README.md)
