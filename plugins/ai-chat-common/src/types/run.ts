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

import type { JsonObject } from '@backstage/types';
import type { AsyncTaskSnapshot } from '../asyncTask';
import type { PortalSummary } from '../portal';
import type { ChatPageContext, ChatReferenceInput } from './items';

/**
 * Where a run is in its life. A run that has not ended is `running` or
 * `waiting_approval`.
 *
 * @public
 */
export type ChatRunStatus =
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'expired';

/**
 * Reasoning effort level requested for models that support configurable
 * reasoning (`reasoning: true`).
 *
 * @public
 */
export type ChatReasoningEffort = 'low' | 'medium' | 'high';

/**
 * What a run has used so far. The tokens are what the model server reported,
 * the summaries of the run included; they are absent while no call of the
 * run has reported them.
 *
 * @public
 */
export interface ChatRunUsage {
  steps: number;
  toolCalls: number;
  /** Working time, without the time spent waiting for an approval. */
  elapsedSeconds: number;
  inputTokens?: number;
  /** Input tokens of the last conversation step model call (single-step context occupancy). */
  lastInputTokens?: number;
  outputTokens?: number;
  /** Input tokens read from the prompt cache, a part of `inputTokens`. */
  cachedInputTokens?: number;
  /** Input tokens written to the prompt cache. */
  cacheWriteTokens?: number;
}

/** A run: one pass of the agent loop over a message of the user. @public */
export interface ChatRun {
  id: string;
  sessionId: string;
  /** The model id used by this run, when recorded. */
  modelId?: string;
  status: ChatRunStatus;
  cancelRequested: boolean;
  /**
   * Why the run ended, for a run that ended. A cut-off answer that was kept
   * is `output_limit` or `content_filter`. A failed model call is
   * `model_<reason>` (`model_timeout`, `model_rate_limited`, and the other
   * fixed reasons). `timeout` is the run's working time, not the model.
   */
  endReason?: string;
  startedAt: string;
  endedAt?: string;
  /** Only for the owner of the session; a sharee gets no usage. */
  usage?: ChatRunUsage;
}

/** The body of `POST /sessions/:id/async-tasks`. @public */
export interface StartAsyncTaskRequest {
  sourceId: string;
  input: JsonObject;
}

/** The answer of `POST /sessions/:id/async-tasks`. @public */
export interface StartAsyncTaskResponse {
  callId: string;
  runId: string;
  task?: AsyncTaskSnapshot;
  error?: string;
}

/** The body of `POST /sessions/:id/runs`. @public */
export interface SendChatMessageRequest {
  text: string;
  /** Ids of uploaded images of this session. */
  attachmentIds?: string[];
  page?: ChatPageContext;
  /** At most `references.maxPerMessage` of `GET /input-config`. */
  references?: ChatReferenceInput[];
  /** Optional model id override; must be allowed for the session's agent. */
  modelId?: string;
  /** Optional reasoning effort for models declaring `reasoning: true`. */
  reasoningEffort?: ChatReasoningEffort;
  /**
   * What the portal has, for the `describe_portal` tool of this run. It is
   * not stored.
   */
  portal?: PortalSummary;
  /**
   * The language of the app, such as `zh-TW`, for the notifications that the
   * backend sends to the owner of the session.
   */
  language?: string;
}

/** One source the user can start from a button next to the composer. @public */
export interface ChatDirectStart {
  sourceId: string;
  title: string;
  /** JSON schema of the form. The client does not run schema code. */
  inputSchema: JsonObject;
}

/** The body of `POST /sessions/:id/tool-calls/:callId/decision`. @public */
export interface DecideToolCallRequest {
  approved: boolean;
  page?: ChatPageContext;
}

/** The body of `POST /sessions/:id/resume`. @public */
export interface ResumeChatRunRequest {
  page?: ChatPageContext;
}

/**
 * The JSON answer of the decision route, when the response is not a stream:
 * other calls still wait for a decision, or another request carries the run
 * on. `approved` is the decision that stands; for a call that had been
 * decided already, that is the earlier decision, not the one of the request.
 *
 * @public
 */
export interface ChatDecisionResponse {
  approved: boolean;
}
