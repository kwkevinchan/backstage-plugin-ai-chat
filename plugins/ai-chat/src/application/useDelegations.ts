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

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ChatDelegationSummary,
  DelegationDraft,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import type { UiText } from '../domain/uiText';
import {
  finishDelegationAuthPopup,
  startDelegationAuthorization,
  subscribeDelegationAuthResult,
} from './delegationAuthPopup';
import { describeError } from './describeError';

const POLL_MS = 5_000;

/** The sign-in of a delegation failed. */
export function authFailedText(error: string): UiText {
  if (error === 'DELEGATION_OFFLINE_TOKEN_REQUIRED') {
    return { say: t => t('delegations.offlineTokenRequired') };
  }
  return { say: t => t('delegations.authorizationFailed', { error }) };
}

/** Reads the outcome a sign-in put in the address, and takes it out. */
function takeAuthErrorFromAddress(): string | undefined {
  const url = new URL(window.location.href);
  const authError = url.searchParams.get('delegationAuthError') ?? undefined;
  if (!authError && !url.searchParams.has('delegationAuth')) return undefined;
  url.searchParams.delete('delegationAuth');
  url.searchParams.delete('delegationAuthError');
  window.history.replaceState(
    window.history.state,
    '',
    `${url.pathname}${url.search}${url.hash}`,
  );
  return authError;
}

/**
 * The delegation plans that wait for the user and the delegations of a
 * session, with their actions. They are read again when a run begins or ends
 * and, while a delegation goes on, every few seconds.
 */
export function useDelegations(options: {
  api: AiChatApi;
  sessionId: string;
  enabled: boolean;
  /** A run goes on. */
  inRun: boolean;
  /** Counts the streams that ended. */
  settledCount: number;
  /** A report came into the conversation: the session has new messages. */
  onReportDelivered(): Promise<void>;
}) {
  const { api, sessionId, enabled, inRun, settledCount, onReportDelivered } =
    options;

  const [drafts, setDrafts] = useState<DelegationDraft[]>([]);
  const [delegations, setDelegations] = useState<ChatDelegationSummary[]>([]);
  const [busyDelegationId, setBusyDelegationId] = useState<string>();
  const [busyDraftId, setBusyDraftId] = useState<string>();
  const [error, setError] = useState<UiText>();
  const [draftsError, setDraftsError] = useState<UiText>();
  // Updated during render so an in-flight refresh can see a session change
  // before its effect cleanup runs.
  const sessionRef = useRef(sessionId);
  sessionRef.current = sessionId;
  const onReportDeliveredRef = useRef(onReportDelivered);
  onReportDeliveredRef.current = onReportDelivered;
  const deliveredIdsRef = useRef<Set<string>>(new Set());
  const seededSessionRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    deliveredIdsRef.current = new Set();
    seededSessionRef.current = undefined;
    setDraftsError(undefined);
    if (typeof window === 'undefined') return;
    finishDelegationAuthPopup(sessionId);
    const authError = takeAuthErrorFromAddress();
    if (authError) {
      setError(authFailedText(authError));
    }
  }, [sessionId]);

  const applyDelegations = useCallback(
    (
      requestedSessionId: string,
      items: ChatDelegationSummary[],
      allowReload: boolean,
      freshSinceMs?: number,
    ) => {
      if (sessionRef.current !== requestedSessionId) return;
      const isSeeded = seededSessionRef.current === requestedSessionId;
      let hasNewDelivery = false;
      for (const item of items) {
        if (item.reportDeliveredAt) {
          const unseen = !deliveredIdsRef.current.has(item.id);
          const deliveredAtMs = Date.parse(item.reportDeliveredAt);
          const isFresh =
            freshSinceMs !== undefined &&
            Number.isFinite(deliveredAtMs) &&
            deliveredAtMs >= freshSinceMs;
          if (unseen && ((allowReload && isSeeded) || isFresh)) {
            hasNewDelivery = true;
          }
          deliveredIdsRef.current.add(item.id);
        }
      }
      seededSessionRef.current = requestedSessionId;
      setDelegations(items);
      if (hasNewDelivery) {
        void onReportDeliveredRef.current();
      }
    },
    [],
  );

  const load = useCallback(
    async (
      requestedSessionId: string,
      allowReload: boolean,
      freshSinceMs?: number,
      isCancelled?: () => boolean,
    ) => {
      if (!enabled) return;
      const [draftsResult, delegationsResult] = await Promise.allSettled([
        api.listDelegationDrafts
          ? api.listDelegationDrafts(requestedSessionId)
          : Promise.resolve([]),
        api.listDelegations
          ? api.listDelegations(requestedSessionId)
          : Promise.resolve([]),
      ]);
      if (isCancelled?.() || sessionRef.current !== requestedSessionId) {
        return;
      }
      if (draftsResult.status === 'fulfilled') {
        setDrafts(draftsResult.value);
        setDraftsError(undefined);
      } else {
        setDraftsError(describeError(draftsResult.reason));
      }
      if (delegationsResult.status === 'fulfilled') {
        applyDelegations(
          requestedSessionId,
          delegationsResult.value,
          allowReload,
          freshSinceMs,
        );
      }
    },
    [api, applyDelegations, enabled],
  );

  const refresh = useCallback(async () => {
    await load(sessionId, true);
  }, [load, sessionId]);

  // A sign-in in a popup ended: read the plans and delegations again.
  useEffect(
    () =>
      subscribeDelegationAuthResult(result => {
        if (result.sessionId && result.sessionId !== sessionRef.current) return;
        setError(
          result.status === 'error'
            ? authFailedText(result.error ?? 'unknown')
            : undefined,
        );
        void refresh();
      }),
    [refresh],
  );

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    const requestedSessionId = sessionId;
    const freshSinceMs = Date.now() - 5_000;
    void load(requestedSessionId, false, freshSinceMs, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [enabled, load, sessionId, inRun, settledCount]);

  const hasActive = delegations.some(
    d =>
      d.status === 'running' ||
      (d.status === 'waiting_approval' && Boolean(d.waitingForChildApproval)) ||
      (d.status === 'completed' && !d.reportDeliveredAt),
  );

  useEffect(() => {
    if (!enabled || !hasActive) return undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      if (timer !== undefined) return;
      timer = setInterval(() => {
        void refresh();
      }, POLL_MS);
    };
    const stop = () => {
      if (timer === undefined) return;
      clearInterval(timer);
      timer = undefined;
    };
    const isHidden = () =>
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (!isHidden()) {
      start();
    }
    const onVisibilityChange = () => {
      if (isHidden()) {
        stop();
      } else {
        void refresh();
        start();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
      stop();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [enabled, hasActive, refresh]);

  /** Runs an action of the user: busy while it goes on, and its error after. */
  const runAction = useCallback(
    async (
      setBusy: (id: string | undefined) => void,
      id: string,
      action: () => Promise<void>,
    ) => {
      setBusy(id);
      setError(undefined);
      try {
        await action();
      } catch (cause) {
        setError(describeError(cause));
      } finally {
        setBusy(undefined);
      }
    },
    [],
  );

  /** Opens the page that authorizes the plan. */
  const confirmDraft = useCallback(
    async (draftId: string) => {
      if (!api.authorizeDelegationDraft) return;
      await runAction(setBusyDraftId, draftId, async () => {
        const redirectAfter =
          typeof window !== 'undefined'
            ? `${window.location.pathname}${window.location.search}`
            : undefined;
        const res = await api.authorizeDelegationDraft!(sessionId, draftId, {
          ...(redirectAfter ? { redirectAfter } : {}),
        });
        startDelegationAuthorization(res.authorizationUrl);
      });
    },
    [api, runAction, sessionId],
  );

  const rejectDraft = useCallback(
    async (draftId: string) => {
      if (!api.rejectDelegationDraft) return;
      await runAction(setBusyDraftId, draftId, async () => {
        await api.rejectDelegationDraft!(sessionId, draftId);
        setDrafts(prev => prev.filter(d => d.id !== draftId));
      });
    },
    [api, runAction, sessionId],
  );

  const approveStep = useCallback(
    async (
      delegationId: string,
      stepId: string,
      decision: 'approve' | 'reject',
      inputHash?: string,
    ) => {
      if (!api.approveDelegationStep) return;
      await runAction(setBusyDelegationId, delegationId, async () => {
        await api.approveDelegationStep!(sessionId, delegationId, {
          stepId,
          decision,
          ...(inputHash ? { inputHash } : {}),
        });
        await refresh();
      });
    },
    [api, refresh, runAction, sessionId],
  );

  const appendMessage = useCallback(
    async (delegationId: string, message: string) => {
      if (!api.appendDelegationMessage) return;
      await runAction(setBusyDelegationId, delegationId, async () => {
        await api.appendDelegationMessage!(sessionId, delegationId, {
          message,
        });
        await refresh();
      });
    },
    [api, refresh, runAction, sessionId],
  );

  const stopDelegation = useCallback(
    async (delegationId: string) => {
      if (!api.stopDelegation) return;
      await runAction(setBusyDelegationId, delegationId, async () => {
        await api.stopDelegation!(sessionId, delegationId);
        await refresh();
      });
    },
    [api, refresh, runAction, sessionId],
  );

  return {
    drafts,
    delegations,
    busyDraftId,
    busyDelegationId,
    error,
    draftsError,
    refresh,
    confirmDraft,
    rejectDraft,
    approveStep,
    appendMessage,
    stopDelegation,
  };
}

export type Delegations = ReturnType<typeof useDelegations>;
