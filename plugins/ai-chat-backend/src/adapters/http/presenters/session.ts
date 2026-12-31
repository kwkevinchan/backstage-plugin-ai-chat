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
  ChatExpiredSession,
  ChatExpiredSessionSummary,
  ChatItem,
  ChatQueue,
  ChatQueuedMessage,
  ChatRun,
  ChatRunUsage,
  ChatSession,
  ChatSessionDetail,
  ChatShare,
  ChatToolset,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Item, PageContext } from '@kwkevinchan/ai-chat-harness';
import type { SessionView, ShareView } from '../../../application';
import type {
  ExpiredSession,
  ExpiredSessionEntry,
} from '../../../application/ports';
import {
  shareModeOf,
  type QueuedMessage,
  type Run,
  type Session,
  type Toolset,
} from '../../../domain';

/**
 * The fields of a session that a response carries, and no others; the
 * stored `forkedFrom` stays in the backend. The owner and a sharee of
 * `GET /sessions/:id` get the same fields: the share limits the items and
 * the usage, not the metadata of the session.
 */
/**
 * The page of a message as a response carries it. The snapshot is for
 * `read_current_page` only: the UI does not show it, and a sharee must not read
 * what the model may never have read.
 */
export function stripPageSnapshot(page: PageContext): PageContext {
  const { snapshot: _ignored, ...card } = page;
  return card;
}

/**
 * The fields of an item that a response carries. Opaque `providerMetadata`
 * of a reasoning or tool call item stays in the log and is never sent to the
 * browser (D-33).
 */
export function toChatItem(item: Item): ChatItem {
  if (item.kind === 'reasoning' || item.kind === 'tool_call') {
    const { providerMetadata: _ignored, ...rest } = item;
    return rest;
  }
  if (item.kind === 'approval') {
    const { page: _ignored, ...rest } = item;
    return rest;
  }
  if (item.kind === 'user_message' && item.page) {
    return { ...item, page: stripPageSnapshot(item.page) };
  }
  return item;
}

export function toChatSession(
  session: Session,
  activity?: ChatSession['activity'],
  previewTitle?: string,
): ChatSession {
  return {
    id: session.id,
    ownerRef: session.ownerRef,
    agentId: session.agentId,
    ...(session.modelId !== undefined && { modelId: session.modelId }),
    ...(session.reasoningEffort !== undefined && {
      reasoningEffort: session.reasoningEffort,
    }),
    ...(session.title !== undefined && { title: session.title }),
    ...(previewTitle !== undefined && { previewTitle }),
    ...(session.entityRef !== undefined && { entityRef: session.entityRef }),
    enabledToolsets: session.enabledToolsets,
    pinned: session.pinned,
    autoApproveTasks: session.autoApproveTasks === true,
    ...(session.autoApproveDelegation === true && {
      autoApproveDelegation: true,
    }),
    ...(session.archivedAt !== undefined && { archivedAt: session.archivedAt }),
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    ...(activity && { activity }),
  };
}

/**
 * A run without the lease, which only the backends use. The usage is for the
 * owner (D-32): a run a sharee reads has none.
 */
export function toChatRun(run: Run, opts: { usage: boolean }): ChatRun {
  return {
    id: run.id,
    sessionId: run.sessionId,
    ...(run.modelId !== undefined && { modelId: run.modelId }),
    status: run.status,
    cancelRequested: run.cancelRequested,
    ...(run.endReason !== undefined && { endReason: run.endReason }),
    startedAt: run.startedAt,
    ...(run.endedAt !== undefined && { endedAt: run.endedAt }),
    ...(opts.usage && { usage: toChatRunUsage(run.usage) }),
  };
}

function toChatRunUsage(usage: Run['usage']): ChatRunUsage {
  return {
    steps: usage.stepsUsed,
    toolCalls: usage.toolCallsUsed,
    elapsedSeconds: usage.elapsedSeconds,
    ...(usage.inputTokens !== undefined && { inputTokens: usage.inputTokens }),
    ...(usage.outputTokens !== undefined && {
      outputTokens: usage.outputTokens,
    }),
    ...(usage.lastInputTokens !== undefined && {
      lastInputTokens: usage.lastInputTokens,
    }),
    ...(usage.cachedInputTokens !== undefined && {
      cachedInputTokens: usage.cachedInputTokens,
    }),
    ...(usage.cacheWriteTokens !== undefined && {
      cacheWriteTokens: usage.cacheWriteTokens,
    }),
  };
}

/** The fields of an image that the owner gets: no hash, no session. */
export function toChatAttachment(meta: {
  id: string;
  mediaType: string;
  name: string;
  size: number;
}): ChatAttachment {
  return {
    id: meta.id,
    mediaType: meta.mediaType,
    name: meta.name,
    size: meta.size,
  };
}

export function toChatQueuedMessage(message: QueuedMessage): ChatQueuedMessage {
  return {
    id: message.id,
    position: message.position,
    text: message.text,
    attachments: message.attachments.map(toChatAttachment),
    ...(message.page && { page: stripPageSnapshot(message.page) }),
    ...(message.references && { references: message.references }),
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
  };
}

export function toChatQueue(queue: {
  items: QueuedMessage[];
  paused: boolean;
}): ChatQueue {
  return {
    items: queue.items.map(toChatQueuedMessage),
    paused: queue.paused,
  };
}

export function toChatSessionDetail(view: SessionView): ChatSessionDetail {
  // The items are the log as it is stored; the type of the API is checked
  // against the type of the core here. An inserted message also says whether
  // the model read it.
  const items: ChatItem[] = view.items.map(item => {
    const insertState = view.insertStates.get(item.seq);
    const chat = toChatItem(item);
    return insertState === undefined ? chat : { ...chat, insertState };
  });
  const owner = view.shared === undefined;
  return {
    session: toChatSession(view.session),
    ...(view.run && { run: toChatRun(view.run, { usage: owner }) }),
    ...(owner &&
      view.runs && {
        runs: view.runs.map(run => toChatRun(run, { usage: true })),
      }),
    items,
    awaitingDecision: view.awaitingDecision,
    resumable: view.resumable,
    queue: toChatQueue(view.queue),
    ...(view.shared && { shared: view.shared }),
  };
}

/** An expired session in the list of its owner (SE-07); no key of the store. */
export function toChatExpiredSessionSummary(
  entry: ExpiredSessionEntry,
): ChatExpiredSessionSummary {
  return {
    id: entry.sessionId,
    agentId: entry.agentId,
    ...(entry.title !== undefined && { title: entry.title }),
    ...(entry.entityRef !== undefined && { entityRef: entry.entityRef }),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    expiredAt: entry.expiredAt,
  };
}

/**
 * An expired session for its owner, with the fields an owner gets of a
 * session that has not expired: the items as stored, the runs with their
 * usage, the queued messages.
 */
export function toChatExpiredSession(
  expired: ExpiredSession,
): ChatExpiredSession {
  return {
    session: toChatSession(expired.session),
    expiredAt: expired.expiredAt,
    runs: expired.runs.map(run => toChatRun(run, { usage: true })),
    items: expired.items.map(toChatItem),
    queue: expired.queue.map(toChatQueuedMessage),
  };
}

export function toChatToolset(toolset: Toolset): ChatToolset {
  return {
    id: toolset.id,
    ...(toolset.title !== undefined && { title: toolset.title }),
    default: toolset.default,
    egress: toolset.egress,
  };
}

export function toChatShare({ share, expired }: ShareView): ChatShare {
  const audience = share.audience ?? 'subject';
  return {
    id: share.id,
    audience,
    ...(share.subjectRef !== undefined && { subjectRef: share.subjectRef }),
    mode: shareModeOf(share),
    ...(share.upToSeq !== undefined && { upToSeq: share.upToSeq }),
    ...(share.outputsUpToSeq !== undefined && {
      outputsUpToSeq: share.outputsUpToSeq,
    }),
    ...(share.expiresAt !== undefined && { expiresAt: share.expiresAt }),
    expired,
    createdBy: share.createdBy,
    createdAt: share.createdAt,
  };
}
