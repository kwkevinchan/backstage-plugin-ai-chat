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

import { ASYNC_TASK_GRANT_MAX_TTL_SECONDS } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AsyncTaskPreset } from './asyncTaskSource';

export const DEFAULT_REFRESH: AsyncTaskPreset['refresh'] = {
  maxTasksPerRun: 8,
  maxSummaryChars: 500,
  minIntervalSeconds: 30,
  timeoutMs: 1500,
};
export const DEFAULT_POLLING: AsyncTaskPreset['polling'] = { maxPerMinute: 60 };

/**
 * The paths for the public Temporal plugin actions. `temporal:start-workflow`
 * dispatches. `temporal:get-workflow` is the status action. `workflowUrl`
 * becomes `detailUrl`. An explicit field on the source replaces the preset.
 */
export function temporalAsyncTaskPreset(): AsyncTaskPreset {
  return {
    dispatchActions: ['temporal:start-workflow'],
    statusAction: 'temporal:get-workflow',
    envelopeKey: '/args/aiChat',
    grantKey: '/args/aiChatGrant',
    argumentsPointer: '/args',
    startOutput: {
      taskId: '/workflowId',
      detailUrl: '/workflowUrl',
      ids: {
        workflowId: '/workflowId',
        runId: '/runId',
        namespace: '/namespace',
      },
    },
    statusInput: {
      namespace: '/ids/namespace',
      workflowId: '/ids/workflowId',
      runId: '/ids/runId',
    },
    statusOutput: {
      status: '/status',
      summary: '/summary',
      error: '/failure/message',
      detailUrl: '/workflowUrl',
      awaited: '/awaited',
      inputRequired: '/inputRequired',
      continuedAsNewRunId: '/continuedAsNewRunId',
      progressCurrent: '/steps/current',
      progressCompleted: '/steps/completed',
      progressTotal: '/steps/seen',
      progressPercent: '/progress/percent',
      artifacts: '/artifacts',
    },
    statusMap: {
      Running: 'working',
      Paused: 'working',
      Completed: 'completed',
      Failed: 'failed',
      TimedOut: 'failed',
      Terminated: 'failed',
      Canceled: 'canceled',
      Cancelled: 'canceled',
      ContinuedAsNew: 'working',
      Waiting: 'input-required',
      WaitingForApproval: 'input-required',
    },
    humanIdentity: {
      enabled: false,
      ttlSeconds: ASYNC_TASK_GRANT_MAX_TTL_SECONDS,
      taskIdPath: '/workflowId',
    },
    allowAutoApprove: false,
    refresh: { ...DEFAULT_REFRESH },
    polling: { ...DEFAULT_POLLING },
  };
}

/**
 * The paths for the A2A actions (`ai-chat:a2a:send-message` and
 * `ai-chat:a2a:get-task`) registered by
 * `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`.
 * An explicit field on the source replaces the preset.
 */
export function a2aAsyncTaskPreset(): AsyncTaskPreset {
  return {
    dispatchActions: ['ai-chat:a2a:send-message'],
    statusAction: 'ai-chat:a2a:get-task',
    envelopeKey: '/aiChat',
    grantKey: '/aiChatGrant',
    startOutput: {
      taskId: '/taskId',
      detailUrl: '/detailUrl',
      ids: {
        namespace: '/target',
        workflowId: '/contextId',
      },
    },
    statusInput: {
      target: '/ids/namespace',
      taskId: '/taskId',
    },
    statusOutput: {
      status: '/status',
      summary: '/summary',
      error: '/error',
      detailUrl: '/detailUrl',
      inputRequired: '/inputRequired',
      artifacts: '/artifacts',
    },
    statusMap: {
      submitted: 'submitted',
      working: 'working',
      'input-required': 'input-required',
      completed: 'completed',
      failed: 'failed',
      canceled: 'canceled',
      TASK_STATE_SUBMITTED: 'submitted',
      TASK_STATE_WORKING: 'working',
      TASK_STATE_INPUT_REQUIRED: 'input-required',
      TASK_STATE_AUTH_REQUIRED: 'input-required',
      TASK_STATE_COMPLETED: 'completed',
      TASK_STATE_FAILED: 'failed',
      TASK_STATE_CANCELED: 'canceled',
      TASK_STATE_REJECTED: 'failed',
    },
    humanIdentity: {
      enabled: false,
      ttlSeconds: ASYNC_TASK_GRANT_MAX_TTL_SECONDS,
      taskIdPath: '/taskId',
    },
    allowAutoApprove: false,
    refresh: { ...DEFAULT_REFRESH },
    polling: { ...DEFAULT_POLLING },
  };
}
