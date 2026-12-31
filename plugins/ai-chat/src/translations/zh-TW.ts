/*
 * Copyright 2026 The backstage-plugin-ai-chat Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/** Traditional Chinese, as written in Taiwan. Terms stay in English. */
const messages = {
  'a2aAuth.denied': 'A2A 授權遭到拒絕。要繼續這個任務時，請重新授權。',
  'a2aAuth.expired': 'A2A 授權已過期或已經完成。請重新開始授權。',
  'a2aAuth.failed': 'A2A 授權失敗（{{code}}）。請再試一次。',
  'a2aAuth.issuer': 'A2A 授權的 issuer 驗證失敗。請聯絡管理者。',
  'a2aAuth.missingCode': 'A2A 授權沒有傳回授權碼。請再試一次。',
  'a2aAuth.notCompleted': '無法完成 A2A 授權。請再試一次。',
  'a2aAuth.signIn': '請登入這個外部 agent，才能繼續暫停的任務。',
  'approvalCard.asksForChange': '這個動作會變更資料，你核准之後才會執行。',
  'approvalCard.asksForPage': '允許 AI 讀取你目前瀏覽的頁面內容。',
  'approvalCard.asksForPolicy':
    '管理者的政策要求，執行這個動作前要先經過你核准。',
  'approvalCard.input': '會照下面的內容原樣執行',
  'approvalCard.standalonePage':
    '你在獨立的 AI Chat 頁面，這裡無法擷取其他頁面。要分享某個頁面，請回到那個頁面，在側邊面板按 Allow；或在這裡按 Deny，讓助理在沒有頁面內容的情況下繼續。',
  'artifact.downloadFailed': '無法下載 {{name}}。',
  'artifact.previewFailed': '無法載入 {{name}} 的預覽。',
  'attachments.gone': '{{name}}：圖片已經不存在。',
  'attachments.notUploaded': '{{name}} 沒有上傳成功。',
  'attachments.tooLarge': '這張圖片超過 {{size}} 的大小上限。',
  'attachments.tooMany_one': null,
  'attachments.tooMany_other': '一則訊息最多只能附 {{count}} 張圖片。',
  'attachments.uploadFailed': '無法上傳圖片。',
  'attachments.wrongType': '只能附加 PNG、JPEG、WebP 和 GIF 圖片。',
  'backendError.draftDecided': '這份計畫草稿已經決定過或過期了（{{status}}）。',
  'backendError.draftDecidedOnly': '這份計畫草稿已經決定過或過期了。',
  'backendError.draftEmptySteps': '計畫草稿裡沒有可以執行的步驟。',
  'backendError.draftFormatInvalid': '模型產生的計畫草稿無法解析。',
  'backendError.draftTimeout': '產生計畫草稿的時間超過上限。',
  'backendError.entityDenied': '委派政策不允許以「{{entityRef}}」為目標。',
  'backendError.expiredSessionNotFound': '找不到這個過期的對話。',
  'backendError.imageTooLarge': '一張圖片最多 {{maxBytes}} bytes。',
  'backendError.imageTypeNotSupported':
    '不支援 {{mediaType}} 這種格式。請用 PNG、JPEG、WebP 或 GIF。',
  'backendError.imagesNotSupported': '這個模型不能讀圖片。',
  'backendError.liveSharingDisabled': '管理者不允許持續更新的分享。',
  'backendError.memoryFull':
    '個人記憶已達上限（{{limit}} 筆），剩下的都是長期記憶。請先整理或刪除用不到的記憶，才能再新增。',
  'backendError.memoryTooLong': '一筆記憶最多 {{max}} 個字元。',
  'backendError.modelNotAllowed': '這個 agent 不能使用模型 {{modelId}}。',
  'backendError.pollLimited': '查詢任務狀態太頻繁。請過一分鐘再試。',
  'backendError.runAlreadyActive': '這個對話還有一個執行沒有結束。',
  'backendError.runChanged': '執行的狀態剛剛有變動。請再試一次。',
  'backendError.runNotWaiting': '這個執行已經不用等核准了。',
  'backendError.sessionNotFound': '找不到這個對話。',
  'backendError.shareNotFound': '找不到這個分享。',
  'backendError.signInRequired': '請先完成授權，委派才能取得執行用的憑證。',
  'backendError.signedInSharingDisabled':
    '管理者不允許分享給所有登入的使用者。',
  'backendError.tooManyImageBytes':
    '這次執行的訊息，圖片總共最多 {{max}} bytes。',
  'backendError.tooManyImages': '一則訊息最多 {{max}} 張圖片。',
  'backendError.tooManyPendingImages':
    '這個對話已經有 {{max}} 張圖片還沒放進訊息。',
  'backendError.tooManyReferences': '一則訊息最多 {{max}} 個引用。',
  'backendError.tooManyRuns':
    '你有 {{limit}} 個執行正在進行。請等其中一個結束，或停止一個。',
  'backendError.toolCallNotWaiting': '這個工具呼叫已經決定過了。',
  'backgroundTasks.description': '你所有對話中的委派和非同步任務。',
  'backgroundTasks.empty': '沒有背景任務。',
  'backgroundTasks.stepWaits': '等待核准的步驟：{{title}}',
  'catalogPicker.empty': '找不到 entity。',
  'catalogPicker.searchHint': '用名稱或標題搜尋',
  'composer.hintAfterSend': '送出之後，佇列會在這次執行結束後繼續。',
  'composer.hintWaiting':
    '有動作在等你決定。新訊息只能排進佇列，執行結束後才會送出。',
  'composer.placeholder': '輸入訊息（Enter 送出，Shift+Enter 換行）',
  'composer.placeholderRunning':
    '輸入訊息（Enter 加入這次執行，Ctrl/Cmd+Enter 排進佇列，Shift+Enter 換行）',
  'composer.placeholderWaiting':
    '輸入要排進佇列的訊息（按 Enter 或 Ctrl/Cmd+Enter 排入）',
  'composer.tooLong':
    '訊息超過 {{max}} 字的上限（{{length}} / {{max}}）。請縮短後再送出。',
  'confirmDialog.archiveBody':
    '「{{title}}」有動作在等你核准。封存對話會取消這個核准。',
  'confirmDialog.archiveTitle': '這個對話有等待中的核准，要封存嗎？',
  'confirmDialog.deleteApproval': '這個對話有等待中的核准，刪除時會一併取消。',
  'confirmDialog.deleteArchive':
    '你也可以改成封存，對話就不會出現在使用中的清單。',
  'confirmDialog.deleteBody':
    '這會永久刪除「{{title}}」，包含所有訊息和附件，而且無法復原。',
  'confirmDialog.deleteTitle': '要刪除對話嗎？',
  'contextGauge.critical':
    '{{usage}} — 快要到 context 上限，較早的步驟會自動整理成摘要。',
  'conversation.busyWait': '伺服器忙碌中，正在重試...',
  'conversation.contextTrimmed': '助理讀取的內容已略過較早的部分。',
  'conversation.empty':
    '請直接提問。助理可以用你的身分使用 Backstage 的 action。只讀取資料的 action 會立刻執行；會變更資料的 action，每一個都要先在這裡經過你核准。',
  'conversation.loading': '正在載入對話...',
  'conversation.summarizing': '正在整理較早對話的摘要...',
  'conversation.unread': 'Agent 沒有讀到這則訊息。',
  'conversationList.activeDelegation':
    '這個對話還有進行中的背景委派。請先停止它，或等它結束，再封存或刪除對話。',
  'conversationList.expiredEmpty':
    '沒有過期的對話。超過保存期限而移除的對話會留在這裡，只能讀取。',
  'conversationList.loading': '正在載入對話清單...',
  'conversationList.recentEmpty': '沒有最近的對話',
  'delegationEnd.approvalTimeout': '沒有人在期限內核准這個步驟。',
  'delegationEnd.circuitBreaker': '連續太多步驟失敗，委派已經停止。',
  'delegationEnd.executionTimeout': '委派已達到時間上限。',
  'delegationEnd.planExpired': '計畫在委派開始之前就過期了。',
  'delegationEnd.stepFailed': '有一個步驟失敗了。',
  'delegationEnd.stoppedByUser': '委派已由使用者停止。',
  'delegationEnd.tokenBudgetExceeded': '委派已用完 token 額度。',
  'delegationEnd.toolCallBudgetExceeded': '委派已用完工具呼叫的額度。',
  'delegationEnd.workflowCancelled': '委派的 workflow 已被取消。',
  'delegationEnd.workflowClosedWithoutResult':
    '委派的 workflow 已關閉，但沒有留下結果。',
  'delegationEnd.workflowEndedWithoutResult':
    '委派的 workflow 已結束，但沒有留下結果。',
  'delegationEnd.workflowNotFound': '在 Temporal 找不到委派的 workflow。',
  'delegationEnd.workspaceLost': '步驟執行到一半時，委派的 workspace 遺失了。',
  'delegationPlan.agentLimits':
    'Token、工具呼叫和時間的上限只適用於 agent 步驟。Workflow 步驟和會開 pull request 的步驟用自己的上限。',
  'delegationPlan.noInput': 'Workflow 沒有輸入',
  'delegationPlan.title': '請確認委派的執行計畫',
  'delegationPlan.writeSteps':
    '要求寫入權限 — 這個計畫包含會寫入的步驟或 workflow 步驟',
  'delegationPlan.writeTools':
    '要求寫入權限 — 有 {{number}} 個寫入工具會自動執行，不會再詢問',
  'delegationProposal.failed': '無法提出委派。',
  'delegationProposal.missing': '請補充下列資訊，才能擬定計畫：',
  'delegationProposal.noPlan': '沒有建立委派計畫',
  'delegationProposal.noPlanMissing': '沒有建立委派計畫 — 還需要更多資訊',
  'delegations.authorizationFailed': '委派授權失敗：{{error}}',
  'delegations.offlineTokenRequired':
    '委派授權失敗：身分提供者沒有核發離線權杖。請聯絡管理員檢查 offline_access 的 scope 與 role 設定。',
  'delegations.childWaits': '子 workflow 正在等待核准',
  'delegations.addedByAgent': '這一步是 agent 在你確認計畫之後加的',
  'delegations.childWaitsNamed': '子 workflow 正在等待核准：{{name}}',
  'delegations.dismiss': '關閉委派：{{goal}}',
  'delegations.draftsReadError': '無法載入委派草稿：{{error}}',
  'delegations.followUpHint': '輸入後續指示…',
  'delegations.stepWaits': '等待核准的步驟：{{title}}',
  'diagram.hint': '拖曳可平移 · Ctrl/⌘ + 滾輪可縮放 · 按兩下重設',
  'diagram.inFullscreen': '正在以全螢幕檢視…',
  'diagram.reset': '重設縮放和位置（也可以在圖上按兩下）',
  'directStart.failed': '無法啟動任務。',
  'directStart.required': '必須填寫 {{field}}。',
  'excalidraw.failed': '無法產生 Excalidraw 圖。',
  'excalidraw.invalid': 'Excalidraw 圖的規格無效。',
  'excalidraw.loading': '正在產生圖...',
  'excalidraw.loadingEditor': '正在載入編輯器...',
  'excalidraw.notRendered': '無法顯示 Excalidraw 圖。',
  'excalidraw.resultUnknown': '不知道這次呼叫的結果。',
  'mcpAuth.denied': 'MCP 授權遭到拒絕。要授予存取權時，請重新連線。',
  'mcpAuth.expired': 'MCP 授權已過期或已經完成。請重新開始連線。',
  'mcpAuth.failed': 'MCP 授權失敗（{{code}}）。請再試一次。',
  'mcpAuth.issuer': 'MCP 授權的 issuer 驗證失敗。請聯絡管理者。',
  'mcpAuth.missingCode': 'MCP 授權沒有傳回授權碼。請再試一次。',
  'mcpAuth.notCompleted': '無法完成 MCP 授權。請再試一次。',
  'memories.coreOverflow':
    '核心記憶載入 {{pinned}} 則釘選中的 {{loaded}} 則，其他的仍然可以搜尋',
  'memories.description': '跨對話記住的偏好和背景資訊。',
  'memories.empty': '還沒有個人記憶。可以在上面新增，或請助理幫你記住一件事。',
  'memories.emptyFilter': '沒有符合目前篩選條件的記憶。',
  'memories.full': '記憶已滿。整理或刪除一些之後，才會再儲存新的記憶。',
  'memories.loading': '正在載入個人記憶...',
  'memories.longTermRead': '助理會讀取 {{total}} 則長期記憶中的 {{read}} 則',
  'memories.newHint':
    '例如：回答時一律用簡短的條列，或：我負責維護 service-billing。',
  'memories.pinned': '已釘選 {{pinned}} 則（核心記憶 {{used}} / {{max}} 字）',
  'memories.saved': '已儲存 {{saved}} 則，上限 {{limit}} 則',
  'memoryOrganize.conflict':
    '有些記憶在預覽之後變更了。受影響的項目已取消勾選，你可以套用其他變更。',
  'memoryOrganize.considered':
    '已檢查 {{total}} 則記憶中的 {{considered}} 則。',
  'memoryOrganize.empty': '沒有需要整理的內容。',
  'memoryOrganize.failed': '模型無法整理你的記憶。沒有變更任何內容。',
  'memoryOrganize.running': '正在整理你的記憶...',
  'memoryOrganize.runningDescription':
    '正在檢查已儲存的記憶有沒有重複，以及文字能不能更好。在你套用之前，不會變更任何內容。',
  'mermaid.blocked': '這張圖可能會載入外部資源，因此只顯示程式碼。',
  'mermaid.error': 'Mermaid 語法錯誤：{{error}}',
  'mermaid.invalid': '無效的 Mermaid 語法',
  'modelInputs.earlierOmitted': '已略過較早的對話內容。',
  'modelInputs.empty': '這則回答沒有留下紀錄。',
  'modelInputs.imagesOmitted_one': null,
  'modelInputs.imagesOmitted_other': '已略過 {{number}} 則訊息的圖片。',
  'modelInputs.noImages': '這個模型不讀圖片。',
  'modelInputs.noTools': '沒有工具。',
  'modelInputs.outputsShortened_one': null,
  'modelInputs.outputsShortened_other':
    '已把 {{number}} 個工具的輸出縮短成一行。',
  'modelInputs.readError':
    '無法讀取模型看到的內容。請收合後重新展開，再試一次。',
  'modelInputs.stepsOmitted': '已略過這則回答較早的一些步驟。',
  'modelInputs.summarized': '較早的對話內容由摘要代替。',
  'modelInputs.systemPrompt_one': null,
  'modelInputs.systemPrompt_other':
    '不顯示 agent 的 system prompt（{{number}} 字）。',
  'plan.empty': '沒有步驟',
  'queue.changed': '佇列在別的地方變更過，現在已更新成最新的內容。',
  'queue.draftRecovered':
    '那則訊息已經送出或移除了。你的草稿已移到訊息輸入框。',
  'queue.full': '佇列已滿。請刪除一則排隊中的訊息，或等其中一則送出。',
  'queue.gone': '那則訊息已經送出或移除了。',
  'queue.insertLimit': '這次執行不能再加入訊息。這則訊息會留在佇列裡。',
  'queue.limit': '佇列已滿：最多只能放 {{max}} 則訊息。',
  'queue.newFirst': '新訊息會先送出，接著才是佇列',
  'queue.paused': '佇列已暫停。你按下 Continue 之前，不會送出任何訊息。',
  'queue.pausedCredentials':
    '佇列已暫停。你的登入快要過期；按下 Continue 會改用新的登入。',
  'queue.pausedRunNotCompleted': '佇列已暫停。上一次執行沒有正常結束。',
  'queue.pausedShuttingDown': '佇列已暫停。伺服器當時正在關機。',
  'queue.runCannotTake': '這次執行無法收下這則訊息。請等執行結束後再送一次。',
  'queue.runNotRunning': '這次執行已經不在進行，佇列也已更新成最新的內容。',
  'queue.sendNowHint': '把這則訊息加入正在進行的執行',
  'queue.tooLong': '訊息超過 {{max}} 字的上限（{{length}} / {{max}}）。',
  'queue.waiting': 'Agent 還沒讀到這則訊息，下一個步驟就會讀。',
  'recipientSearch.empty':
    '沒有符合的結果。你只能找到自己在 catalog 裡看得到的 entity。',
  'recipientSearch.error': '無法搜尋分享對象：{{error}}',
  'recipientSearch.hint': '用名稱搜尋使用者或群組',
  'recipientSearch.truncated': '還有其他符合的結果。請輸入更完整的名稱。',
  'references.limit': '一則訊息最多只能帶 {{max}} 個參考資料。',
  'references.sourceFailed': '這個來源目前無法使用。',
  'request.busy': '伺服器忙碌中。請稍後再試。',
  'runEnd.contentFilter': '模型拒絕回答，或模型伺服器過濾了這則回答的一部分。',
  'runEnd.modelContentFilter': '模型拒絕回答，或模型伺服器過濾了回答。',
  'runEnd.modelEmpty': '模型沒有給出回答。',
  'runEnd.modelInterrupted': '回答還沒完成，和模型伺服器的連線就中斷了。',
  'runEnd.modelInvalidResponse': '模型伺服器傳回的回答無法讀取。',
  'runEnd.modelOutputLimit': '模型還沒給出回答，就達到輸出上限。',
  'runEnd.modelRateLimited': '模型伺服器收到太多請求。請稍候再重試。',
  'runEnd.modelRejected':
    '模型伺服器拒絕了這次請求。如果再發生，請聯絡管理者。',
  'runEnd.modelServerError': '模型伺服器發生錯誤。',
  'runEnd.modelTimeout': '模型伺服器沒有在時限內回應。',
  'runEnd.modelUnreachable': '無法連線到模型伺服器。',
  'runEnd.outputLimit': '回答不完整：模型達到輸出上限。',
  'runEnd.stopped': '上一次執行還沒給出回答就停止了。',
  'runEnd.stoppedShared': '執行已停止。',
  'shareBanner.expired': '過期的對話（{{time}} 移除）— 只能讀取',
  'shareBanner.live': '即時分享的對話 — 只能讀取',
  'shareBanner.liveUntil': '即時分享的對話（{{time}} 到期）— 只能讀取',
  'shareBanner.liveWith': '正在即時分享給：',
  'shareBanner.snapshot': '分享的快照 — 只能讀取',
  'shareBanner.snapshotOf': '分享的快照（{{time}}）— 只能讀取',
  'shareDialog.copies':
    '對方可以把這個對話複製到自己的對話。複製出去的訊息、計畫、圖片、參考資料，以及每則訊息送出時所在的頁面，都無法收回。',
  'shareDialog.copyFailed': '無法複製對話連結。',
  'shareDialog.group': '分享給群組時，之後才加入群組的人也看得到這個對話。',
  'shareDialog.readError': '無法載入分享清單：{{error}}',
  'shareDialog.references':
    '就算沒有包含工具輸出，附在訊息上的參考資料還是會一起分享。',
  'shareDialog.signedIn':
    '只要能登入 Backstage 而且有連結，任何人都能讀這個對話，包括之後才加入的人。',
  'shareDialog.signedInToolOutputs':
    '他們會看到用你的權限取得的工具輸出，就算他們自己沒有那些權限。',
  'shareDialog.toolOutputs': '對方會看到用你的權限取得的工具輸出。',
  'shares.readError': '無法載入分享清單：{{error}}',
  'summary.note':
    '助理會讀這份摘要，代替到你第 {{number}} 則訊息為止的對話內容。',
  'summary.noteFirst': '助理會讀這份摘要，代替到你第一則訊息為止的對話內容。',
  'techDocsPicker.empty': '找不到 TechDocs 頁面。',
  'techDocsPicker.searchHint': '搜尋文件頁面',
  'toolCall.allowed': '已允許。',
  'toolCall.allowedBlocked': '已允許，但被擋下：{{reason}}。',
  'toolCall.allowedBy': '{{user}} 在 {{time}} 允許。',
  'toolCall.allowedByBlocked':
    '{{user}} 在 {{time}} 允許，但被擋下：{{reason}}。',
  'toolCall.approvalExpired': '這次呼叫還沒執行，核准就過期了。',
  'toolCall.autoApproved': '已自動核准。',
  'toolCall.autoApprovedBlocked': '已自動核准，但被擋下：{{reason}}。',
  'toolCall.blocked': '已擋下：{{reason}}。',
  'toolCall.denied': '已拒絕。',
  'toolCall.deniedBy': '{{user}} 在 {{time}} 拒絕。',
  'toolCall.invisibleCharacters':
    '輸入含有看不見的字元，下面會以 \\uXXXX 顯示。',
  'toolCall.listedSources': '列出了可用的工具來源',
  'toolCall.listedTools': '列出了 {{sources}} 的工具',
  'toolCall.loaded_one': null,
  'toolCall.loaded_other': '載入了 {{count}} 個工具：{{names}}',
  'toolCall.notRun': '這次呼叫還沒執行，整次執行就結束了。',
  'toolCall.reasonEarlierWrite': '這個步驟裡較早的寫入逾時',
  'toolCall.reasonHook': 'hook 不允許',
  'toolCall.reasonPolicy': '政策不允許',
  'toolCall.reasonRunLimit': '達到這次執行的呼叫上限',
  'toolCall.reasonStepLimit': '達到這個步驟的工具呼叫上限',
  'toolCall.resultUnknown': '這次呼叫可能已經執行，但沒有儲存結果。',
  'toolCall.searched_one': null,
  'toolCall.searched_other': '搜尋了工具（{{count}} 個符合）',
  'toolError.answerCutOff': '回答被截斷，所以沒有執行這個呼叫。',
  'toolError.failed': '工具呼叫失敗。',
  'toolError.hookFailed': '工具呼叫之後，有一個 hook 失敗了。',
  'toolError.noResult': '工具沒有傳回結果。',
  'toolError.reported': '工具回報錯誤。',
  'toolError.timeout': '工具沒有在 {{seconds}} 秒內回應。',
  'toolError.timeoutWrite':
    '工具沒有在 {{seconds}} 秒內回應。變更可能已經生效，所以不會再執行一次。',
  'toolsets.egress': '會把資料送到外部',
  'toolsets.onDemand_one': null,
  'toolsets.onDemand_other': '{{count}} 個工具。助理只在需要時才會載入工具。',
  'workSteps.done_one': null,
  'workSteps.done_other': '執行了 {{count}} 次工具呼叫',
  'workSteps.running_one': null,
  'workSteps.running_other': '執行中（{{count}} 次工具呼叫）',
};

export default messages;
