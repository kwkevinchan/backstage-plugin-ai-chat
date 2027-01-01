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

import type {
  ReasoningEffort,
  RunFence,
  RunStatus,
  RunUsage,
} from '@kwkevinchan/ai-chat-harness';

/** Seconds a run may wait in `waiting_approval` before expiring, by default. */
export const DEFAULT_APPROVAL_TIMEOUT_SECONDS = 86400;

/**
 * What a run that was started through `AiChatConversations` may not do. It is
 * stored with the run, so a run that waited for an approval, or is retried,
 * keeps it.
 */
export type RunPolicy = {
  /** Only tools that read, keep the data inside and need no approval. */
  readOnly?: boolean;
  /** `deny`: no long tasks and no delegations. */
  longTasks?: 'allow' | 'deny';
  /** `deny`: the personal memory of the user is not read or written. */
  personalMemory?: 'allow' | 'deny';
  /** The sessions a chain of `ask_session` calls went through. */
  callChain?: readonly string[];
};

/**
 * One go of the agent loop in a session: from a message of the user to the
 * answer, over as many steps and approvals as it takes. A session has at most
 * one active run.
 */
export type Run = {
  id: string;
  sessionId: string;
  parentRunId?: string;
  /** Model id actually used for this run, when recorded. */
  modelId?: string;
  /** Reasoning effort requested for this run, when set. */
  reasoningEffort?: ReasoningEffort;
  status: RunStatus;
  /** Set on a run of `AiChatConversations`, also when it restricts nothing. */
  policy?: RunPolicy;
  /** ISO 8601; since when the run waits for an approval. */
  waitingSince?: string;
  /** Who runs the loop now; unset while nobody does (for example while waiting for an approval). */
  leaseOwner?: string;
  /** ISO 8601; the lease is not held after this time. */
  leaseExpiresAt?: string;
  usage: RunUsage;
  cancelRequested: boolean;
  endReason?: string;
  startedAt: string;
  endedAt?: string;
};

/** A run whose lease the caller holds, with the fence to write with. */
export type LeasedRun = Run & { fence: RunFence };
