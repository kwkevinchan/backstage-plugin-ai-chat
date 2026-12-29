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
  ChatSession,
  ChatShare,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import type { UiText } from '../domain/uiText';
import { describeError } from './describeError';

/**
 * The shares of a session, whether the share dialog is open, and the copies
 * (forks) of the session. A viewer who cannot change it reads no shares.
 */
export function useSessionShares(options: {
  api: AiChatApi;
  sessionId: string;
  readOnly: boolean;
  onForked?(session: ChatSession): void;
}) {
  const { api, sessionId, readOnly, onForked } = options;
  const [shares, setShares] = useState<ChatShare[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [error, setError] = useState<UiText>();
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>(
    'loading',
  );
  const [loadError, setLoadError] = useState<UiText>();
  const [forking, setForking] = useState(false);

  useEffect(() => {
    if (readOnly) return () => undefined;
    let cancelled = false;
    setStatus('loading');
    api
      .listShares(sessionId)
      .then(list => {
        if (cancelled) return;
        setShares(list);
        setStatus('loaded');
        setLoadError(undefined);
      })
      .catch(cause => {
        // Shown in the share dialog, so the owner knows why Copy link is
        // missing and which shares exist.
        if (cancelled) return;
        setStatus('error');
        setLoadError(describeError(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [api, sessionId, readOnly]);

  const toggleDialog = () => {
    const opening = !dialogOpen;
    setDialogOpen(opening);
    // When the list failed to load, opening the dialog tries again.
    if (!opening || status !== 'error' || readOnly) return;
    setStatus('loading');
    api.listShares(sessionId).then(
      list => {
        setShares(list);
        setStatus('loaded');
        setLoadError(undefined);
      },
      cause => {
        setStatus('error');
        setLoadError(describeError(cause));
      },
    );
  };

  const stopLiveShare = async (shareId: string) => {
    setError(undefined);
    try {
      await api.revokeShare(sessionId, shareId);
      setShares(prev => prev.filter(s => s.id !== shareId));
    } catch (cause) {
      setError(describeError(cause));
    }
  };

  const forkingRef = useRef(false);
  const fork = useCallback(
    async (upToSeq?: number) => {
      if (forkingRef.current) return;
      forkingRef.current = true;
      setForking(true);
      setError(undefined);
      try {
        const created =
          upToSeq !== undefined
            ? await api.forkSession(sessionId, { upToSeq })
            : await api.forkSession(sessionId);
        onForked?.(created);
      } catch (cause) {
        setError(describeError(cause));
      } finally {
        forkingRef.current = false;
        setForking(false);
      }
    },
    [api, sessionId, onForked],
  );

  return {
    shares,
    setShares,
    status,
    loadError,
    /** The error of the last fork, or of stopping a share. */
    error,
    dialogOpen,
    toggleDialog,
    closeDialog: () => setDialogOpen(false),
    stopLiveShare,
    fork,
    forking,
  };
}
