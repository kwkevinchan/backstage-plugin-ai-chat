[English](../../user-guide/20-manage-many-tools.md) | 繁體中文

# 20 — 接很多工具與 Skill 綁定工具

## 你要做的事

當 AI Chat 接上數十甚至上百個 Backstage action 與 MCP 伺服器工具時，同時壓低每步的系統提示詞 token 消耗、保留廠商端原生 JSON Schema 參數檢查，並讓 Skill 一次帶出業務 SOP 與領域工具。

**什麼時候用**

- 你接了多個 Backstage action 外掛或大型 MCP 伺服器（GitHub、Jira、Kubernetes、內部平台）。
- 你希望模型呼叫 `load_skill` 讀完 SOP 的同時，該領域的工具就直接進入原生 `tools`。
- 你想把少數高頻工具固定常駐，或針對特定模型退回每步全送所有工具。

**什麼時候不要用**

- 你想控制誰能呼叫某個工具或要不要核准。漸進式工具載入只決定工具 schema _何時_ 送給模型；權限、`aiChat.toolsets`、`aiChat.policy` 與核准卡全部照舊，絕不因此多開權限。

## 運作方式

預設設定下（`aiChat.toolLoading.alwaysLoad: []`），AI Chat 會將可用工具分成三層：

1. **固定常駐原生工具**：核心內建工具（`update_plan`、有 Skill 時的 `load_skill`、開啟委派時的 `propose_delegation` 和 `list_delegation_workspaces`、開啟頁面大綱時的 `read_current_page`、目錄非空時的 `load_tools`）加上命中 `aiChat.toolLoading.alwaysLoad` 的工具。
2. **Skill 綁定領域工具（建議主力做法）**：Skill 可在 `SKILL.md` frontmatter、Catalog `AiResource` 的 `spec.tools` 或後端 `addSkill()` 宣告 `tools` 樣式。模型呼叫 `load_skill` 取得 SOP 時，符合樣式且經權限與工具集過濾後的工具會在下一步直接進入原生 `tools`（受 `maxLoadedTools` 上限保護）。若某個來源的所有隨需工具都已被可用 Skill 涵蓋，目錄會直接壓成單行 `prefer load_skill(...)` 指標。
3. **隨需工具目錄與關鍵字搜尋（`load_tools`）**：其餘工具壓成系統前綴裡的精簡目錄（上限 2,000 token，依來源自動三級壓縮）。模型呼叫 `load_tools({ query, limit })` 可在記憶體內以加權 BM25 搜尋工具 id、標題、說明與參數（支援英文切詞與中日韓查詢），只回傳符合清單（`matches`）而不自動啟用；呼叫 `load_tools({ ids })` 則可依完整工具 id、唯一短名或小型來源（`<= 10` 個工具）直接啟用進入原生 `tools`，大型來源（`> 10` 個工具）會先回傳清單（超長自動降級為純 id 陣列），再讓模型挑選需要的工具。

動態揭露的工具會保留在整個對話中（包含對話摘要與 Retry），並受 `maxLoadedTools`（預設 `40`）與 30% schema token 占比上限以 LRU 淘汰保護（觸及上限或發生淘汰時，會在回應中透過 `overflowTools` 與 `note` 誠實回報）；Fork 複製新對話時則重置為乾淨狀態。

## 步驟

### 1. 在 Skill 綁定領域工具

在本地目錄的 `SKILL.md` frontmatter 加入 `tools`（最多 50 條樣式，語法同 `toolsets.actions`）：

```markdown
---
name: k8s-ops
description: 查詢與排查 Kubernetes 叢集、Pod 與部署問題。
tools:
  - 'k8s:*'
  - 'catalog:get-catalog-entity'
---

1. 提出任何變更前，先檢查 Pod 狀態與近期重啟紀錄。
2. 讀取日誌與事件找出根本原因。
```

若使用 Backstage Catalog `AiResource`（採延遲讀取 `SKILL.md`），請在實體 YAML 的 `spec.tools` 宣告，讓清單在載入前就能顯示工具數：

```yaml
apiVersion: backstage.io/v1alpha1
kind: AiResource
metadata:
  name: k8s-ops
spec:
  type: skill
  description: 查詢與排查 Kubernetes 叢集、Pod 與部署問題。
  tools:
    - 'k8s:*'
    - 'catalog:get-catalog-entity'
```

若單一 Skill 命中的工具數超過 `maxLoadedTools`，`load_skill` 不會硬塞全部，而是改以 `overflowTools` 回傳清單，請模型再用 `load_tools` 挑本次需要的工具。

### 2. 選填：固定常用工具或補提示說明

不設 `alwaysLoad` 時，所有非內建工具預設進入隨需目錄（零設定）。若安裝規模較小且尚未撰寫 Skill，可挑幾個最高頻的唯讀工具放進白名單，省去第一輪的 `load_tools` 步驟：

```yaml
aiChat:
  toolLoading:
    alwaysLoad:
      - 'catalog:get-catalog-entity'
      - 'ai-chat:knowledge.search'
      - 'ai-chat:knowledge.read_section'
      - 'temporal:list-workflows'
      - 'temporal:get-workflow'
    hints:
      acme: '內部部署平台：重跑部署、回復版本'
      'acme:op_17': '重啟指定環境的服務'
    maxLoadedTools: 40
```

- 若 `alwaysLoad` 樣式或 `hints` 鍵未對應到任何已知工具，每個程序會記錄一次 `warn`（於工具集與權限過濾前比對；斷線的 MCP 伺服器會自動略過）。
- 單一模型在 `aiChat.llm.toolLoading` 或 `aiChat.models.<id>.toolLoading` 的 `alwaysLoad` 會**整份取代**全域設定（不會合併）。

### 3. 逃生口：回復每步全送所有工具（0.5.0 行為）

若要全域關閉隨需目錄、每一步都直接送出所有工具，設定 `alwaysLoad: ['*']`：

```yaml
aiChat:
  toolLoading:
    alwaysLoad: ['*']
```

或僅針對單一模型設定：

```yaml
aiChat:
  models:
    small-model:
      model: small-chat
      baseUrl: https://llm.example.com/v1
      toolLoading:
        alwaysLoad: ['*']
```

若在 `aiChat.policy` 將 `load_tools` 設為 `deny`，也會自動退回每步全送所有工具，避免未列白名單的工具變成無法呼叫；將 `load_tools` 設為 `ask` 則會在啟動時寫 `warn` 並忽略。

### 4. 選填：調整目錄開頭說明與安全提醒

可用 `aiChat.prompts.toolDirectoryUsage`（1–4000 字非空字串）與 `aiChat.prompts.toolDirectoryNotice`（`true`、自訂字串或 `false`）調整或關閉目錄開頭文字，詳見[內建 Prompt 原文參考](../reference/built-in-prompts.md)。

## 結果

- 在 **Toolsets** 面板裡會多出一行提示（`N tools. The assistant loads a tool only when it needs it.`），切換工具集或模型時自動更新。
- 對話時間軸裡，`load_tools` 會以內建工具列顯示（例如 `Loaded 2 tools: Create issue, List issues`、`Listed tools of k8s` 或 `Searched tools (3 matches)`）；`load_skill` 若一併解鎖了工具，會附註 `(+N tools)`。
- 核准卡、寫入配額、稽核紀錄、自訂工具結果元件與 **What the model saw** 維持原有行為不變。

---

上一篇：[19 — 把工作委派給程式代理](19-delegate-work.md) ｜ 回到[使用手冊索引](README.md)
