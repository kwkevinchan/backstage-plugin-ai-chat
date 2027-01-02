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
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useRef,
  useState,
} from 'react';
import type {
  ChatPageContext,
  ChatQueue,
  ChatQueuedMessage,
  ChatRun,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import { describeError, errorNameOf } from './describeError';
import type {
  ChatRequestBody,
  ChatUiMessage,
  OutgoingMessage,
} from '../domain/types';
import type { UiText } from '../domain/uiText';
import {
  messageBody,
  QUEUE_CHANGED_TEXT,
  QUEUE_FULL_TEXT,
  QUEUED_GONE_TEXT,
  type QueueState,
} from './sessionChatHelpers';

/** A queued message as the chat shows it before the stored one is read. */
export function localMessageOf(queued: ChatQueuedMessage): ChatUiMessage {
  const { attachments, references } = queued;
  const hasMeta = Boolean(attachments?.length) || Boolean(references?.length);
  return {
    id: `queued_${queued.id}`,
    role: 'user',
    ...(hasMeta && {
      metadata: {
        ...(attachments?.length ? { attachments } : {}),
        ...(references?.length ? { references } : {}),
      },
    }),
    parts: [{ type: 'text', text: queued.text }],
  };
}

export interface UseQueueActionsOptions {
  api: AiChatApi;
  sessionId: string;
  shared: boolean;
  initialQueue: ChatQueue;
  mounted: MutableRefObject<boolean>;
  getMessagePage: () => ChatPageContext | undefined;
  carryOnTried: MutableRefObject<boolean>;
  reloadAfterEnd: MutableRefObject<boolean>;
  sendNowRef: MutableRefObject<
    (message: ChatQueuedMessage) => Promise<boolean>
  >;
  setActiveRun: Dispatch<SetStateAction<ChatRun | undefined>>;
  setFailure: Dispatch<SetStateAction<UiText | undefined>>;
  sendDirectRef: MutableRefObject<(draft: OutgoingMessage) => Promise<boolean>>;
  waitUntilIdle: () => Promise<void>;
  appendLocalMessage: (message: ChatUiMessage) => void;
  sendResumeQueue: (body: ChatRequestBody) => Promise<void>;
}

/**
 * Manages session queue state and mutations (queue, edit, remove, reorder,
 * send now, and continue paused queue).
 */
export function useQueueActions(options: UseQueueActionsOptions) {
  const {
    api,
    sessionId,
    shared,
    initialQueue,
    mounted,
    getMessagePage,
    carryOnTried,
    reloadAfterEnd,
    sendNowRef,
    setActiveRun,
    setFailure,
    sendDirectRef,
    waitUntilIdle,
    appendLocalMessage,
    sendResumeQueue,
  } = options;

  const [queue, setQueue] = useState<QueueState>(initialQueue);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const movingRef = useRef(false);
  const [moving, setMoving] = useState(false);
  const [queueNotice, setQueueNotice] = useState<UiText>();
  /** A "send now" is on its way: one at a time. */
  const sendingNowRef = useRef(false);
  const [sendingNow, setSendingNow] = useState(false);

  const applyQueue = useCallback(
    (next: ChatQueue, keepReason = false) =>
      setQueue(current => ({
        items: next.items,
        paused: next.paused,
        // A read does not know the reason; only the stream of this page
        // does. Another tab may have changed the queue since, so a read that
        // is not part of this page's own flow drops it.
        ...(keepReason &&
          next.paused &&
          current.pausedReason && { pausedReason: current.pausedReason }),
      })),
    [],
  );

  /** Reads the queue again: what a run that ended or another tab did to it. */
  const refreshQueue = useCallback(async () => {
    if (shared) return;
    try {
      const next = await api.getQueue(sessionId);
      if (mounted.current) applyQueue(next);
    } catch {
      // The queue shows what it showed.
    }
  }, [api, applyQueue, mounted, sessionId, shared]);
  const refreshQueueRef = useRef(refreshQueue);
  refreshQueueRef.current = refreshQueue;

  /** Queues the message. A queue that cannot take it leaves it with the user (`false`). */
  const queueText = useCallback(
    async (draft: OutgoingMessage): Promise<boolean> => {
      setFailure(undefined);
      setQueueNotice(undefined);
      try {
        const item = await api.queueMessage(
          sessionId,
          messageBody(draft, getMessagePage()),
        );
        setQueue(current => ({
          ...current,
          items: [...current.items.filter(m => m.id !== item.id), item],
        }));
        return true;
      } catch (error) {
        const name = errorNameOf(error);
        if (name === 'NoActiveRun') {
          // The run ended before the message got there: nothing to wait for.
          await refreshQueue();
          setActiveRun(undefined);
          return sendDirectRef.current(draft);
        }
        if (name === 'QueueFull') {
          await refreshQueue();
          setFailure(QUEUE_FULL_TEXT);
        } else {
          setFailure(describeError(error));
        }
        return false;
      }
    },
    [
      api,
      getMessagePage,
      refreshQueue,
      sendDirectRef,
      sessionId,
      setActiveRun,
      setFailure,
    ],
  );

  /** Shows what a change of the queue found, and reads the queue again. */
  const queueChangeFailed = useCallback(
    async (error: unknown) => {
      const name = errorNameOf(error);
      if (name === 'QueuedMessageNotFound') setQueueNotice(QUEUED_GONE_TEXT);
      else if (name === 'QueueChanged') setQueueNotice(QUEUE_CHANGED_TEXT);
      else setFailure(describeError(error));
      await refreshQueue();
    },
    [refreshQueue, setFailure],
  );

  const editQueued = useCallback(
    async (
      id: string,
      text: string,
      opts?: { clearPage?: boolean },
    ): Promise<boolean> => {
      setQueueNotice(undefined);
      try {
        const item = await api.updateQueuedMessage(sessionId, id, {
          text,
          ...(opts?.clearPage ? { page: null } : {}),
        });
        setQueue(current => ({
          ...current,
          items: current.items.map(m => (m.id === id ? item : m)),
        }));
        return true;
      } catch (error) {
        await queueChangeFailed(error);
        return false;
      }
    },
    [api, queueChangeFailed, sessionId],
  );

  const removeQueued = useCallback(
    async (id: string) => {
      setQueueNotice(undefined);
      try {
        await api.deleteQueuedMessage(sessionId, id);
        setQueue(current => ({
          ...current,
          items: current.items.filter(m => m.id !== id),
        }));
      } catch (error) {
        await queueChangeFailed(error);
      }
    },
    [api, queueChangeFailed, sessionId],
  );

  /** Moves a queued message by `offset` places (-1 is up one). */
  const moveQueued = useCallback(
    async (id: string, offset: number) => {
      // One move at a time: the next one starts from the order this one made.
      if (movingRef.current) return;
      setQueueNotice(undefined);
      const ids = queueRef.current.items.map(m => m.id);
      const from = ids.indexOf(id);
      const to = from + offset;
      if (from < 0 || offset === 0 || to < 0 || to >= ids.length) return;
      ids.splice(from, 1);
      ids.splice(to, 0, id);
      movingRef.current = true;
      setMoving(true);
      try {
        applyQueue(await api.reorderQueue(sessionId, { ids }), true);
      } catch (error) {
        await queueChangeFailed(error);
      } finally {
        movingRef.current = false;
        if (mounted.current) setMoving(false);
      }
    },
    [api, applyQueue, mounted, queueChangeFailed, sessionId],
  );

  /**
   * "Send now": the run that goes on is stopped and this queued message starts
   * the next one. Resolves with `false` when it stayed in the queue.
   */
  const sendQueuedNow = useCallback(
    async (id: string): Promise<boolean> => {
      if (sendingNowRef.current) return false;
      sendingNowRef.current = true;
      setSendingNow(true);
      setFailure(undefined);
      setQueueNotice(undefined);
      try {
        // Another tab may have changed or sent it: the run is not stopped for
        // a message that is gone.
        let message: ChatQueuedMessage | undefined;
        try {
          const stored = await api.getQueue(sessionId);
          if (!mounted.current) return false;
          applyQueue(stored, true);
          message = stored.items.find(m => m.id === id);
        } catch (error) {
          setFailure(describeError(error));
          return false;
        }
        if (!message) {
          setQueueNotice(QUEUED_GONE_TEXT);
          return false;
        }
        carryOnTried.current = false;
        return await sendNowRef.current(message);
      } finally {
        sendingNowRef.current = false;
        if (mounted.current) setSendingNow(false);
      }
    },
    [api, applyQueue, carryOnTried, mounted, sendNowRef, sessionId, setFailure],
  );

  /** Sends the first queued message as a new run (the queue is paused). */
  const continueQueue = useCallback(async () => {
    carryOnTried.current = false;
    setFailure(undefined);
    setQueueNotice(undefined);
    await waitUntilIdle();
    const first = queueRef.current.items[0];
    if (first) appendLocalMessage(localMessageOf(first));
    reloadAfterEnd.current = true;
    await sendResumeQueue({ resumeQueue: true });
  }, [
    appendLocalMessage,
    carryOnTried,
    reloadAfterEnd,
    sendResumeQueue,
    setFailure,
    waitUntilIdle,
  ]);

  return {
    queue,
    setQueue,
    applyQueue,
    refreshQueue,
    refreshQueueRef,
    moving,
    queueNotice,
    setQueueNotice,
    sendingNow,
    queueText,
    editQueued,
    removeQueued,
    moveQueued,
    sendQueuedNow,
    continueQueue,
  };
}
