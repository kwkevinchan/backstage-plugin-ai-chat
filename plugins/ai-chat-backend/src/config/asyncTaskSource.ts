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
import type { AsyncTaskStatus } from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** Where one field of an action output is read, as a JSON pointer. */
export type AsyncTaskOutputPaths = {
  taskId: string;
  detailUrl?: string;
  ids: {
    workflowId?: string;
    runId?: string;
    namespace?: string;
  };
};

/** Where the status action's output is read. */
export type AsyncTaskStatusOutputPaths = {
  status?: string;
  summary?: string;
  error?: string;
  detailUrl?: string;
  awaited?: string;
  inputRequired?: string;
  continuedAsNewRunId?: string;
  progressCurrent?: string;
  progressCompleted?: string;
  progressTotal?: string;
  progressPercent?: string;
  artifacts?: string;
};

/**
 * One configured source of long-running tasks. Dispatch and status still go
 * through the actions gateway. `preset: temporal` fills the paths for
 * `temporal:start-workflow` and `temporal:get-workflow`.
 */
export type AsyncTaskSourceConfig = {
  id: string;
  /** Action ids or patterns. A call of one of these dispatches a task. */
  dispatchActions: readonly string[];
  /** Read-only action that returns the status. It is not a dispatch action. */
  statusAction: string;
  /**
   * JSON pointer where the chat writes the envelope inside the start input.
   * For the Temporal preset this is `/args/aiChat`.
   */
  envelopeKey: string;
  /**
   * JSON pointer of an argument list inside the start input. Set by the
   * Temporal preset (`/args`), where an array is the argument list and any
   * other value is the only argument. When the envelope or the grant slot is
   * inside it and the value is not an object, the chat appends one object as
   * the last argument and writes the slots there.
   */
  argumentsPointer?: string;
  /**
   * JSON pointer where a human-identity grant is written, when that mode is
   * on. The model cannot set this value. For the Temporal preset this is
   * `/args/aiChatGrant`.
   */
  grantKey?: string;
  startOutput: AsyncTaskOutputPaths;
  /**
   * Status-action input keys, each a JSON pointer into the stored snapshot.
   * For the Temporal preset: namespace, workflowId and runId from `ids`.
   */
  statusInput: Readonly<Record<string, string>>;
  statusOutput: AsyncTaskStatusOutputPaths;
  /**
   * Status text from the action to an A2A state. `Running` and `Paused` become `working`,
   * `Completed` becomes `completed`, `Failed`, `TimedOut` and `Terminated`
   * become `failed`, `Canceled` becomes `canceled`. `ContinuedAsNew` stays
   * `working` and the chat follows `continuedAsNewRunId` once.
   */
  statusMap: Readonly<Record<string, AsyncTaskStatus>>;
  humanIdentity: {
    enabled: boolean;
    secret?: string;
    ttlSeconds: number;
    audience?: string;
    /** JSON pointer into the start input. The grant is bound to that task id. */
    taskIdPath?: string;
  };
  /**
   * When true, a session with auto approval on may approve this source's
   * dispatch without asking. Off unless the source sets it.
   */
  allowAutoApprove?: boolean;
  /**
   * JSON pointer into the status output. A truthy value means the task is
   * waiting for the initiator to sign in again.
   */
  reauthPointer?: string;
  /**
   * A button next to the composer that starts this source without the model.
   * Absent unless the source sets it.
   */
  directStart?: DirectStartConfig;
  refresh: {
    maxTasksPerRun: number;
    maxSummaryChars: number;
    minIntervalSeconds: number;
    timeoutMs: number;
  };
  polling: {
    maxPerMinute: number;
  };
};

/** A form the user fills in to start a task without the model. */
export type DirectStartConfig = {
  title: string;
  inputSchema: JsonObject;
  /** Exact dispatch action. The first exact action is used when omitted. */
  dispatchAction?: string;
  /** Shallow-merged under the user's input. Nested objects are replaced. */
  defaults?: JsonObject;
};

export type AsyncTasksConfig = {
  sources: readonly AsyncTaskSourceConfig[];
};

/** What a preset fills in: everything but the id of the source. */
export type AsyncTaskPreset = Omit<AsyncTaskSourceConfig, 'id'>;
