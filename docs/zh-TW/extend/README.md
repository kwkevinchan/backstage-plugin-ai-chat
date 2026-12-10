[English](../../extend/README.md) | 繁體中文

# 擴充開發

這一組文件給要擴充 Backstage AI Chat 的外掛開發者。每一篇做一件事，有一個可以複製的完整範例。範例都經過型別檢查，測試也都執行過。

使用手冊說明怎麼設定和使用外掛。這裡說明怎麼寫程式，讓你的外掛和 AI Chat 一起工作。名詞見[名詞表](../glossary.md)，每個匯出的穩定度見[公開介面](../public-interfaces.md)。

## 後端

| 文件                                                         | 你要做的事                                               | 主要介面                                             |
| ------------------------------------------------------------ | -------------------------------------------------------- | ---------------------------------------------------- |
| [寫一個外部 AgentRuntime 模組](agent-runtime.md)             | 讓一個 Agent 的每個 Run 交給你的服務回答                 | `aiChatHarnessExtensionPoint`、`AgentRuntime`        |
| [接上不是內建的模型供應者](model-provider.md)                | 用 AI SDK 的其他供應者，或加一個固定的標頭               | `AiChatModelProviders`、`ModelProviderFactory`       |
| [讓外部 worker 驗證授權並回報進度](async-task-worker.md)     | 寫自己的長任務來源，讓 worker 確認是誰核准的             | `verifyAsyncTaskGrant`                               |

## 前端

| 文件                                                         | 你要做的事                                               | 主要介面                                                       |
| ------------------------------------------------------------ | -------------------------------------------------------- | -------------------------------------------------------------- |
| [為工具結果畫一張自訂卡片](tool-result-views.md)             | 用你的外掛的畫面顯示一個 action 的輸出                   | `AiChatToolResultBlueprint`、`createAiChatToolResultsApi`      |
| [讓使用者在訊息裡引用你的資料](reference-sources.md)         | 在「加入引用」選單加一個來源                             | `AiChatReferenceSourceBlueprint`                               |
| [從你的外掛打開側邊面板並帶入提示](launch-from-your-plugin.md) | 在你的頁面加按鈕，打開對話並帶入提示、實體或引用         | `useAiChatPanel`、`AiChatLauncher`                             |

## 每一篇的結構

1. **什麼時候用，什麼時候不要用**：先確認這是對的做法。
2. **完整範例**：可以複製的程式碼和設定。
3. **逐段說明**：每段程式碼做什麼，以及後端或對話畫面怎麼處理它。
4. **怎麼測**：一個可以執行的測試。
5. **常見錯誤**：情況、原因與處理方式。

## 開始之前

- 你已經照 [01 — 安裝前後端與連接模型](../user-guide/01-install-and-connect.md) 裝好 AI Chat。
- 後端模組的 `pluginId` 是 `ai-chat`。只有這樣，模組才拿得到 `aiChatHarnessExtensionPoint`。
- 前端的範例對新前端系統和舊前端系統各給一種註冊方式。
