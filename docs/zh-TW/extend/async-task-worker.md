[English](../../extend/async-task-worker.md) | 繁體中文

# 讓外部 worker 驗證授權並回報進度

- **主要介面**：`verifyAsyncTaskGrant`（`@kwkevinchan/backstage-plugin-ai-chat-common`）、`aiChat.asyncTasks.<來源 id>`
- **程式位置**：`plugins/ai-chat-common/src/asyncTaskGrant.ts#verifyAsyncTaskGrant`、`plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway`、`plugins/ai-chat-backend/src/config/asyncTasks.ts#readAsyncTasks`、`plugins/ai-chat-backend/src/adapters/asyncTasks/mapTask.ts#progressOf`

長任務是一件交給外部系統做的工作。模型呼叫一個派出 action，使用者核准後，後端派出任務，Run 不等它做完。對話畫面顯示一張進度卡片，後端用一個讀狀態的 action 更新它。[10 — 把長任務交給 Temporal 或 A2A](../user-guide/10-async-tasks.md) 說明怎麼設定現成的 Temporal 和 A2A 來源。這一篇寫你自己的來源，並讓執行任務的 worker 確認：這個任務是哪位使用者要求、哪位使用者核准的。

範例是一個工作佇列：

- `jobs:start-job` 把一個工作放進佇列。
- `jobs:get-job` 讀一個工作的狀態和進度。
- 一個 worker 從佇列取出工作，先用 `verifyAsyncTaskGrant` 檢查授權，才開始做。

## 什麼時候用，什麼時候不要用

**什麼時候用**

- 你有一個會跑很久的工作，例如重新啟動服務、跑一次遷移。它有兩個 Backstage action：一個開始，一個讀狀態。
- 執行工作的 worker 要知道是誰核准的，而且要拒絕沒有經過核准的請求。

**什麼時候不要用**

- 工作是 Temporal workflow 或 A2A 任務：用 `preset: temporal` 或 `preset: a2a`，見 [10 — 把長任務交給 Temporal 或 A2A](../user-guide/10-async-tasks.md)。`humanIdentity` 的用法和這一篇相同。
- 工作幾秒就做完：用一般的 action，讓 Run 等結果。
- 你要用 OAuth 或使用者的 token 呼叫下游：授權不是 OAuth，也不帶使用者的 token。它只證明一次核准。

## 完整範例

### 後端：兩個 action

`src/queue.ts`：

```ts
/** A job as the start action puts it on the queue. */
export type QueuedJob = { jobId: string; service: string; grant?: string };

/** What `jobs:get-job` returns. */
export type JobStatus = {
  status: 'queued' | 'running' | 'done' | 'failed';
  summary?: string;
  error?: string;
  step?: { name: string; done: number; total: number };
  links?: { name: string; url: string }[];
};

/** The queue between the actions and the worker, for example a database table. */
export interface JobQueue {
  add(job: QueuedJob): Promise<void>;
  status(jobId: string): Promise<JobStatus>;
}
```

`src/plugin.ts`：

```ts
import { createBackendPlugin } from '@backstage/backend-plugin-api';
import { actionsRegistryServiceRef } from '@backstage/backend-plugin-api/alpha';
import type { JobQueue } from './queue';

/**
 * The actions of a job runner: `jobs:start-job` puts a job on the queue,
 * `jobs:get-job` reads where it is. The worker that takes the job off the
 * queue does the work.
 */
export function createJobsPlugin(queue: JobQueue) {
  return createBackendPlugin({
    pluginId: 'jobs',
    register(env) {
      env.registerInit({
        deps: { actionsRegistry: actionsRegistryServiceRef },
        async init({ actionsRegistry }) {
          actionsRegistry.register({
            name: 'start-job',
            title: 'Start a job',
            description:
              'Starts a maintenance job. The job runs in the background.',
            attributes: {
              readOnly: false,
              destructive: false,
              idempotent: false,
            },
            schema: {
              input: z =>
                z.object({
                  jobId: z
                    .string()
                    .describe('A new id for the job, for example restart-42'),
                  service: z.string().describe('The service to restart'),
                  aiChat: z.record(z.string(), z.unknown()).optional(),
                  aiChatGrant: z.string().optional(),
                }),
              output: z => z.object({ jobId: z.string(), url: z.string() }),
            },
            action: async ({ input }) => {
              await queue.add({
                jobId: input.jobId,
                service: input.service,
                grant: input.aiChatGrant,
              });
              return {
                output: {
                  jobId: input.jobId,
                  url: `https://jobs.example.com/jobs/${input.jobId}`,
                },
              };
            },
          });

          actionsRegistry.register({
            name: 'get-job',
            title: 'Read a job',
            description: 'Reads the status and the progress of a job.',
            attributes: { readOnly: true, idempotent: true },
            schema: {
              input: z => z.object({ jobId: z.string() }),
              output: z =>
                z.object({
                  status: z.enum(['queued', 'running', 'done', 'failed']),
                  summary: z.string().optional(),
                  error: z.string().optional(),
                  step: z
                    .object({
                      name: z.string(),
                      done: z.number(),
                      total: z.number(),
                    })
                    .optional(),
                  links: z
                    .array(z.object({ name: z.string(), url: z.string() }))
                    .optional(),
                }),
            },
            action: async ({ input }) => ({
              output: await queue.status(input.jobId),
            }),
          });
        },
      });
    },
  });
}
```

`createJobsPlugin` 收一個 `JobQueue`。用你的佇列實作它，例如一張資料庫表格，再把 `createJobsPlugin(queue)` 加進後端。

讓後端的 actions 服務列出這個外掛的 action：

```yaml
backend:
  actions:
    pluginSources: ['jobs']
```

### 設定：工具集和長任務來源

```yaml
aiChat:
  toolsets:
    jobs:
      title: Jobs
      actions: ['jobs:*']
      default: true
  asyncTasks:
    jobs:
      dispatchActions: ['jobs:start-job']
      statusAction: jobs:get-job
      envelopeKey: /aiChat
      grantKey: /aiChatGrant
      startOutput:
        taskId: /jobId
        detailUrl: /url
      statusInput:
        jobId: /taskId
      statusOutput:
        status: /status
        summary: /summary
        error: /error
        progressCurrent: /step/name
        progressCompleted: /step/done
        progressTotal: /step/total
        artifacts: /links
      statusMap:
        queued: submitted
        running: working
        done: completed
        failed: failed
      humanIdentity:
        enabled: true
        secret: ${JOBS_GRANT_SECRET}
        audience: jobs-worker
        taskIdPath: /jobId
```

### worker：檢查授權

`acceptJob.ts`，在 worker 的程序裡執行。worker 的 `dependencies` 只需要 `@kwkevinchan/backstage-plugin-ai-chat-common`：

```ts
import {
  verifyAsyncTaskGrant,
  type AsyncTaskGrantClaims,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** The `jti` of each grant this worker accepted, until the grant expires. */
const usedGrants = new Map<string, number>();

function forgetExpired(now: Date) {
  for (const [jti, expiresAt] of usedGrants) {
    if (expiresAt <= now.getTime()) usedGrants.delete(jti);
  }
}

/**
 * Checks the grant of a job before the worker runs it. Returns who asked for
 * the job and who approved it, or throws.
 */
export async function acceptJob(job: {
  jobId: string;
  grant?: string;
}): Promise<AsyncTaskGrantClaims> {
  const secret = process.env.JOBS_GRANT_SECRET;
  if (!secret) throw new Error('JOBS_GRANT_SECRET is not set');
  if (!job.grant) throw new Error(`job ${job.jobId} has no grant`);

  const now = new Date();
  const result = await verifyAsyncTaskGrant({
    secret,
    token: job.grant,
    now,
    binding: {
      audience: 'jobs-worker',
      action: 'jobs:start-job',
      taskId: job.jobId,
    },
  });
  if (!result.ok) {
    throw new Error(`job ${job.jobId}: grant refused (${result.reason})`);
  }

  forgetExpired(now);
  if (usedGrants.has(result.claims.jti)) {
    throw new Error(`job ${job.jobId}: grant used already`);
  }
  usedGrants.set(result.claims.jti, Date.parse(result.claims.expiresAt));
  return result.claims;
}
```

worker 從佇列取出工作後，先呼叫 `acceptJob`。它丟出錯誤時，不做這個工作。

### 前端：進度卡片

用 `asyncTaskToolResults(['jobs:start-job'])`（舊前端系統）或 `asyncTaskToolResultBlueprints(['jobs:start-job'])`（新前端系統）註冊進度卡片。做法見 [10 — 把長任務交給 Temporal 或 A2A](../user-guide/10-async-tasks.md) 的步驟 6。

## 逐段說明

### 派出

1. 模型呼叫 `jobs:start-job`。它不是唯讀，所以 Run 停下來，畫面顯示核准卡片。
2. 開了 `humanIdentity` 時，後端在詢問使用者之前，先在輸入的 `taskIdPath` 找任務 id。找不到時，後端拒絕這個呼叫，模型可以補上再呼叫。範例的 `jobId` 欄位說明寫了「A new id for the job」，模型就知道要給它。
3. 使用者核准後，後端改寫輸入，再呼叫 action：
   - 在 `envelopeKey`（`/aiChat`）寫入 `requestedBy`、`approvedBy`、`requestedAt`、`approvedAt`、`correlationId`、`policy`。模型在這個位置填的值被丟掉。
   - 在 `grantKey`（`/aiChatGrant`）寫入授權。模型在這個位置填的值也被丟掉。
4. action 回傳後，後端用 `startOutput` 讀任務 id 和詳細資料的網址，存成一個長任務，Run 繼續。

action 的輸入 schema 要接受 `aiChat` 和 `aiChatGrant` 兩個欄位。範例把它們設成選填。

### 授權

授權是一個用 `secret` 簽章的 HMAC token。它的內容（claims）：

| claim           | 內容                                     |
| --------------- | ---------------------------------------- |
| `jti`           | 這個授權的 id，每次派出都不同            |
| `taskId`        | 在 `taskIdPath` 讀到的任務 id            |
| `requestedBy`   | 送出那則訊息的使用者                     |
| `approvedBy`    | 核准這個呼叫的使用者                     |
| `action`        | 派出 action 的 id，例如 `jobs:start-job` |
| `audience`      | `humanIdentity.audience`                 |
| `issuedAt`      | 產生的時間                               |
| `expiresAt`     | 到期的時間。最多在 `issuedAt` 後 300 秒  |
| `correlationId` | 工具呼叫的 id，和 envelope 的相同        |

- `secret` 至少 32 個字元，後端和 worker 用同一個。它是密鑰欄位，用環境變數帶入。
- `ttlSeconds` 是 1 到 300，預設 300。
- 開了 `humanIdentity`，但沒有 `grantKey` 時，後端停止啟動。

### `verifyAsyncTaskGrant`

- `verifyAsyncTaskGrant` 收 `secret`、`token`、`now` 和 `binding`。它依序檢查：格式、簽章、到期、claims 是否合理、`binding`。第一個不通過的項目就是 `reason`。
- 回傳 `{ ok: true, claims }`，或 `{ ok: false, reason }`。`reason` 是下面之一：

| `reason`    | 意思                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------- |
| `malformed` | token 的格式不對、`secret` 少於 32 個字元，或 `issuedAt` 比現在晚 60 秒以上、效期超過 300 秒 |
| `signature` | 簽章不對。`secret` 和後端的不同，或 token 被改過                                             |
| `expired`   | 現在已經到了 `expiresAt`                                                                     |
| `binding`   | claims 和 `binding` 不符                                                                     |

- `binding` 的 `audience` 和 `action` 必填。`taskId`、`requestedBy`、`approvedBy` 選填，有給的才比對。
- 一定要給 `taskId`。沒有它，同一個授權可以用在別的工作上。範例用佇列裡的 `jobId`。
- `verifyAsyncTaskGrant` 不保存狀態，同一個授權可以通過很多次。要防止重放，worker 要記住已接受的 `jti`，直到 `expiresAt`。範例用一個 `Map`。有多個 worker 程序時，把 `jti` 存在它們共用的地方，例如資料庫。

### 讀狀態

- 後端用 `statusInput` 組出 `jobs:get-job` 的輸入。`/taskId` 是任務 id。
- 後端用 `statusOutput` 讀回傳值，用 `statusMap` 把 `status` 對到卡片的狀態：`submitted`、`working`、`input-required`、`completed`、`failed`、`canceled`。
  - `statusMap` 沒有的值，如果本身就是上面其中一個狀態，照原樣用。其他的值是 `unknown`。
  - 回傳值沒有 `status` 時，狀態是 `working`。
- 讀狀態的 action 必須是唯讀，而且工具政策是 `allow`。不符合時，後端不讀，log 出現 `async task status was skipped`，卡片停在上一次的狀態。
- 讀狀態的 action 要在這個對話開著的工具集裡。範例的 `jobs` 工具集包含兩個 action。

### 進度

| `statusOutput` 的鍵                  | 卡片顯示                                                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `summary`                            | 摘要                                                                                                            |
| `error`                              | 錯誤，不含 stack trace                                                                                          |
| `progressCurrent`                    | 目前的步驟                                                                                                      |
| `progressCompleted`、`progressTotal` | 已完成幾個、總共幾個                                                                                            |
| `progressPercent`                    | 百分比，限制在 0 到 100                                                                                         |
| `artifacts`                          | 附件。最多 20 個。每個要有 `name`，選填 `description`、`url`、`mimeType`。`url` 不是 `http` 或 `https` 時被丟掉 |

## 怎麼測

worker 的檢查可以單獨測。用 `mintAsyncTaskGrant` 產生授權，就不需要後端：

```ts
import { mintAsyncTaskGrant } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { acceptJob } from './acceptJob';

const secret = 'a-test-secret-of-at-least-32-characters';

function grantFor(taskId: string, jti: string) {
  const issued = new Date();
  return mintAsyncTaskGrant({
    secret,
    claims: {
      jti,
      taskId,
      requestedBy: 'user:default/alice',
      approvedBy: 'user:default/alice',
      action: 'jobs:start-job',
      audience: 'jobs-worker',
      issuedAt: issued.toISOString(),
      expiresAt: new Date(issued.getTime() + 300_000).toISOString(),
      correlationId: 'call-1',
    },
  });
}

beforeEach(() => {
  process.env.JOBS_GRANT_SECRET = secret;
});

it('accepts a grant once, for its own job', async () => {
  const grant = await grantFor('restart-42', 'jti-1');
  const claims = await acceptJob({ jobId: 'restart-42', grant });
  expect(claims.approvedBy).toBe('user:default/alice');
  await expect(acceptJob({ jobId: 'restart-42', grant })).rejects.toThrow(
    'grant used already',
  );
});

it('refuses a grant for another job', async () => {
  const grant = await grantFor('restart-42', 'jti-2');
  await expect(acceptJob({ jobId: 'restart-43', grant })).rejects.toThrow(
    'grant refused (binding)',
  );
});

it('refuses a job without a grant', async () => {
  await expect(acceptJob({ jobId: 'restart-44' })).rejects.toThrow(
    'has no grant',
  );
});
```

- 第一個測試確認授權只能用一次。
- 第二個測試確認授權不能用在別的工作上。
- 第三個測試確認沒有授權的工作被拒絕。
- 用 `CI=true yarn test` 執行。

要測整個流程，用 `startTestBackend` 起 AI Chat 後端、`jobs` 外掛和 `@backstage/backend-defaults/alpha` 的 actions 服務，讓測試用的模型伺服器回答一個 `jobs:start-job` 呼叫。核准後，檢查佇列收到的 `grant` 能通過 `acceptJob`，再用 `GET /api/ai-chat/sessions/<對話 id>/async-tasks/<任務 id>` 檢查狀態和進度。

## 常見錯誤

| 情況                                                                                              | 原因與處理方式                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 後端啟動失敗，訊息是 `aiChat.asyncTasks.jobs.grantKey is required when human identity is enabled` | 開了 `humanIdentity`，但沒有設 `grantKey`                                                                                                                          |
| 派出的結果是 `jobs:start-job needs a task id at /jobId in its input ...`                          | 模型沒有給 `jobId`。在 action 的輸入 schema 說明這個欄位                                                                                                           |
| worker 拒絕，`reason` 是 `signature`                                                              | worker 的 `secret` 和後端的不同                                                                                                                                    |
| worker 拒絕，`reason` 是 `expired`                                                                | worker 取出工作時，授權已經過期。效期最多 300 秒。讓 worker 在到期前取出工作                                                                                       |
| worker 拒絕，`reason` 是 `binding`                                                                | `audience`、`action` 或 `taskId` 不符。`action` 是派出 action 的 id，不是模型看到的工具名稱                                                                        |
| action 收不到授權                                                                                 | 輸入 schema 沒有 `aiChatGrant` 欄位，或 `grantKey` 的位置和 schema 不同                                                                                            |
| 卡片一直停在 `Working`                                                                            | 讀狀態的 action 不是唯讀、工具政策不是 `allow`，或 `statusMap` 沒有對到回傳的字串。其他原因見 [10 — 把長任務交給 Temporal 或 A2A](../user-guide/10-async-tasks.md) |

## 相關

- [10 — 把長任務交給 Temporal 或 A2A](../user-guide/10-async-tasks.md)
- [設定參考：長任務](../reference/configuration.md#長任務)
- [公開介面](../public-interfaces.md)
- [名詞表](../glossary.md)
