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

import type { ChatReasoningEffort, ChatRun } from './run';
import type { ChatItem } from './items';
import type { ChatQueue, ChatQueuedMessage } from './queue';
import type { ChatSharedView } from './sharing';

/** A session: one conversation of one owner. @public */
export interface ChatSession {
  id: string;
  ownerRef: string;
  agentId: string;
  /** Selected model id for this session, when overridden from the agent default. */
  modelId?: string;
  /** Selected reasoning effort for this session, when set. */
  reasoningEffort?: ChatReasoningEffort;
  title?: string;
  /**
   * Truncated opening of the first user message, present in list responses
   * while `title` has not been set yet.
   */
  previewTitle?: string;
  /**
   * The entity the session is bound to (`kind:namespace/name`, lower case):
   * the one it was created with, or the entity of the page of its first
   * message. It does not change.
   */
  entityRef?: string;
  /** The ids of the toolsets that are switched on in this session. */
  enabledToolsets: string[];
  pinned: boolean;
  /**
   * When true, eligible async task dispatches are approved as the owner
   * without a prompt. Absent means false. Forked sessions start false.
   */
  autoApproveTasks?: boolean;
  /**
   * When true, eligible delegated-run plans may bypass the confirmation card
   * if all five auto-approval conditions hold. Absent means false. Forked
   * sessions start false.
   */
  autoApproveDelegation?: boolean;
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
  /**
   * Set when a run of the session has not ended: the loop is working, or it
   * waits for an approval. Absent when there is no such run.
   */
  activity?: 'running' | 'waiting_approval';
}

/** The answer of `GET /sessions`. @public */
export interface ChatSessionList {
  items: ChatSession[];
  /**
   * Opaque text to send as `cursor` to get the page after this one. Absent on
   * the last page. A page can have fewer items than `limit` and still have a
   * `nextCursor`, so go on until it is absent.
   */
  nextCursor?: string;
}

/**
 * The answer of `GET /sessions/:id`.
 *
 * @public
 */
export interface ChatSessionDetail {
  session: ChatSession;
  /** The run that has not ended, if there is one. */
  run?: ChatRun;
  /**
   * Every run of the session with its usage, the oldest first. Only for the
   * owner; absent for a sharee. Not limited by `afterSeq`.
   */
  runs?: ChatRun[];
  items: ChatItem[];
  /**
   * The ids of the tool calls that wait for a decision of the user. Not
   * limited by `afterSeq`. Empty unless the run waits for an approval.
   */
  awaitingDecision: string[];
  /**
   * The run waits for an approval and no call is left to decide: the loop did
   * not start after the last decision. `POST /sessions/:id/resume` carries it
   * on.
   */
  resumable: boolean;
  /** The messages that wait for the run to end, and whether the queue waits for the user. */
  queue: ChatQueue;
  /** Present when the caller is a sharee rather than the owner (SH-12). */
  shared?: ChatSharedView;
}

/**
 * A session that the retention removed and the backend kept, read-only
 * (SE-07), in the list of its owner.
 *
 * @public
 */
export interface ChatExpiredSessionSummary {
  /** The id the session had. */
  id: string;
  agentId: string;
  title?: string;
  entityRef?: string;
  createdAt: string;
  /** The last change of the session before it expired. */
  updatedAt: string;
  /** ISO 8601; when the retention removed it. */
  expiredAt: string;
}

/** The answer of `GET /expired-sessions`. @public */
export interface ChatExpiredSessionList {
  /**
   * The backend keeps expired sessions (`aiChat.retention.expired.store` is
   * not `none`). When false, `items` is empty.
   */
  enabled: boolean;
  /** The most recently removed first. */
  items: ChatExpiredSessionSummary[];
  /**
   * Opaque text to send as `cursor` to get the page after this one. Absent on
   * the last page; see `ChatSessionList.nextCursor`.
   */
  nextCursor?: string;
}

/**
 * The answer of `GET /expired-sessions/:id`: the session as it was when the
 * retention removed it. Only its owner reads it. Nothing can be sent to it;
 * `POST /expired-sessions/:id/fork` copies it into a new session. The bytes
 * of its images are not kept.
 *
 * @public
 */
export interface ChatExpiredSession {
  session: ChatSession;
  /** ISO 8601; when the retention removed it. */
  expiredAt: string;
  /** Every run of the session with its usage, the oldest first. */
  runs: ChatRun[];
  items: ChatItem[];
  /** The messages that were still queued. */
  queue: ChatQueuedMessage[];
}

/** The body of `POST /sessions`. @public */
export interface CreateChatSessionRequest {
  agentId?: string;
  modelId?: string;
  reasoningEffort?: ChatReasoningEffort;
  title?: string;
  entityRef?: string;
  enabledToolsets?: string[];
}

/** The body of `PATCH /sessions/:id`. `null` clears title, modelId, or reasoningEffort. @public */
export interface UpdateChatSessionRequest {
  title?: string | null;
  pinned?: boolean;
  archived?: boolean;
  enabledToolsets?: string[];
  modelId?: string | null;
  reasoningEffort?: ChatReasoningEffort | null;
  /** Turns auto approval of eligible task dispatches on or off. */
  autoApproveTasks?: boolean;
  /** Turns auto approval of eligible delegated-run plans on or off. */
  autoApproveDelegation?: boolean;
}
