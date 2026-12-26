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
  ChatAttachment,
  ChatPageContext,
  ChatQueue,
  ChatQueuePausedReason,
  ChatReferenceInput,
  ChatRunStatus,
  PortalSummary,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { OutgoingMessage } from '../domain/types';

export const ENDED_WITHOUT_ANSWER: ChatRunStatus[] = [
  'failed',
  'cancelled',
  'expired',
];

export const EVENT_STREAM = 'text/event-stream';

/** The queue of the session, and why it is paused when the stream said so. */
export type QueueState = ChatQueue & { pausedReason?: ChatQueuePausedReason };

/** What the screen says when a change of the queue found it changed. */
export const QUEUE_CHANGED_TEXT =
  'The queue was changed somewhere else. It is up to date now.';
export const QUEUED_GONE_TEXT = 'That message was sent or removed already.';
export const QUEUE_FULL_TEXT =
  'The queue is full. Delete a queued message, or wait until one is sent.';
export const RUN_CANNOT_TAKE_TEXT =
  'The run could not take the message. Send it again when the run has ended.';
export const RUN_NOT_RUNNING_TEXT =
  'The run is not running any more. The queue is up to date now.';
export const INSERT_LIMIT_TEXT =
  'The run takes no more messages. This one stays in the queue.';

/** The time that a direct send waits for the stream of an ended run to close. */
export const IDLE_WAIT_MS = 3000;

/**
 * How often the page joins the stream of a run again after the connection
 * dropped while the run still ran, and the wait before the first try; the wait
 * doubles each time, up to `RECONNECT_MAX_WAIT_MS`.
 */
export const MAX_STREAM_RECONNECTS = 5;
export const RECONNECT_FIRST_WAIT_MS = 1000;
export const RECONNECT_MAX_WAIT_MS = 15_000;

/**
 * The connection dropped: `fetch` and the reader of a body throw a
 * `TypeError` for it (`network error`, `Failed to fetch`, `terminated`). An
 * answer of the backend (`ResponseError`) or an abort is not one.
 */
export function isConnectionDrop(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    (error instanceof Error && error.name === 'TypeError')
  );
}

export function draftOf(input: string | OutgoingMessage): OutgoingMessage {
  return typeof input === 'string' ? { text: input } : input;
}

/**
 * The body of send, insert and queue. Image ids, references and the page are
 * omitted when there are none.
 */
export function messageBody(
  draft: OutgoingMessage,
  page: ChatPageContext | undefined,
) {
  const attachmentIds = draft.attachments?.map(attachment => attachment.id);
  return {
    text: draft.text,
    ...(page && { page }),
    ...(attachmentIds && attachmentIds.length > 0 ? { attachmentIds } : {}),
    ...(draft.references && draft.references.length > 0
      ? { references: draft.references }
      : {}),
  };
}

/** `{ portal }`, or nothing when the app has none to give. */
export function withPortal(portal: PortalSummary | undefined) {
  return portal ? { portal } : {};
}

/** The metadata of a user message of the screen: its images and references. */
export function draftMetadata(draft: {
  attachments?: ChatAttachment[];
  references?: ChatReferenceInput[];
}) {
  const attachments = draft.attachments ?? [];
  const references = draft.references ?? [];
  if (attachments.length === 0 && references.length === 0) return {};
  return {
    metadata: {
      ...(attachments.length > 0 && { attachments }),
      ...(references.length > 0 && { references }),
    },
  };
}

export function hasContent(draft: OutgoingMessage | undefined): boolean {
  return Boolean(
    draft &&
      (draft.text.length > 0 ||
        (draft.attachments && draft.attachments.length > 0)),
  );
}
