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

import type { PortalSummary } from '../portal';
import type {
  ChatAttachment,
  ChatMessageReference,
  ChatPageContext,
  ChatReferenceInput,
} from './items';

/** A message that waits for the run of the session to end. @public */
export interface ChatQueuedMessage {
  id: string;
  /** From 1, in the order the messages are sent. */
  position: number;
  text: string;
  /** The images of the message; the queue holds them until it is sent. */
  attachments?: ChatAttachment[];
  page?: ChatPageContext;
  /** The references, as read when the message was queued or last changed. */
  references?: ChatMessageReference[];
  createdAt: string;
  updatedAt: string;
}

/**
 * The queue of a session. It is `paused` when no run goes on and the queue is
 * not empty: nothing is sent until the user continues it.
 *
 * @public
 */
export interface ChatQueue {
  items: ChatQueuedMessage[];
  paused: boolean;
}

/** The body of `POST /sessions/:id/runs/:runId/messages`. @public */
export interface InsertChatMessageRequest {
  text: string;
  /** Ids of uploaded images of this session. */
  attachmentIds?: string[];
  page?: ChatPageContext;
  /** At most `references.maxPerMessage` of `GET /input-config`. */
  references?: ChatReferenceInput[];
  /**
   * What the portal has. It is not stored: the run that is running keeps what
   * it started with.
   */
  portal?: PortalSummary;
}

/** The body of `POST /sessions/:id/queue`. @public */
export interface QueueChatMessageRequest {
  text: string;
  /** Ids of uploaded images of this session. */
  attachmentIds?: string[];
  page?: ChatPageContext;
  /** At most `references.maxPerMessage` of `GET /input-config`. */
  references?: ChatReferenceInput[];
}

/** The body of `PATCH /sessions/:id/queue/:queuedId`. `null` as the page removes it. @public */
export interface UpdateQueuedMessageRequest {
  text?: string;
  /** The ids of all the images the message keeps. */
  attachmentIds?: string[];
  page?: ChatPageContext | null;
  /** All the references the message keeps; `[]` removes them. */
  references?: ChatReferenceInput[];
}

/** The body of `PUT /sessions/:id/queue/order`: every id of the queue, in the new order. @public */
export interface ReorderQueueRequest {
  ids: string[];
}

/** The body of `POST /sessions/:id/queue/:queuedId/insert`. @public */
export interface InsertQueuedMessageRequest {
  runId: string;
}

/** Why a queue does not send its next message by itself. @public */
export type ChatQueuePausedReason =
  | 'run_not_completed'
  | 'credentials'
  | 'shutting_down';
