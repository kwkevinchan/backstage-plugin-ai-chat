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

import {
  parseJsonEventStream,
  uiMessageChunkSchema,
  type ChatTransport,
  type UIMessageChunk,
} from 'ai';
import type {
  ChatPageContext,
  ChatReasoningEffort,
  ChatReferenceInput,
  PortalSummary,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import { referenceInputOf } from '../domain/references';
import { retryWhenBusy } from './busyRetry';
import type { ChatUiMessage } from '../domain/types';

/**
 * What the screen asks of `sendMessages` besides a new message, in the `body`
 * of the request options.
 *
 * - `callId` and `approved`: store this decision. The transport does not look
 *   at the parts of the messages to find the decision: after a reload, the
 *   decisions that are stored already are `approval-responded` as well.
 * - `resume`: carry on a run whose decisions are all stored.
 * - `resumeQueue`: send the first queued message as a new run.
 */
export type ChatRequestBody = {
  callId?: string;
  approved?: boolean;
  /**
   * Optional per-decision page override for `read_current_page` approvals:
   * a freshly captured `ChatPageContext`, or `null` to explicitly omit `page`
   * (for example on `/ai-chat`).
   */
  page?: ChatPageContext | null;
  resume?: boolean;
  resumeQueue?: boolean;
  retryRunId?: string;
};

export interface AiChatTransportOptions {
  api: AiChatApi;
  sessionId: string;
  /**
   * The page the user is on, sent with every request that starts or carries
   * on a run. `undefined` while the user leaves the page out: no request has
   * `page` then.
   */
  getPage(): ChatPageContext | undefined;
  /**
   * Optional model id and reasoning effort selected in the composer, sent
   * with new messages (`POST /sessions/:id/runs`).
   */
  getModelOptions?(): {
    modelId?: string;
    reasoningEffort?: ChatReasoningEffort;
  };
  /**
   * Optional message-send page resolver (e.g. attaches a live DOM snapshot
   * right when sending a message). Falls back to `getPage` when omitted.
   */
  getMessagePage?(): ChatPageContext | undefined;
  /** What the portal has, sent with new messages. */
  getPortal?(): PortalSummary | undefined;
  /** Called when the decision of a request is read, so the screen can clear it. */
  onDecisionTaken?(): void;
  /**
   * Called when the answer to a decision was JSON, not a stream: the run did
   * not start in this request. The stream ends without chunks; the screen
   * follows the run itself.
   */
  onDecisionStored?(): void;
  /**
   * Called when there was nothing to carry on (204 of resume or of the queue):
   * another request carries the run on, as in the case above.
   */
  onNothingToResume?(): void;
  /** Called when follow returns 204 because the run has already ended. */
  onNoStreamToFollow?(): void;
  /**
   * Called when a full backend refused the request and it waits to be sent
   * again (`true`), and when it no longer waits (`false`).
   */
  onBusyWait?(waiting: boolean): void;
  /**
   * Called when the request of a new message failed before its stream
   * began: the backend refused it, or no answer came. The backend started no
   * run with the message (a refusal), or it may not have it (no answer).
   */
  onSendRefused?(): void;
  /**
   * Called when a retry request failed before its stream began: the backend
   * refused it, or no answer came.
   */
  onRetryRefused?(): void;
}

function isEventStream(response: Response): boolean {
  return (response.headers.get('content-type') ?? '').includes(
    'text/event-stream',
  );
}

/** The chunks of the body of an event stream response. */
export function chunksOf(response: Response): ReadableStream<UIMessageChunk> {
  if (!response.body) return emptyStream();
  return parseJsonEventStream({
    stream: response.body,
    schema: uiMessageChunkSchema,
  }).pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        if (!chunk.success) throw chunk.error;
        controller.enqueue(chunk.value);
      },
    }),
  );
}

function emptyStream(): ReadableStream<UIMessageChunk> {
  return new ReadableStream({ start: controller => controller.close() });
}

/** The last message of the user: its text, and the ids of its images. */
function lastUserSend(messages: ChatUiMessage[]): {
  text: string;
  attachmentIds?: string[];
  references?: ChatReferenceInput[];
} {
  const message = [...messages].reverse().find(m => m.role === 'user');
  const text = (message?.parts ?? [])
    .map(part => (part.type === 'text' ? part.text : ''))
    .join('');
  const attachmentIds = message?.metadata?.attachments?.map(
    attachment => attachment.id,
  );
  const references = message?.metadata?.references?.map(referenceInputOf);
  return {
    text,
    ...(attachmentIds && attachmentIds.length > 0 && { attachmentIds }),
    ...(references && references.length > 0 && { references }),
  };
}

/** `{ page }`, or nothing while the user leaves the page out. */
function withPage(page: ChatPageContext | undefined) {
  return page ? { page } : {};
}

/** `{ portal }`, or nothing when the app has none to give. */
export function withPortal(portal: PortalSummary | undefined) {
  return portal ? { portal } : {};
}

/**
 * The transport of `useChat` for the chat backend (architecture, "frontend").
 * It sends the last message of the user, not the history, which the backend
 * has; a decision, or a request to carry on, goes to its own route. After a
 * reload it follows the run from its first item, so `resumeStreamIsReplay`.
 * A request that a full backend refuses is sent again (`retryWhenBusy`).
 */
export class AiChatTransport implements ChatTransport<ChatUiMessage> {
  readonly resumeStreamIsReplay = true;

  constructor(private readonly options: AiChatTransportOptions) {}

  async sendMessages(request: {
    messages: ChatUiMessage[];
    abortSignal: AbortSignal | undefined;
    body?: object;
  }): Promise<ReadableStream<UIMessageChunk>> {
    const { api, sessionId, getPage, getModelOptions } = this.options;
    const body = (request.body ?? {}) as ChatRequestBody;
    const page = getPage();
    const retried = <T>(send: () => Promise<T>) =>
      retryWhenBusy(send, {
        signal: request.abortSignal,
        onWait: this.options.onBusyWait,
      });
    if (body.callId !== undefined && body.approved !== undefined) {
      this.options.onDecisionTaken?.();
      const { callId, approved } = body;
      const decisionPage =
        body.page === undefined ? page : body.page ?? undefined;
      const response = await retried(() =>
        api.decide(
          sessionId,
          callId,
          { approved, ...withPage(decisionPage) },
          request.abortSignal,
        ),
      );
      if (isEventStream(response)) return chunksOf(response);
      await response.body?.cancel();
      this.options.onDecisionStored?.();
      return emptyStream();
    }
    if (body.retryRunId !== undefined) {
      const runId = body.retryRunId;
      try {
        const response = await retried(() =>
          api.retryRun(sessionId, runId, request.abortSignal),
        );
        return chunksOf(response);
      } catch (error) {
        this.options.onRetryRefused?.();
        throw error;
      }
    }
    if (body.resumeQueue) {
      const response = await retried(() =>
        api.resumeQueue(sessionId, request.abortSignal),
      );
      if (response) return chunksOf(response);
      this.options.onNothingToResume?.();
      return emptyStream();
    }
    if (body.resume) {
      const response = await retried(() =>
        api.resume(sessionId, withPage(page), request.abortSignal),
      );
      if (response) return chunksOf(response);
      this.options.onNothingToResume?.();
      return emptyStream();
    }
    const messagePage = (this.options.getMessagePage ?? getPage)();
    const modelOptions = getModelOptions?.();
    const message = {
      ...lastUserSend(request.messages),
      ...withPage(messagePage),
      ...withPortal(this.options.getPortal?.()),
      ...(modelOptions?.modelId !== undefined && {
        modelId: modelOptions.modelId,
      }),
      ...(modelOptions?.reasoningEffort !== undefined && {
        reasoningEffort: modelOptions.reasoningEffort,
      }),
    };
    let response: Response;
    try {
      response = await retried(() =>
        api.sendMessage(sessionId, message, request.abortSignal),
      );
    } catch (error) {
      if (!request.abortSignal?.aborted) this.options.onSendRefused?.();
      throw error;
    }
    return chunksOf(response);
  }

  async reconnectToStream(request: {
    abortSignal?: AbortSignal;
  }): Promise<ReadableStream<UIMessageChunk> | null> {
    // No `afterSeq`: the SDK needs the whole run to find the tool parts.
    const response = await this.options.api.follow(
      this.options.sessionId,
      request.abortSignal,
    );
    if (!response) {
      this.options.onNoStreamToFollow?.();
      return null;
    }
    return chunksOf(response);
  }
}
