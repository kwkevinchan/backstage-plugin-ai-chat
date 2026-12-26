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

import { z } from 'zod';
import { createSessionBody, updateSessionBody } from './sessions';
import { startAsyncTaskBody } from './asyncTasks';
import {
  sendMessageBody,
  insertMessageBody,
  decisionBody,
  resumeBody,
} from './runs';
import {
  queueMessageBody,
  reorderQueueBody,
  updateQueuedMessageBody,
  insertQueuedMessageBody,
} from './queue';
import { createShareBody, updateShareBody, forkSessionBody } from './shares';
import {
  authorizeDelegationDraftBody,
  approveDelegationStepBody,
  appendDelegationMessageBody,
  stopDelegationBody,
} from './delegations';
import { startMcpOAuthBody } from './mcpOAuth';

/**
 * Single-source registry mapping every JSON request-body operation in
 * `src/schema/openapi.yaml` to its runtime Zod schema (which is compile-time
 * bound to its `@kwkevinchan/backstage-plugin-ai-chat-common` request DTO).
 */
export const REQUEST_BODY_CONTRACTS: Record<string, z.ZodTypeAny> = {
  'POST /sessions': createSessionBody,
  'PATCH /sessions/{id}': updateSessionBody,
  'POST /sessions/{id}/async-tasks': startAsyncTaskBody,
  'POST /sessions/{id}/runs': sendMessageBody,
  'POST /sessions/{id}/runs/{runId}/messages': insertMessageBody,
  'POST /sessions/{id}/queue': queueMessageBody,
  'PUT /sessions/{id}/queue/order': reorderQueueBody,
  'PATCH /sessions/{id}/queue/{queuedId}': updateQueuedMessageBody,
  'POST /sessions/{id}/queue/{queuedId}/insert': insertQueuedMessageBody,
  'POST /sessions/{id}/tool-calls/{callId}/decision': decisionBody,
  'POST /sessions/{id}/resume': resumeBody,
  'POST /sessions/{id}/shares': createShareBody,
  'PATCH /sessions/{id}/shares/{shareId}': updateShareBody,
  'POST /sessions/{id}/fork': forkSessionBody,
  'POST /sessions/{id}/delegations/drafts/{draftId}/authorize':
    authorizeDelegationDraftBody,
  'POST /sessions/{id}/delegations/{delegationId}/approve-step':
    approveDelegationStepBody,
  'POST /sessions/{id}/delegations/{delegationId}/messages':
    appendDelegationMessageBody,
  'POST /sessions/{id}/delegations/{delegationId}/stop': stopDelegationBody,
  'POST /mcp/servers/{serverId}/oauth/start': startMcpOAuthBody,
};
