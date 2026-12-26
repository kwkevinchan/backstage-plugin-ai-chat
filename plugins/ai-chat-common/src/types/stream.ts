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

import type { ChatRunStatus } from './run';
import type {
  ChatAttachment,
  ChatItemKind,
  ChatMessageReference,
  ChatPageContext,
  ChatPlan,
} from './items';
import type { ChatQueue, ChatQueuePausedReason } from './queue';

/**
 * The data of the `data-run` part of the response stream (transient): the
 * state of the run at that point of the stream. It comes before the end of the
 * stream (`finish`, `error` or `abort`), so a client that stops reading at an
 * `error` has it already.
 *
 * @public
 */
export interface ChatRunData {
  runId: string;
  status: ChatRunStatus;
  /**
   * Set when the run ended with a reason, including a failure
   * (`model_<reason>` or `error`) and a cut-off answer (`output_limit`,
   * `content_filter`).
   */
  endReason?: string;
}

/**
 * The data of the `data-item` part of the response stream (transient): an
 * item was written to the log. A client that follows a stream keeps the
 * highest `seq`.
 *
 * @public
 */
export interface ChatItemData {
  seq: number;
  kind: ChatItemKind;
}

/**
 * The data of the `data-notice` part of the response stream (transient): a
 * short note for the screen. `code` is for a client that translates the text.
 *
 * - `summarizing`: the older part of the conversation is being summarized.
 * - `context_trimmed`: older content was left out of what the model reads.
 *   Sent at most once in a stream.
 *
 * @public
 */
export interface ChatNoticeData {
  code: 'summarizing' | 'context_trimmed';
  text: string;
}

/**
 * The data of the `data-inserted` part of the response stream: the model read
 * a message that was inserted into the run. The part comes before the step
 * that read it, and goes into the message. It has the id `inserted-<seq>`, so
 * a client that gets it twice keeps one.
 *
 * @public
 */
export interface ChatInsertedData {
  seq: number;
  text: string;
  attachments?: ChatAttachment[];
  page?: ChatPageContext;
  references?: ChatMessageReference[];
}

/**
 * The data of the `data-queue` part of the response stream (transient): the
 * queue when the run ended. It comes before `data-run`.
 *
 * - `nextRunId`: the queue started this run, and this backend runs it. Join it
 *   with `GET /sessions/:id/stream` after the stream ends.
 * - `paused` without `nextRunId`: nothing is sent; show the queue as paused.
 *   `pausedReason` says why, when it is known.
 *
 * @public
 */
export interface ChatQueueData extends ChatQueue {
  pausedReason?: ChatQueuePausedReason;
  nextRunId?: string;
}

/**
 * The data parts of the response stream, by the name after `data-`. The plan
 * part has the fixed id `plan`: a later one replaces an earlier one in the same
 * message.
 *
 * @public
 */
export interface ChatDataParts {
  run: ChatRunData;
  item: ChatItemData;
  notice: ChatNoticeData;
  plan: ChatPlan;
  inserted: ChatInsertedData;
  queue: ChatQueueData;
}
