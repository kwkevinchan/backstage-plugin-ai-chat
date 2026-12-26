English | [繁體中文](../zh-TW/extend/async-task-worker.md)

# Let an External Worker Verify the Grant and Report Progress

- **Main interfaces**: `verifyAsyncTaskGrant` (`@kwkevinchan/backstage-plugin-ai-chat-common`), `aiChat.asyncTasks.<source id>`
- **Code location**: `plugins/ai-chat-common/src/asyncTaskGrant.ts#verifyAsyncTaskGrant`, `plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway`, `plugins/ai-chat-backend/src/config/asyncTasks.ts#readAsyncTasks`, `plugins/ai-chat-backend/src/adapters/asyncTasks/mapTask.ts#progressOf`

A long task is a job that an external system does. The model calls a dispatch action. After the user approves, the backend dispatches the task, and the Run does not wait until it is done. The chat screen shows a progress card, and the backend updates it with a status action. [10 — Hand Long Tasks to Temporal or A2A](../user-guide/10-async-tasks.md) tells how to configure the existing Temporal and A2A sources. This page writes your own source, and lets the worker that does the task make sure which user asked for this task and which user approved it.

The example is a job queue:

- `jobs:start-job` puts a job on the queue.
- `jobs:get-job` reads the status and the progress of a job.
- A worker takes the job off the queue. It first checks the grant with `verifyAsyncTaskGrant`, and only then starts.

## When to Use, When Not to Use

**When to use**

- You have a job that runs for a long time, for example a restart of a service or a migration. It has two Backstage actions: one starts it, and one reads its status.
- The worker that does the job must know who approved it, and must refuse requests without an approval.

**When not to use**

- The job is a Temporal workflow or an A2A task: use `preset: temporal` or `preset: a2a`. See [10 — Hand Long Tasks to Temporal or A2A](../user-guide/10-async-tasks.md). `humanIdentity` works the same as on this page.
- The job is done in a few seconds: use a normal action, and let the Run wait for the result.
- You want to call a downstream system with OAuth or with the token of the user: the grant is not OAuth, and does not carry the token of the user. It only proves one approval.

## Complete Example

### Backend: Two Actions

`src/queue.ts`:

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

`src/plugin.ts`:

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

`createJobsPlugin` takes a `JobQueue`. Implement it with your queue, for example a database table, and add `createJobsPlugin(queue)` to the backend.

Let the actions service of the backend list the actions of this plugin:

```yaml
backend:
  actions:
    pluginSources: ['jobs']
```

### Configuration: Toolset and Long Task Source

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

### Worker: Check the Grant

`acceptJob.ts` runs in the process of the worker. The `dependencies` of the worker are only `@kwkevinchan/backstage-plugin-ai-chat-common`:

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

After the worker takes a job off the queue, it first calls `acceptJob`. If `acceptJob` throws, the worker does not do this job.

### Frontend: Progress Card

Register the progress card with `asyncTaskToolResults(['jobs:start-job'])` (legacy frontend system) or `asyncTaskToolResultBlueprints(['jobs:start-job'])` (new frontend system). For the procedure, see step 6 of [10 — Hand Long Tasks to Temporal or A2A](../user-guide/10-async-tasks.md).

## Step-by-Step Explanation

### Dispatch

1. The model calls `jobs:start-job`. It is not read-only, so the Run stops, and the screen shows an approval card.
2. With `humanIdentity` on, the backend looks for the task id at `taskIdPath` of the input before it asks the user. If there is none, the backend refuses this call, and the model can add it and call again. The description of the `jobId` field in the example says "A new id for the job", so the model knows to give it.
3. After the user approves, the backend changes the input, and then calls the action:
   - At `envelopeKey` (`/aiChat`), it writes `requestedBy`, `approvedBy`, `requestedAt`, `approvedAt`, `correlationId` and `policy`. A value that the model put at this location is dropped.
   - At `grantKey` (`/aiChatGrant`), it writes the grant. A value that the model put at this location is also dropped.
   - When token exchange is on, at the ticket field next to the envelope (`aiChatTicket`), it writes an encrypted ticket. A value that the model put there is dropped, including when token exchange is off.
4. After the action returns, the backend reads the task id and the details URL with `startOutput`, stores a long task, and the Run continues.

The input schema of the action must accept `aiChat` and `aiChatGrant`. Accept `aiChatTicket` as well when token exchange is on. The example makes the first two optional.

### The Grant

The grant is an HMAC token signed with `secret`. Its content (claims):

| Claim           | Content                                                        |
| --------------- | -------------------------------------------------------------- |
| `jti`           | The id of this grant. It is different for each dispatch        |
| `taskId`        | The task id read at `taskIdPath`                               |
| `requestedBy`   | The user who sent the message                                  |
| `approvedBy`    | The user who approved this call                                |
| `action`        | The id of the dispatch action, for example `jobs:start-job`    |
| `audience`      | `humanIdentity.audience`                                       |
| `issuedAt`      | The time when it was made                                      |
| `expiresAt`     | The time when it expires. At most 300 seconds after `issuedAt` |
| `correlationId` | The id of the tool call, the same as in the envelope           |

- `secret` has at least 32 characters. The backend and the worker use the same one. It is a secret field. Read it from an environment variable.
- `ttlSeconds` is 1 to 300. The default is 300.
- If `humanIdentity` is on but there is no `grantKey`, the backend stops at startup.

### `verifyAsyncTaskGrant`

- `verifyAsyncTaskGrant` takes `secret`, `token`, `now` and `binding`. It checks in this order: the format, the signature, the expiry, whether the claims are reasonable, and `binding`. The first check that fails gives the `reason`.
- It returns `{ ok: true, claims }`, or `{ ok: false, reason }`. `reason` is one of these:

| `reason`    | Meaning                                                                                                                                                          |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `malformed` | The format of the token is wrong, `secret` has fewer than 32 characters, or `issuedAt` is more than 60 seconds after now, or the life is longer than 300 seconds |
| `signature` | The signature is wrong. `secret` is not the same as the one of the backend, or someone changed the token                                                         |
| `expired`   | Now is at or after `expiresAt`                                                                                                                                   |
| `binding`   | The claims do not match `binding`                                                                                                                                |

- `audience` and `action` of `binding` are required. `taskId`, `requestedBy` and `approvedBy` are optional. Only the given ones are compared.
- Always give `taskId`. Without it, the same grant can be used for another job. The example uses the `jobId` from the queue.
- `verifyAsyncTaskGrant` keeps no state, so the same grant can pass many times. To prevent replay, the worker must remember each accepted `jti` until `expiresAt`. The example uses a `Map`. If you have many worker processes, store the `jti` in a place that they share, for example a database.

### The Ticket

Token exchange is off unless `aiChat.tokenExchange.enabled` is true. It is separate from the grant. The grant still proves who requested the dispatch and who approved it. The ticket, when present, carries an orchestrator access token so the worker can call upstream services as that user.

- The field is `aiChatTicket`, next to the envelope. For an envelope at `/args/aiChat`, the ticket is at `/args/aiChatTicket`.
- The value is a JWE compact serialization: `alg` `dir`, `enc` `A256GCM`, encrypted with the 32-byte `encryptionKey` that the chat and the orchestrator share. Decrypt it with that key. A wrong key fails.
- The protected header has `workflowId`, `requestedBy`, `exp`, and `trigger` (`user` or `model`). Check `workflowId` and `requestedBy` against the job before using the tokens.
- The payload is JSON `{ "accessToken", "refreshToken?" }`. Do not log the ticket or the tokens.
- An expired ticket (`exp` in the past) is a normal condition. Handle it downstream, for example by pausing until the chat sends the `reauth` signal with a new `{ ticket }`. The signal name is `aiChat.tokenExchange.reauthSignal` (default `reauth`) and must be on the Temporal plugin's signal allow-list.
- A dispatch can succeed with no ticket. That means the chat had no user token or the exchange failed. Do not treat a missing ticket as a failed grant check.

### Read the Status

- The backend makes the input of `jobs:get-job` with `statusInput`. `/taskId` is the task id.
- The backend reads the return value with `statusOutput`, and maps `status` to the status of the card with `statusMap`: `submitted`, `working`, `input-required`, `completed`, `failed`, `canceled`.
  - A value that is not in `statusMap`, but is one of the statuses above, is used as it is. Other values become `unknown`.
  - If the return value has no `status`, the status is `working`.
- The status action must be read-only, and its tool policy must be `allow`. If not, the backend does not read the status, the log shows `async task status was skipped`, and the card stays at the last status.
- The status action must be in a toolset that is on in this Session. The `jobs` toolset of the example has both actions.

### Progress

| Key of `statusOutput`                | What the card shows                                                                                                                                |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `summary`                            | The summary                                                                                                                                        |
| `error`                              | The error, without a stack trace                                                                                                                   |
| `progressCurrent`                    | The current step                                                                                                                                   |
| `progressCompleted`, `progressTotal` | How many are done, and how many there are in total                                                                                                 |
| `progressPercent`                    | The percentage, limited to 0 to 100                                                                                                                |
| `artifacts`                          | Attachments. At most 20. Each must have `name`, and can have `description`, `url` and `mimeType`. A `url` that is not `http` or `https` is dropped |

## How to Test

You can test the check of the worker alone. Make grants with `mintAsyncTaskGrant`, so you do not need the backend:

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

- The first test makes sure that a grant can be used only one time.
- The second test makes sure that a grant cannot be used for another job.
- The third test makes sure that a job without a grant is refused.
- Run it with `CI=true yarn test`.

To test the full flow, use `startTestBackend` to start the AI Chat backend, the `jobs` plugin and the actions services from `@backstage/backend-defaults/alpha`. Let a test model server answer with a `jobs:start-job` call. After the approval, make sure that the `grant` that the queue received passes `acceptJob`. Then check the status and the progress with `GET /api/ai-chat/sessions/<session id>/async-tasks/<task id>`.

## Common Mistakes

| Situation                                                                                                                 | Cause and fix                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The backend does not start, with the message `aiChat.asyncTasks.jobs.grantKey is required when human identity is enabled` | `humanIdentity` is on, but `grantKey` is not set                                                                                                                                                                        |
| The result of the dispatch is `jobs:start-job needs a task id at /jobId in its input ...`                                 | The model did not give `jobId`. Describe this field in the input schema of the action                                                                                                                                   |
| The worker refuses, and `reason` is `signature`                                                                           | The `secret` of the worker is not the same as the one of the backend                                                                                                                                                    |
| The worker refuses, and `reason` is `expired`                                                                             | The grant expired before the worker took the job. The life is at most 300 seconds. Let the worker take the job before it expires                                                                                        |
| The worker refuses, and `reason` is `binding`                                                                             | `audience`, `action` or `taskId` does not match. `action` is the id of the dispatch action, not the tool name that the model sees                                                                                       |
| The action does not receive the grant                                                                                     | The input schema has no `aiChatGrant` field, or the location of `grantKey` is not the same as in the schema                                                                                                             |
| The action does not receive the ticket                                                                                    | Token exchange is off, the source has no human identity, the input had no task id, or the input schema drops `aiChatTicket`. A missing ticket does not mean the grant is invalid                                        |
| The card stays at `Working`                                                                                               | The status action is not read-only, its tool policy is not `allow`, or `statusMap` does not match the returned string. For other causes, see [10 — Hand Long Tasks to Temporal or A2A](../user-guide/10-async-tasks.md) |

## Related

- [10 — Hand Long Tasks to Temporal or A2A](../user-guide/10-async-tasks.md)
- [Configuration reference: Long Tasks](../reference/configuration.md#long-tasks)
- [Public Interfaces](../public-interfaces.md)
- [Glossary](../glossary.md)
