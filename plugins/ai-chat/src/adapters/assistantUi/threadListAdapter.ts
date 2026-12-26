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

import type { RemoteThreadListAdapter } from '@assistant-ui/react';
import type { ChatSession } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../../api';
import { statusOf } from '../../application/describeError';

type RemoteThreadMetadata = Awaited<
  ReturnType<RemoteThreadListAdapter['fetch']>
>;

/** Activity state carried on a session list item. */
export type SessionListActivity = NonNullable<ChatSession['activity']>;

/** Custom metadata carried on each thread list item. */
export type ThreadListCustom = {
  pinned: boolean;
  activity?: SessionListActivity;
  previewTitle?: string;
};

/** Options for {@link createThreadListAdapter}. */
export interface ThreadListAdapterOptions {
  api: AiChatApi;
  /** Optional title substring filter sent to `GET /sessions`. */
  query?: string;
  /** When true, archived sessions are included in `GET /sessions`. */
  includeArchived?: boolean;
  /** Optional entity ref filter sent to `GET /sessions?entityRef=`. */
  entityRef?: string;
  /**
   * How many pages of the list one `list()` reads: 1 to start, and one more
   * each time the user asks for more. Every refresh of the list reads that
   * many pages again, so what the user loaded stays.
   */
  getPageCount?(): number;
  /** Returns the currently open session id, which is never hidden even if empty. */
  getOpenSessionId?(): string | undefined;
  /** Called after each `list()`: whether the backend has sessions after the last page read. */
  onListed?(info: { hasMore: boolean }): void;
  /** Called right before a mutating action starts (to clear stale errors). */
  onActionStart?(): void;
  /** Called after a mutating action succeeds. */
  onActionSuccess?(): void;
  /** Called when a mutating action fails before the error is rethrown. */
  onActionError?(error: unknown): void;
  /** Called after `updateCustom` succeeds so the list can re-fetch server ordering. */
  onCustomUpdated?(): void;
  /** Called after `archive` succeeds so the page can clear archived session state. */
  onArchived?(remoteId: string): void;
  /** Called after `delete` succeeds so the page can leave the deleted session's URL. */
  onDeleted?(remoteId: string): void;
  /** Polling interval in ms while waiting for the backend-generated title. */
  generateTitlePollMs?: number;
  /** Maximum time in ms to wait for the backend-generated title. */
  generateTitleTimeoutMs?: number;
}

/**
 * Whether a listed session is an empty draft created solely for pending image
 * uploads before any message has been sent: untitled, no first-message preview,
 * no active run, not pinned or archived, and not currently open.
 */
export function isEmptyDraftSession(
  session: ChatSession,
  openSessionId?: string,
): boolean {
  if (openSessionId && session.id === openSessionId) return false;
  return (
    !session.title?.trim() &&
    !session.previewTitle?.trim() &&
    !session.activity &&
    !session.pinned &&
    !session.archivedAt
  );
}

const DEFAULT_TITLE_POLL_MS = 500;

/** The statuses after which the wait for a title stops at once. */
const TITLE_POLL_STOP_STATUSES = new Set([401, 403, 404, 429]);
const DEFAULT_TITLE_TIMEOUT_MS = 10_000;

/** Extracts typed custom fields from a `RemoteThreadMetadata.custom` record. */
export function readThreadCustom(
  custom: Record<string, unknown> | undefined,
): ThreadListCustom {
  const pinned = Boolean(custom?.pinned);
  const rawActivity = custom?.activity;
  const activity: SessionListActivity | undefined =
    rawActivity === 'running' || rawActivity === 'waiting_approval'
      ? rawActivity
      : undefined;
  const previewTitle =
    typeof custom?.previewTitle === 'string' && custom.previewTitle.trim()
      ? custom.previewTitle
      : undefined;
  return {
    pinned,
    ...(activity && { activity }),
    ...(previewTitle && { previewTitle }),
  };
}

/** Converts a backend `ChatSession` into assistant-ui's `RemoteThreadMetadata`. */
export function toRemoteThreadMetadata(
  session: ChatSession,
): RemoteThreadMetadata {
  const custom: ThreadListCustom = {
    pinned: session.pinned,
    ...(session.activity && { activity: session.activity }),
    ...(session.previewTitle && { previewTitle: session.previewTitle }),
  };
  return {
    status: session.archivedAt ? 'archived' : 'regular',
    remoteId: session.id,
    title: session.title,
    lastMessageAt: new Date(session.updatedAt),
    custom,
  };
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const handle: { timer?: ReturnType<typeof setTimeout> } = {};
    const onAbort = () => {
      if (handle.timer !== undefined) clearTimeout(handle.timer);
      resolve();
    };
    handle.timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

type TitleStream = Awaited<
  ReturnType<RemoteThreadListAdapter['generateTitle']>
>;

/**
 * Waits for the backend's asynchronous title generation without calling a
 * model from the browser. Emits the title text once it appears, or closes
 * cleanly when the timeout elapses.
 */
function createTitlePollingStream(
  api: AiChatApi,
  remoteId: string,
  pollMs: number,
  timeoutMs: number,
): TitleStream {
  const abort = new AbortController();
  return new ReadableStream({
    async start(controller) {
      const deadline = Date.now() + timeoutMs;
      try {
        while (!abort.signal.aborted) {
          try {
            const detail = await api.getSession(remoteId);
            if (abort.signal.aborted) break;
            const title = detail.session.title?.trim();
            if (title) {
              controller.enqueue({
                type: 'part-start',
                path: [0],
                part: { type: 'text' },
              } as never);
              controller.enqueue({
                type: 'text-delta',
                path: [0],
                textDelta: title,
              } as never);
              controller.enqueue({
                type: 'part-finish',
                path: [0],
              } as never);
              break;
            }
          } catch (error) {
            // A refusal that will not change (no access, the session is gone,
            // too many requests) ends the wait: asking again only adds load.
            const status = statusOf(error);
            if (status !== undefined && TITLE_POLL_STOP_STATUSES.has(status)) {
              break;
            }
            // Keep polling until the deadline; the session may still be settling.
          }
          const remaining = deadline - Date.now();
          if (remaining <= 0) break;
          await wait(Math.min(pollMs, remaining), abort.signal);
        }
      } finally {
        if (!abort.signal.aborted) {
          controller.close();
        }
      }
    },
    cancel() {
      abort.abort();
    },
  }) as TitleStream;
}

/**
 * Bridges `AiChatApi` to assistant-ui's `RemoteThreadListAdapter`.
 */
export function createThreadListAdapter(
  options: ThreadListAdapterOptions,
): RemoteThreadListAdapter {
  const {
    api,
    query,
    includeArchived = false,
    entityRef,
    getPageCount,
    getOpenSessionId,
    onListed,
    onActionStart,
    onActionSuccess,
    onActionError,
    onCustomUpdated,
    onArchived,
    onDeleted,
    generateTitlePollMs = DEFAULT_TITLE_POLL_MS,
    generateTitleTimeoutMs = DEFAULT_TITLE_TIMEOUT_MS,
  } = options;
  const trimmedQuery = query?.trim() || undefined;

  async function runMutation<T>(fn: () => Promise<T>): Promise<T> {
    onActionStart?.();
    try {
      const result = await fn();
      onActionSuccess?.();
      return result;
    } catch (error) {
      onActionError?.(error);
      throw error;
    }
  }

  return {
    storeKey: 'ai-chat',

    async list() {
      const filters = {
        ...(trimmedQuery && { query: trimmedQuery }),
        ...(includeArchived && { includeArchived: true }),
        ...(entityRef && { entityRef }),
      };
      const pages = Math.max(1, getPageCount?.() ?? 1);
      const sessions: ChatSession[] = [];
      let cursor: string | undefined;
      for (let read = 0; read < pages; read++) {
        const page = await api.listSessionPage({
          ...filters,
          ...(cursor !== undefined && { cursor }),
        });
        sessions.push(...page.items);
        cursor = page.nextCursor;
        if (cursor === undefined) break;
      }
      onListed?.({ hasMore: cursor !== undefined });
      const openId = getOpenSessionId?.();
      return {
        threads: sessions
          .filter(session => !isEmptyDraftSession(session, openId))
          .map(toRemoteThreadMetadata),
      };
    },

    async fetch(threadId) {
      const detail = await api.getSession(threadId);
      return toRemoteThreadMetadata(detail.session);
    },

    async initialize(_threadId, initOptions) {
      const rawToolsets = initOptions?.custom?.enabledToolsets;
      const enabledToolsets = Array.isArray(rawToolsets)
        ? rawToolsets.filter((id): id is string => typeof id === 'string')
        : undefined;
      const session = await api.createSession(
        enabledToolsets ? { enabledToolsets } : {},
      );
      return { remoteId: session.id };
    },

    async rename(remoteId, newTitle) {
      await runMutation(() => api.updateSession(remoteId, { title: newTitle }));
    },

    async archive(remoteId) {
      await runMutation(() => api.updateSession(remoteId, { archived: true }));
      onArchived?.(remoteId);
    },

    // Intentionally omit `unarchive` from the adapter: assistant-ui's
    // RemoteThreadList automatically calls `adapter.unarchive` whenever a
    // controlled `threadId` switches to an archived thread (e.g. reload,
    // bookmark, or browser back). Unarchiving is handled by an explicit
    // button in ThreadListSidebar instead.

    async delete(remoteId) {
      await runMutation(() => api.deleteSession(remoteId));
      onDeleted?.(remoteId);
    },

    async updateCustom(remoteId, custom) {
      const pinned = Boolean(custom?.pinned);
      await runMutation(() => api.updateSession(remoteId, { pinned }));
      onCustomUpdated?.();
    },

    async generateTitle(remoteId) {
      return createTitlePollingStream(
        api,
        remoteId,
        generateTitlePollMs,
        generateTitleTimeoutMs,
      );
    },
  };
}
