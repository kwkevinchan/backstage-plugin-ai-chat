[English](../../reference/configuration.md) | 繁體中文

# 設定參考

所有後端設定都位於 `app-config.yaml` 的 `aiChat` 鍵下，並由 `plugins/ai-chat-backend/config.d.ts` 驗證。

## `aiChat` 頂層設定鍵

| 鍵名                         | 必填 | 用途                                                                                 |
| ---------------------------- | ---- | ------------------------------------------------------------------------------------ |
| `aiChat.llm`                 | 是   | 主 LLM 供應商（`openai`、`anthropic` 或自訂供應商）、API 金鑰、端點與模型名稱。      |
| `aiChat.models`              | 否   | 具名模型設定檔，可指定 token 預算、速率限制與推理參數。                              |
| `aiChat.maxSteps`            | 否   | 單次 `Run` 最多執行的模型與工具迭代步數。                                            |
| `aiChat.maxToolCallsPerRun`  | 否   | 單次 `Run` 最多呼叫的工具總次數。                                                    |
| `aiChat.maxToolCallsPerStep` | 否   | 單一步驟內最多同時呼叫的工具數。                                                     |
| `aiChat.readConcurrency`     | 否   | 單一步驟內唯讀工具的最大並行數。                                                     |
| `aiChat.toolTimeoutSeconds`  | 否   | 單一工具執行的逾時秒數。                                                             |
| `aiChat.runsPerUser`         | 否   | 每位使用者同時可執行的最大 Run 數量。                                                |
| `aiChat.concurrentRunsLimit` | 否   | 單一後端 replica 同時可執行的最大 Run 數量。超出上限回傳 HTTP 503 與 `Retry-After`。 |
| `aiChat.runTimeoutSeconds`   | 否   | 單次 `Run` 最長執行秒數，逾時即自動取消。                                            |
| `aiChat.context`             | 否   | 上下文 token 預算、近期步驟保留數與 Context Provider 開關。                          |
| `aiChat.input`               | 否   | 輸入長度限制、訊息佇列上限與附件上傳限制。                                           |
| `aiChat.systemPrompt`        | 否   | Agent 未覆寫時套用的預設系統提示詞。                                                 |
| `aiChat.toolsets`            | 否   | 內建工具與 Backstage Actions 工具集的啟用與公開規則。                                |
| `aiChat.policy`              | 否   | 工具核准策略（`allow`、`ask`、`deny`），支援全域預設與逐工具設定。                   |
| `aiChat.mcp`                 | 否   | 全域 MCP 用戶端逾時、重試限制與工具結構異動稽核設定。                                |
| `aiChat.mcpServers`          | 否   | 遠端 MCP 伺服器清冊（`streamable-http` 或 `sse`）與驗證標頭。                        |
| `aiChat.sharing`             | 否   | 對話分享開關、受分享人數上限與工具輸出分享預設值。                                   |
| `aiChat.agents`              | 否   | 具名 Agent 定義、系統提示詞、工具集，以及選用 `runtime`／`runtimeConfig`。           |
| `aiChat.maxToolOutputChars`  | 否   | 單筆 `tool_result` 寫入前的字元數硬上限。                                            |
| `aiChat.toolOutput`          | 否   | `tool_result` 儲存與送往模型前的 PII 與密鑰遮蔽規則。                                |
| `aiChat.writesPerMinute`     | 否   | 每位使用者每分鐘的寫入核准與寫入操作滑動視窗上限。                                   |
| `aiChat.retention`           | 否   | Session 保存天數、過期快照保留天數與背景清理排程。                                   |
| `aiChat.notifications`       | 否   | 與 Backstage Notifications 整合，發送完成與待核准通知。                              |
| `aiChat.skills`              | 否   | 提供 Markdown Skill 套件的本機目錄或來源設定。                                       |
| `aiChat.attachments`         | 否   | 附件儲存後端（`database` 或 `s3`）、儲存桶設定與檔案大小上限。                       |
| `aiChat.asyncTasks`          | 否   | 長任務預設範本（`temporal`、`a2a`）、自訂工具對應與輪詢間隔。                        |

## 安全限制

- 正式環境不得在 MCP 伺服器或外部 `AgentRuntime` 端點設定 `allowPrivateAddresses: true`。開放私網位址會繞過 SSRF 防護。
- `aiChat.llm.apiKey` 與外部執行時期權杖必須透過環境變數（`${...}`）注入，不得寫死在 YAML 檔案中。

## 完整設定範例

後端測試套件（`plugins/ai-chat-backend/src/config.test.ts`）會直接以 `readAiChatConfig` 與 `ConfigAgentCatalog` 驗證下列 YAML 區塊：

```yaml
# app-config.yaml
aiChat:
  llm:
    provider: openai-compatible
    baseUrl: https://api.openai.com/v1
    apiKey: ${AI_CHAT_API_KEY}
    model: gpt-4o-mini
    timeoutSeconds: 120
    images: false
    parallelToolCalls: false
    requestsPerMinute: 60
    reportUsage: true
  models:
    small:
      baseUrl: https://llm.example.com/v1
      apiKey: ${AI_CHAT_SMALL_API_KEY}
      model: some-small-model
  systemPrompt: |
    You help the platform team of example.com.
  toolsets:
    catalog:
      title: Catalog
      actions: ['catalog:*']
      exclude: ['catalog:unregister-*']
      default: true
    temporal:
      actions: ['temporal:*']
      default: true
    web:
      actions: ['web:*']
      egress: true
  policy:
    'catalog:get-entity': allow
    'temporal:terminate-workflow': deny
  agents:
    default:
      title: Backstage Agent
      toolsets: [catalog]
    sre:
      title: SRE Agent
      systemPrompt: You help the on-call engineer of example.com. Write a plan first, and cite the source.
      toolsets: [catalog, temporal]
      # skills: [deploy-failure, rollback]
      model: default
      planning: required
  maxSteps: 10
  maxToolCallsPerRun: 30
  runTimeoutSeconds: 300
  maxToolCallsPerStep: 8
  readConcurrency: 4
  toolTimeoutSeconds: 60
  runsPerUser: 3
  concurrentRunsLimit: 10
  context:
    tokenBudget: 100000
    keepRecentSteps: 6
  maxToolOutputChars: 20000
  toolOutput:
    '*':
      redact: [password, token]
    'catalog:get-entity':
      maxOutputChars: 4000
  writesPerMinute: 20
  input:
    insert:
      maxPerRun: 5
    queue:
      maxMessages: 5
    images:
      maxPerMessage: 4
      maxBytes: 5242880
      maxBytesPerInput: 20971520
      maxPendingPerSession: 12
      tokensPerImage: 1600
  sharing:
    live:
      enabled: true
      defaultHours: 24
      maxHours: 72
  retention:
    days: 90
    expired:
      store: none
      s3:
        bucket: ai-chat-sessions
        prefix: expired/
  notifications:
    linkPath: /ai-chat
  attachments:
    store: database
    s3:
      bucket: ai-chat-images
      prefix: ai-chat/
      endpoint: https://minio.example.com
      region: us-east-1
      forcePathStyle: true

backend:
  actions:
    pluginSources:
      - catalog
      - temporal
```
