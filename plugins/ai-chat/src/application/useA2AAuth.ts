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
import { useLocation, useNavigate } from 'react-router-dom';
import type { AiChatApi } from '../api';
import { describeError } from './describeError';

export const A2A_AUTH_CONNECTED_PARAM = 'a2aAuthConnected';
export const A2A_AUTH_ERROR_PARAM = 'a2aAuthError';
const A2A_EXTERNAL_TASK_ID_PARAM = 'externalTaskId';

function describeA2AAuthError(code: string): string {
  switch (code) {
    case 'access_denied':
      return 'A2A authorization was denied. Authorize again when you are ready to continue the task.';
    case 'invalid_state':
      return 'A2A authorization expired or was already completed. Please start authorizing again.';
    case 'issuer_mismatch':
    case 'issuer_missing':
      return 'A2A authorization failed issuer verification. Contact your administrator.';
    case 'missing_code':
      return 'A2A authorization returned without an authorization code. Please try again.';
    case 'token_exchange_failed':
    case 'callback_failed':
      return 'Could not complete A2A authorization. Please try again.';
    default:
      return `A2A authorization failed (${code}). Please try again.`;
  }
}

export interface A2AAuthConnectedNotice {
  targetId: string;
  externalTaskId?: string;
}

export interface A2AAuthState {
  busyTargetId?: string;
  error?: string;
  authError?: string;
  connectedNotice?: A2AAuthConnectedNotice;
  startOAuth(targetId: string, externalTaskId?: string): Promise<void>;
  dismissAuthError(): void;
  dismissConnectedNotice(): void;
  clearError(): void;
}

/**
 * Manages A2A OAuth 2.1 callback parameters (`?a2aAuthConnected=`,
 * `?a2aAuthError=`, `&externalTaskId=`) and starts interactive OAuth flows for
 * `AUTH_REQUIRED` cards while preserving the return path and `externalTaskId`.
 */
export function useA2AAuth(
  api: AiChatApi,
  options?: {
    enabled?: boolean;
    onNavigateExternal?: (url: string) => void;
  },
): A2AAuthState {
  const enabled = options?.enabled ?? true;
  const onNavigateExternal = options?.onNavigateExternal;
  const location = useLocation();
  const navigate = useNavigate();

  const [busyTargetId, setBusyTargetId] = useState<string>();
  const [error, setError] = useState<string>();
  const [authError, setAuthError] = useState<string>();
  const [connectedNotice, setConnectedNotice] =
    useState<A2AAuthConnectedNotice>();

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const params = new URLSearchParams(location.search);
    const rawError = params.get(A2A_AUTH_ERROR_PARAM);
    const rawConnected = params.get(A2A_AUTH_CONNECTED_PARAM);
    if (!rawError && !rawConnected) return;

    if (rawError) {
      setAuthError(describeA2AAuthError(rawError));
    } else if (rawConnected) {
      const externalTaskId =
        params.get(A2A_EXTERNAL_TASK_ID_PARAM)?.trim() || undefined;
      setConnectedNotice({
        targetId: rawConnected,
        ...(externalTaskId ? { externalTaskId } : {}),
      });
    }

    params.delete(A2A_AUTH_ERROR_PARAM);
    params.delete(A2A_AUTH_CONNECTED_PARAM);
    params.delete(A2A_EXTERNAL_TASK_ID_PARAM);
    const nextSearch = params.toString();
    navigate(
      `${location.pathname}${nextSearch ? `?${nextSearch}` : ''}${
        location.hash
      }`,
      { replace: true },
    );
  }, [enabled, location.hash, location.pathname, location.search, navigate]);

  const startOAuth = useCallback(
    async (targetId: string, externalTaskId?: string) => {
      if (!api.startA2AOAuth) return;
      setBusyTargetId(targetId);
      setError(undefined);
      try {
        const params = new URLSearchParams(location.search);
        params.delete(A2A_AUTH_ERROR_PARAM);
        params.delete(A2A_AUTH_CONNECTED_PARAM);
        params.delete(A2A_EXTERNAL_TASK_ID_PARAM);
        const search = params.toString();
        const redirectAfter = `${location.pathname}${
          search ? `?${search}` : ''
        }`;
        const res = await api.startA2AOAuth(targetId, {
          redirectAfter,
          ...(externalTaskId ? { externalTaskId } : {}),
        });
        if (onNavigateExternal) {
          onNavigateExternal(res.authorizationUrl);
        } else if (typeof window !== 'undefined') {
          window.location.assign(res.authorizationUrl);
        }
      } catch (cause) {
        if (mountedRef.current) {
          setError(describeError(cause));
        }
      } finally {
        if (mountedRef.current) {
          setBusyTargetId(undefined);
        }
      }
    },
    [api, location.pathname, location.search, onNavigateExternal],
  );

  const dismissAuthError = useCallback(() => setAuthError(undefined), []);
  const dismissConnectedNotice = useCallback(
    () => setConnectedNotice(undefined),
    [],
  );
  const clearError = useCallback(() => setError(undefined), []);

  return {
    busyTargetId,
    error,
    authError,
    connectedNotice,
    startOAuth,
    dismissAuthError,
    dismissConnectedNotice,
    clearError,
  };
}
