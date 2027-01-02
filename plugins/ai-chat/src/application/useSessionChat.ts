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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { lastAssistantMessageIsCompleteWithApprovalResponses } from 'ai';
import {
  type ChatAttachment,
  type ChatMessageReference,
  type ChatNoticeData,
  type ChatPageContext,
  type ChatReasoningEffort,
  type ChatReferenceInput,
  type ChatQueuedMessage,
  type ChatRun,
  type ChatRunStatus,
  type ChatSessionDetail,
  type PortalSummary,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
// eslint-disable-next-line import/no-restricted-paths -- single stream transport implementation
import { AiChatTransport } from '../adapters/AiChatTransport';
import { retryWhenBusy } from './busyRetry';
import { describeError, errorNameOf, statusOf } from './describeError';
import {
  awaitingCalls,
  decidedCalls,
  isLastDecision,
  toolNameOfCall,
} from '../domain/approval';
import { itemsToMessages } from '../domain/itemsToMessages';
import {
  attachPersistedSeq,
  collapseLastAnswer,
} from '../domain/retryMessages';
import { runUsageByMessage } from '../domain/runUsage';
import {
  decisionsOf,
  lastUserDraft,
  pendingInserts,
  runEndNoticeOfStream,
  sharedRunErrorText,
  runEndStateOf,
} from '../domain/sessionState';
import type {
  ChatRequestBody,
  ChatUiMessage,
  OutgoingMessage,
} from '../domain/types';
import type { UiText } from '../domain/uiText';
import {
  draftMetadata,
  draftOf,
  ENDED_WITHOUT_ANSWER,
  EVENT_STREAM,
  hasContent,
  IDLE_WAIT_MS,
  isConnectionDrop,
  messageBody,
  QUEUED_GONE_TEXT,
  RUN_CANNOT_TAKE_TEXT,
  RUN_STILL_STOPPING_TEXT,
  withPortal,
} from './sessionChatHelpers';
import { useCrossTabSync } from './useCrossTabSync';
import { localMessageOf, useQueueActions } from './useQueueActions';
import { useStreamReconnect } from './useStreamReconnect';

export interface UseSessionChatOptions {
  api: AiChatApi;
  detail: ChatSessionDetail;
  /**
   * The page the user is on; sent with every message, decision and resume.
   * `undefined` while the user leaves the page out.
   */
  page: ChatPageContext | undefined;
  /** Selected model id override for new messages, when applicable. */
  modelId?: string;
  /** Selected reasoning effort for new messages, when applicable. */
  reasoningEffort?: ChatReasoningEffort;
  /**
   * Optional enricher invoked only at message send / insert / queue time (e.g.
   * attaching a live DOM snapshot of the current page). Never called while typing.
   */
  prepareMessagePage?(page: ChatPageContext): ChatPageContext;
  /**
   * Optional fresh page capture invoked only when the user approves a
   * `read_current_page` tool call. Returns `undefined` when on `/ai-chat` or
   * when page snapshot capture is disabled.
   */
  prepareApprovalPage?(): ChatPageContext | undefined;
  /** What the portal has; sent with a new or an inserted message. */
  getPortal?(): PortalSummary | undefined;
  /** A message to send when the screen opens (the first message of a new session). */
  firstMessage?: string;
  /** Images of that first message. An image with no text is still sent. */
  firstAttachments?: ChatAttachment[];
  /** References of that first message. */
  firstReferences?: ChatReferenceInput[];
  /** Called after a run changed the session (a title, the order of the list). */
  onChanged?(): void;
  /**
   * The activity of this session from the list (B-05). A change to `running`
   * while this view is not streaming follows the run. A run that was active
   * and is gone is read again, so a new reply shows up.
   */
  liveActivity?: 'running' | 'waiting_approval';
}

/**
 * The chat of one session: `useChat` with the transport of the backend, the
 * messages restored from the log, and the rules around it. Create it for one
 * session only (give the component the session id as its key).
 *
 * - The decisions: every Allow or Deny is stored at once. The last one that
 *   the run waits for is sent through the chat (the response is the stream of
 *   the run); any other goes straight to the backend.
 * - A message written while a run goes on is inserted into the run (Enter)
 *   or queued (Ctrl or Cmd with Enter; the only way while the run waits for a
 *   decision). Neither goes through `useChat`: its stream of the run is open
 *   already. A refused insert is read again and then queued, inserted into
 *   the new run, or sent as a new message (architecture, "frontend").
 * - The queue: the stream tells its state when a run ends (`data-queue`);
 *   when it started the next run, the screen follows that run.
 * - Opening a session follows a run that goes on, and carries on a run whose
 *   decisions are all stored. After a decision made here nothing carries on by
 *   itself: the response of that decision does it.
 */
export function useSessionChat(options: UseSessionChatOptions) {
  const { api, onChanged } = options;
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const sessionId = options.detail.session.id;
  const [initial] = useState(() => ({
    detail: options.detail,
    messages: itemsToMessages(options.detail),
    runEnd: runEndStateOf(options.detail),
  }));
  const pageRef = useRef(options.page);
  pageRef.current = options.page;
  const modelOptionsRef = useRef<{
    modelId?: string;
    reasoningEffort?: ChatReasoningEffort;
  }>({
    modelId: options.modelId,
    reasoningEffort: options.reasoningEffort,
  });
  modelOptionsRef.current = {
    modelId: options.modelId,
    reasoningEffort: options.reasoningEffort,
  };
  const prepareMessagePageRef = useRef(options.prepareMessagePage);
  prepareMessagePageRef.current = options.prepareMessagePage;
  const prepareApprovalPageRef = useRef(options.prepareApprovalPage);
  prepareApprovalPageRef.current = options.prepareApprovalPage;
  const getMessagePage = useCallback((): ChatPageContext | undefined => {
    const current = pageRef.current;
    if (!current) return undefined;
    return prepareMessagePageRef.current
      ? prepareMessagePageRef.current(current)
      : current;
  }, []);
  const getPortalRef = useRef(options.getPortal);
  getPortalRef.current = options.getPortal;
  const pendingDecision = useRef<{ callId: string; approved: boolean }>();
  /** The run goes on without this request: follow it when the request ends. */
  const followAfter = useRef(false);
  const lastRunStatus = useRef<ChatRunStatus>();
  /** The run id whose start already triggered `onChanged`. */
  const startedRunNotified = useRef<string>();
  /** The run that the queue started: follow it when the stream ends. */
  const nextRun = useRef<string>();
  /** The stream of that run has told its state. */
  const nextRunSeen = useRef(false);
  const [activeRun, setActiveRun] = useState<ChatRun | undefined>(
    initial.detail.run,
  );
  /** Counts streams that finished or errored, even when status updates batch. */
  const [settledCount, setSettledCount] = useState(0);
  /** Every run with its usage; only the owner gets them. */
  const [runs, setRuns] = useState(initial.detail.runs);
  /** The stream said its run completed: its usage is in the stored session. */
  const completedRun = useRef(false);
  const [interrupted, setInterrupted] = useState(initial.runEnd.interrupted);
  const [runEndNotice, setRunEndNotice] = useState(initial.runEnd.runEndNotice);
  const [retryRunId, setRetryRunId] = useState(initial.runEnd.retryRunId);
  /** Shows the runs of a session that was read again, and how the last one ended. */
  const showRuns = useCallback((detail: ChatSessionDetail) => {
    const end = runEndStateOf(detail);
    setRuns(detail.runs);
    setInterrupted(end.interrupted);
    setRunEndNotice(end.runEndNotice);
    setRetryRunId(end.retryRunId);
  }, []);
  const [resendDraft, setResendDraft] = useState(() =>
    lastUserDraft(initial.detail.items),
  );
  const [pending, setPending] = useState(() => pendingInserts(initial.detail));
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  /** The inserted messages that the stream said the model read. */
  const readSeqs = useRef(new Set<number>());
  /** The run that the queue started and this page is about to follow. */
  const [followingNext, setFollowingNext] = useState<string>();
  const followingNextRef = useRef<string>();
  /** Sets both at once: the stream says it several times before a render. */
  const following = useCallback((runId: string | undefined) => {
    followingNextRef.current = runId;
    setFollowingNext(runId);
  }, []);
  /** The run that ended had messages that were not read: read the session again. */
  const reloadAfterEnd = useRef(false);
  const [notice, setNotice] = useState<ChatNoticeData['code']>();
  const [failure, setFailure] = useState<UiText>();
  const [decisions, setDecisions] = useState(() =>
    decisionsOf(initial.detail.items),
  );
  const askedForDecisions = useRef(new Set<string>());
  const activeRunRef = useRef(activeRun);
  activeRunRef.current = activeRun;
  const [deciding, setDeciding] = useState(false);
  const decidingRef = useRef(false);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** A full backend refused the request, and it waits to be sent again. */
  const [busyWait, setBusyWait] = useState(false);
  const onBusyWait = useCallback((waiting: boolean) => {
    if (mounted.current) setBusyWait(waiting);
  }, []);
  /** The request of the last new message failed before its stream began. */
  const sendRefused = useRef(false);
  /** A retry request failed before its stream began. */
  const retryRefused = useRef(false);
  /** Skip the post-error reload when a retry was refused before streaming. */
  const skipReloadAfterRefusedRetry = useRef(false);
  /** The last run ended with a known failure/truncation notice from data-run. */
  const runEndedWithNotice = useRef(false);
  /** Why the run that a share recipient follows failed. */
  const sharedRunError = useRef<UiText>();
  /** The first message, when the backend did not take it. */
  const [firstNotSent, setFirstNotSent] = useState<OutgoingMessage>();

  /**
   * A request of this page that failed (the backend shut down, say) after the
   * last decision was stored: the loop did not start, and no other request
   * took it over. One try to carry it on, until the user acts again.
   */
  const carryOnTried = useRef(false);
  const openedRunning = useRef(initial.detail.run?.status === 'running');

  const sendDirectRef = useRef<(draft: OutgoingMessage) => Promise<boolean>>(
    async () => false,
  );
  const reloadRef = useRef<() => Promise<void>>(async () => undefined);
  /** Settles the "send now" on its way: its stream began, or it was refused. */
  const sendNowSettled = useRef<(started: boolean) => void>();
  const sendNowRefused = useRef(false);
  const showSentNowRef = useRef<() => Promise<void>>(async () => undefined);
  const sendNowRef = useRef<(message: ChatQueuedMessage) => Promise<boolean>>(
    async () => false,
  );
  const chatRef = useRef<ReturnType<typeof useChat<ChatUiMessage>>>();

  /** Waits for the stream of a run that ended to close; `sendMessage` needs it. */
  const waitUntilIdle = useCallback(async () => {
    const until = Date.now() + IDLE_WAIT_MS;
    while (
      Date.now() < until &&
      (chatRef.current?.status === 'streaming' ||
        chatRef.current?.status === 'submitted')
    ) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }, []);

  const appendLocalMessage = useCallback((message: ChatUiMessage) => {
    chatRef.current?.setMessages(current => [...current, message]);
  }, []);

  const sendResumeQueue = useCallback(async (body: ChatRequestBody) => {
    // A new request: an error of this request must show, even after a run
    // that ended with a notice.
    runEndedWithNotice.current = false;
    await chatRef.current?.sendMessage(undefined, { body });
  }, []);

  const {
    queue,
    setQueue,
    applyQueue,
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
  } = useQueueActions({
    api,
    sessionId,
    shared: Boolean(initial.detail.shared),
    initialQueue: initial.detail.queue,
    mounted,
    getMessagePage,
    carryOnTried,
    reloadAfterEnd,
    setActiveRun,
    setFailure,
    sendDirectRef,
    waitUntilIdle,
    appendLocalMessage,
    sendResumeQueue,
    sendNowRef,
  });

  const { stopReconnecting, resetReconnectCount, scheduleReconnect } =
    useStreamReconnect({
      mounted,
      getChatStatus: () => chatRef.current?.status ?? 'ready',
      resumeStream: () =>
        chatRef.current ? chatRef.current.resumeStream() : Promise.resolve(),
      clearFailure: () => setFailure(undefined),
    });

  const transport = useMemo(
    () =>
      new AiChatTransport({
        api,
        sessionId,
        getPage: () => pageRef.current,
        getModelOptions: () => modelOptionsRef.current,
        getMessagePage,
        getPortal: () => getPortalRef.current?.(),
        onDecisionTaken: () => {
          pendingDecision.current = undefined;
        },
        onDecisionStored: () => {
          followAfter.current = true;
        },
        onNothingToResume: () => {
          followAfter.current = true;
        },
        onNoStreamToFollow: () => {
          openedRunning.current = false;
        },
        onBusyWait,
        onSendRefused: () => {
          sendRefused.current = true;
        },
        onSendQueuedStarted: async () => {
          await showSentNowRef.current();
          sendNowSettled.current?.(true);
        },
        onSendQueuedRefused: () => {
          sendNowRefused.current = true;
          sendNowSettled.current?.(false);
        },
        onRetryRefused: () => {
          retryRefused.current = true;
          skipReloadAfterRefusedRetry.current = true;
        },
      }),
    [api, getMessagePage, onBusyWait, sessionId],
  );

  const chat = useChat<ChatUiMessage>({
    id: sessionId,
    messages: initial.messages,
    transport,
    resume:
      initial.detail.run?.status === 'running' && !initial.detail.resumable,
    sendAutomaticallyWhen: ({ messages }) =>
      pendingDecision.current !== undefined &&
      lastAssistantMessageIsCompleteWithApprovalResponses({ messages }),
    onData: part => {
      if (part.type === 'data-run') {
        const { runId, status, endReason } = part.data;
        lastRunStatus.current = status;
        completedRun.current = status === 'completed';
        if (status === 'running') {
          runEndedWithNotice.current = false;
          setRunEndNotice(undefined);
          setRetryRunId(undefined);
        } else if (status !== 'waiting_approval') {
          if (!initial.detail.shared) {
            setRetryRunId(runId);
            const endNotice = runEndNoticeOfStream(status, endReason);
            if (endNotice) runEndedWithNotice.current = true;
            setRunEndNotice(endNotice);
          } else {
            sharedRunError.current =
              status === 'failed' ? sharedRunErrorText(endReason) : undefined;
          }
        }
        // The run is over: the next drop of a connection starts a new count.
        if (status !== 'running') resetReconnectCount();
        if (runId === followingNextRef.current) {
          nextRunSeen.current = true;
          following(undefined);
        }
        if (
          status === 'running' &&
          activeRunRef.current?.id !== runId &&
          !followingNextRef.current
        ) {
          // A run began (this page's message, or the queue's): the queue
          // changed with it.
          refreshQueueRef.current();
        }
        if (
          status !== 'running' &&
          status !== 'waiting_approval' &&
          pendingRef.current.length > 0
        ) {
          reloadAfterEnd.current = true;
        }
        if (status === 'running' && startedRunNotified.current !== runId) {
          startedRunNotified.current = runId;
          onChangedRef.current?.();
        }
        setActiveRun(current =>
          status === 'running' || status === 'waiting_approval'
            ? {
                cancelRequested: false,
                startedAt: new Date().toISOString(),
                ...(current?.id === runId ? current : undefined),
                id: runId,
                sessionId,
                status,
              }
            : undefined,
        );
      } else if (part.type === 'data-notice') {
        setNotice(part.data.code);
      } else if (part.type === 'data-inserted') {
        readSeqs.current.add(part.data.seq);
        setPending(current => current.filter(m => m.seq !== part.data.seq));
      } else if (part.type === 'data-queue') {
        const { nextRunId, ...next } = part.data;
        setQueue(next);
        setQueueNotice(undefined);
        if (nextRunId) {
          nextRun.current = nextRunId;
          following(nextRunId);
        }
      }
    },
    onFinish: () => {
      openedRunning.current = false;
      setSettledCount(count => count + 1);
      // A run that ended otherwise, or with messages it did not read, is read
      // again whole after the request.
      if (
        completedRun.current &&
        !reloadAfterEnd.current &&
        !initial.detail.shared
      ) {
        completedRun.current = false;
        api.getSession(sessionId).then(
          detail => {
            if (!mounted.current) return;
            showRuns(detail);
            if (detail.items.length > 0) {
              const persisted = itemsToMessages(detail);
              chatRef.current?.setMessages(current =>
                attachPersistedSeq(current, persisted),
              );
            }
          },
          () => {
            // The answer shows no usage.
          },
        );
      }
    },
    onError: error => {
      openedRunning.current = false;
      pendingDecision.current = undefined;
      setSettledCount(count => count + 1);
      const name = sendNowRefused.current ? errorNameOf(error) : undefined;
      if (name === 'QueuedMessageNotFound') {
        setQueueNotice(QUEUED_GONE_TEXT);
      } else if (name === 'RunStillStopping') {
        setQueueNotice(RUN_STILL_STOPPING_TEXT);
      } else if (!runEndedWithNotice.current) {
        setFailure(sharedRunError.current ?? describeError(error));
      }
    },
  });
  chatRef.current = chat;

  /**
   * Reads the session again and shows what is stored. With `carryOn`, a run
   * that is left with all its decisions stored is carried on, once: the request
   * that failed is this page's own, so no other request has taken it over.
   * With `reconnect`, a run that is still `running` is joined again (the
   * stream dropped, not the run): see `scheduleReconnect`.
   */
  const reload = useCallback(
    async (opts?: { carryOn?: boolean; reconnect?: boolean }) => {
      try {
        const detail = await api.getSession(sessionId);
        if (!mounted.current) return;
        chatRef.current?.setMessages(itemsToMessages(detail));
        setActiveRun(detail.run);
        showRuns(detail);
        applyQueue(detail.queue, true);
        setPending(pendingInserts(detail));
        setResendDraft(lastUserDraft(detail.items));
        setDecisions(decisionsOf(detail.items));
        if (opts?.carryOn && detail.resumable && !carryOnTried.current) {
          carryOnTried.current = true;
          runEndedWithNotice.current = false;
          const body: ChatRequestBody = { resume: true };
          chatRef.current?.sendMessage(undefined, { body });
        } else if (opts?.reconnect && detail.run?.status === 'running') {
          scheduleReconnect();
        }
      } catch (error) {
        if (mounted.current) setFailure(describeError(error));
      }
    },
    [api, applyQueue, scheduleReconnect, sessionId, showRuns],
  );
  reloadRef.current = reload;

  /**
   * "Send now" stopped the run and stored the message: shows both. What the new
   * run writes comes with its stream.
   */
  showSentNowRef.current = async () => {
    try {
      const detail = await api.getSession(sessionId);
      if (!mounted.current) return;
      const messages = itemsToMessages(detail);
      const sent = messages.map(m => m.role).lastIndexOf('user');
      chatRef.current?.setMessages(messages.slice(0, sent + 1));
      showRuns(detail);
      applyQueue(detail.queue, true);
      setPending(pendingInserts(detail));
      setDecisions(decisionsOf(detail.items));
    } catch {
      // The page keeps what it showed; the session is read when the run ends.
    }
  };

  sendNowRef.current = async message => {
    stopReconnecting();
    pendingDecision.current = undefined;
    runEndedWithNotice.current = false;
    reloadAfterEnd.current = false;
    // The stream of the run that goes on ends here; the one of the next run
    // takes its place.
    await chatRef.current?.stop();
    await waitUntilIdle();
    appendLocalMessage(localMessageOf(message));
    reloadAfterEnd.current = true;
    return new Promise<boolean>(resolve => {
      sendNowSettled.current = resolve;
      const body: ChatRequestBody = { sendQueuedId: message.id };
      chatRef.current
        ?.sendMessage(undefined, { body })
        .finally(() => resolve(false));
    });
  };

  /**
   * The queue started the next run on this backend: read the session, which
   * has its message and the queue without it, and follow the run from its
   * first item. The stream of the run before has ended.
   */
  const followNextRun = async (runId: string) => {
    nextRunSeen.current = false;
    try {
      await reload();
      await chatRef.current?.resumeStream();
    } finally {
      // The stream of this run may have named the next one: keep that.
      if (mounted.current && followingNextRef.current === runId) {
        following(undefined);
      }
    }
    // Nothing streamed (the run was over already): show what is stored.
    if (!nextRunSeen.current && !nextRun.current) await reload();
  };

  // A request has ended: follow the run that goes on, or show what is stored
  // when the stream did not end with the answer.
  const { status } = chat;
  useEffect(() => {
    if (status === 'submitted') {
      setNotice(undefined);
      return;
    }
    if (status !== 'ready' && status !== 'error') return;
    onChanged?.();
    // A decision made on this page is known to the log, not to the stream:
    // read who decided it and when.
    const missing = decidedCalls(chatRef.current?.messages ?? []).filter(
      id => !decisions[id] && !askedForDecisions.current.has(id),
    );
    if (missing.length > 0) {
      missing.forEach(id => askedForDecisions.current.add(id));
      api
        .getSession(sessionId)
        .then(detail => {
          if (mounted.current) setDecisions(decisionsOf(detail.items));
        })
        .catch(() => {
          // The cards show the result without who decided it.
        });
    }
    if (sendNowRefused.current) {
      // Nothing was sent: show what is stored, and join the run again when it
      // still goes on (its stream was closed for the new one).
      sendNowRefused.current = false;
      reloadAfterEnd.current = false;
      // What it says is on the screen already: in the queue, or as the error.
      chatRef.current?.clearError();
      reload().then(() => chatRef.current?.resumeStream());
    } else if (nextRun.current) {
      // The queue started a run: show its message, and follow it.
      const runId = nextRun.current;
      nextRun.current = undefined;
      followNextRun(runId);
    } else if (followAfter.current) {
      followAfter.current = false;
      chatRef.current?.resumeStream().then(
        () => reload(),
        () => reload(),
      );
    } else if (skipReloadAfterRefusedRetry.current) {
      skipReloadAfterRefusedRetry.current = false;
      lastRunStatus.current = undefined;
      reloadAfterEnd.current = false;
    } else if (
      status === 'error' ||
      reloadAfterEnd.current ||
      (lastRunStatus.current &&
        ENDED_WITHOUT_ANSWER.includes(lastRunStatus.current))
    ) {
      lastRunStatus.current = undefined;
      reloadAfterEnd.current = false;
      const dropped =
        status === 'error' && isConnectionDrop(chatRef.current?.error);
      reload({ carryOn: status === 'error', reconnect: dropped });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useCrossTabSync({
    shared: Boolean(initial.detail.shared),
    liveActivity: options.liveActivity,
    mounted,
    openedRunning,
    refreshQueueRef,
    getChatStatus: () => chatRef.current?.status ?? 'ready',
    resumeStream: () =>
      chatRef.current ? chatRef.current.resumeStream() : Promise.resolve(),
    reload,
  });

  /**
   * Sends a new message through the chat. Resolves with `false` when its
   * request failed before the stream began: the message leaves the list, and
   * the caller gives it back to the user. The error stays on the screen.
   */
  const sendNew = useCallback(
    async (draft: OutgoingMessage) => {
      stopReconnecting();
      sendRefused.current = false;
      // A new request: an error of this request must show, even after a run
      // that ended with a notice.
      runEndedWithNotice.current = false;
      await chatRef.current?.sendMessage(
        { text: draft.text, ...draftMetadata(draft) },
        draft.page === undefined ? undefined : { body: { page: draft.page } },
      );
      if (!sendRefused.current) return true;
      sendRefused.current = false;
      // The chat added the message before the request; no answer came after it.
      chatRef.current?.setMessages(current =>
        current[current.length - 1]?.role === 'user'
          ? current.slice(0, -1)
          : current,
      );
      return false;
    },
    [stopReconnecting],
  );

  // Opening the session: carry on a run whose decisions are all stored, or
  // send the first message of a new session. Once.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (initial.detail.resumable) {
      runEndedWithNotice.current = false;
      const body: ChatRequestBody = { resume: true };
      chatRef.current?.sendMessage(undefined, { body });
    } else if (
      options.firstMessage ||
      (options.firstAttachments && options.firstAttachments.length > 0)
    ) {
      const first: OutgoingMessage = {
        text: options.firstMessage ?? '',
        ...(options.firstAttachments?.length && {
          attachments: options.firstAttachments,
        }),
        ...(options.firstReferences?.length && {
          references: options.firstReferences,
        }),
      };
      sendNew(first).then(sent => {
        if (!sent && mounted.current) setFirstNotSent(first);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Starts a run with the message (no run goes on). */
  const sendDirect = useCallback(
    async (draft: OutgoingMessage): Promise<boolean> => {
      carryOnTried.current = false;
      setFailure(undefined);
      setQueueNotice(undefined);
      setInterrupted(false);
      setResendDraft(draft);
      await waitUntilIdle();
      return sendNew(draft);
    },
    [sendNew, setQueueNotice, waitUntilIdle],
  );
  sendDirectRef.current = sendDirect;

  /** Sends a message that was not read again; not while a run goes on. */
  const sendTextAgain = useCallback(
    async (draft: OutgoingMessage): Promise<boolean> =>
      activeRunRef.current ? false : sendDirect(draft),
    [sendDirect],
  );

  /**
   * Inserts the message into the run. A 409 means that the run is not what the
   * screen thought: read the session, and take the way that fits.
   */
  const insertText = useCallback(
    async (
      runId: string,
      draft: OutgoingMessage,
      retry = true,
    ): Promise<boolean> => {
      setFailure(undefined);
      setQueueNotice(undefined);
      try {
        const body = {
          ...messageBody(draft, getMessagePage()),
          ...withPortal(getPortalRef.current?.()),
        };
        const item = await api.insertMessage(sessionId, runId, body);
        // The stream may have said the model read it before this answer came.
        if (!readSeqs.current.has(item.seq)) {
          const stored =
            item.kind === 'user_message' ? item.attachments : undefined;
          let attachments = stored;
          if (!attachments || attachments.length === 0) {
            attachments = draft.attachments;
          }
          if (!attachments || attachments.length === 0) {
            attachments = undefined;
          }
          const saved = item.kind === 'user_message' ? item : undefined;
          const page = saved?.page ?? body.page;
          // What was sent has no `entity` yet: the tag shows the entity ref.
          const references = saved?.references?.length
            ? saved.references
            : (draft.references as ChatMessageReference[] | undefined);
          setPending(current => [
            ...current,
            {
              seq: item.seq,
              text: draft.text,
              ...(attachments ? { attachments } : {}),
              ...(page ? { page } : {}),
              ...(references?.length ? { references } : {}),
            },
          ]);
        }
        return true;
      } catch (error) {
        if (statusOf(error) !== 409) {
          setFailure(describeError(error));
          return false;
        }
        let detail: ChatSessionDetail;
        try {
          detail = await api.getSession(sessionId);
        } catch (reading) {
          setFailure(describeError(reading));
          return false;
        }
        if (!mounted.current) return false;
        setActiveRun(detail.run);
        applyQueue(detail.queue);
        setPending(pendingInserts(detail));
        const current = detail.run;
        if (
          errorNameOf(error) === 'InsertLimitReached' ||
          current?.status === 'waiting_approval'
        ) {
          return queueText(draft);
        }
        if (current?.status === 'running' && current.id !== runId && retry) {
          return insertText(current.id, draft, false);
        }
        if (!current) return sendDirect(draft);
        setFailure(RUN_CANNOT_TAKE_TEXT);
        return false;
      }
    },
    [
      api,
      applyQueue,
      getMessagePage,
      queueText,
      sendDirect,
      sessionId,
      setQueueNotice,
    ],
  );

  /**
   * The message of the box with Enter: a new run when none goes on, an insert
   * into the run, or, while the run waits for a decision, the queue. Resolves
   * with `false` when the message was not taken.
   */
  const send = useCallback(
    async (input: string | OutgoingMessage): Promise<boolean> => {
      const draft = draftOf(input);
      const run = activeRunRef.current;
      if (!run) return sendDirect(draft);
      if (run.status === 'waiting_approval') {
        return queueText(draft);
      }
      return insertText(run.id, draft);
    },
    [insertText, queueText, sendDirect],
  );

  /** The message with Ctrl or Cmd and Enter, or the Queue button. */
  const queueMessage = useCallback(
    async (input: string | OutgoingMessage): Promise<boolean> => {
      const draft = draftOf(input);
      return activeRunRef.current ? queueText(draft) : sendDirect(draft);
    },
    [queueText, sendDirect],
  );

  const sendAgain = useCallback(async () => {
    if (hasContent(resendDraft) && resendDraft) await sendDirect(resendDraft);
  }, [resendDraft, sendDirect]);

  const retry = useCallback(async (): Promise<boolean> => {
    const targetRunId = retryRunId;
    if (!targetRunId || activeRunRef.current) return false;
    stopReconnecting();
    carryOnTried.current = false;
    retryRefused.current = false;
    skipReloadAfterRefusedRetry.current = false;
    runEndedWithNotice.current = false;
    setFailure(undefined);
    const prevMessages = chatRef.current?.messages ?? [];
    const prevNotice = runEndNotice;
    const prevInterrupted = interrupted;
    const prevRetryRunId = retryRunId;
    setRunEndNotice(undefined);
    setInterrupted(false);
    setRetryRunId(undefined);
    chatRef.current?.setMessages(collapseLastAnswer(prevMessages));
    await chatRef.current?.sendMessage(
      {
        role: 'user',
        parts: [{ type: 'data-retry', id: `retry-${Date.now()}`, data: {} }],
      },
      { body: { retryRunId: targetRunId } },
    );
    if (!retryRefused.current) return true;
    retryRefused.current = false;
    chatRef.current?.setMessages(prevMessages);
    setRunEndNotice(prevNotice);
    setInterrupted(prevInterrupted);
    setRetryRunId(prevRetryRunId);
    return false;
  }, [interrupted, retryRunId, runEndNotice, stopReconnecting]);

  const decide = useCallback(
    async (callId: string, approved: boolean) => {
      if (decidingRef.current) return;
      decidingRef.current = true;
      carryOnTried.current = false;
      stopReconnecting();
      setDeciding(true);
      setFailure(undefined);
      try {
        const messages = chatRef.current?.messages ?? [];
        const isReadCurrentPageApproval =
          approved && toolNameOfCall(messages, callId) === 'read_current_page';
        const approvalPage = isReadCurrentPageApproval
          ? prepareApprovalPageRef.current?.()
          : undefined;
        if (isLastDecision(messages, callId)) {
          pendingDecision.current = { callId, approved };
          const body: ChatRequestBody = {
            callId,
            approved,
            ...(isReadCurrentPageApproval && {
              page: approvalPage ?? null,
            }),
          };
          await chatRef.current?.addToolApprovalResponse({
            id: callId,
            approved,
            options: { body },
          });
        } else {
          const page = isReadCurrentPageApproval
            ? approvalPage
            : pageRef.current;
          const response = await retryWhenBusy(
            () =>
              api.decide(sessionId, callId, {
                approved,
                ...(page && { page }),
              }),
            { onWait: onBusyWait },
          );
          // A stream here means the request stored the last decision after
          // all (another tab decided the other calls). The loop runs; follow
          // it through the chat, and not through this body.
          const carriesOn = (
            response.headers.get('content-type') ?? ''
          ).includes(EVENT_STREAM);
          await response.body?.cancel();
          await chatRef.current?.addToolApprovalResponse({
            id: callId,
            approved,
          });
          if (carriesOn)
            chatRef.current?.resumeStream().then(
              () => reload(),
              () => reload(),
            );
        }
      } catch (error) {
        pendingDecision.current = undefined;
        setFailure(describeError(error));
        await reload({ carryOn: true });
      } finally {
        decidingRef.current = false;
        if (mounted.current) setDeciding(false);
      }
    },
    [api, onBusyWait, reload, sessionId, stopReconnecting],
  );

  const stop = useCallback(async () => {
    const run = activeRun;
    if (!run) return;
    stopReconnecting();
    try {
      await api.cancelRun(sessionId, run.id);
    } catch (error) {
      setFailure(describeError(error));
      await chatRef.current?.stop();
      return;
    }
    // A stream that is open ends with the run. With none open (the run waited
    // for a decision) nothing else tells the screen.
    const current = chatRef.current?.status;
    if (current !== 'streaming' && current !== 'submitted') await reload();
  }, [activeRun, api, reload, sessionId, stopReconnecting]);

  const messages = chat.messages;
  const awaiting = useMemo(() => awaitingCalls(messages), [messages]);
  const runUsage = useMemo(() => runUsageByMessage(runs), [runs]);

  return {
    messages,
    busy: chat.status === 'submitted' || chat.status === 'streaming',
    settledCount,
    activeRun,
    awaiting,
    decisions,
    deciding,
    /** The usage of each run that ended, by the id of its assistant message. */
    runUsage,
    /** Runs of this session with their usage (only present for the owner). */
    runs,
    notice,
    /** A full backend refused the request; it is sent again soon. */
    busyWait,
    /** The first message of the session, which the backend did not take. */
    firstNotSent,
    interrupted,
    runEndNotice,
    retryRunId,
    canResend: hasContent(resendDraft),
    error:
      failure ??
      (!runEndNotice && chat.error ? describeError(chat.error) : undefined),
    pending,
    queue: queue.items,
    /** The queue waits for the user: no run goes on, and none is about to start. */
    queuePaused:
      queue.paused && queue.items.length > 0 && !activeRun && !followingNext,
    queuePausedReason: queue.pausedReason,
    queueNotice,
    /** The queue started a run that this page is about to follow. */
    followingNext: Boolean(followingNext),
    send,
    /** Reads the session again and shows what is stored. */
    reload,
    queueMessage,
    sendAgain,
    retry,
    sendTextAgain,
    queueMoving: moving,
    editQueued,
    removeQueued,
    moveQueued,
    sendQueuedNow,
    /** A "send now" is on its way. */
    sendingNow,
    continueQueue,
    decide,
    stop,
  };
}
