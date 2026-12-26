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
import type { AiChatApi, McpOAuthServer } from '../api';
import { describeError } from './describeError';

const MCP_AUTH_ERROR_PARAM = 'mcpAuthError';
const MCP_OAUTH_PENDING_KEY = 'ai-chat:mcp-oauth-pending';

function describeMcpAuthError(code: string): string {
  switch (code) {
    case 'access_denied':
      return 'MCP authorization was denied. Connect again when you are ready to grant access.';
    case 'invalid_state':
      return 'MCP authorization expired or was already completed. Please start connecting again.';
    case 'issuer_mismatch':
      return 'MCP authorization failed issuer verification. Contact your administrator.';
    case 'missing_code':
      return 'MCP authorization returned without an authorization code. Please try again.';
    case 'callback_failed':
      return 'Could not complete MCP authorization. Please try again.';
    default:
      return `MCP authorization failed (${code}). Please try again.`;
  }
}

function statusSignatureOf(servers: readonly McpOAuthServer[]): string {
  return servers.map(s => `${s.id}:${s.status}`).join('|');
}

function readPendingReturn(): boolean {
  try {
    return typeof sessionStorage !== 'undefined'
      ? Boolean(sessionStorage.getItem(MCP_OAUTH_PENDING_KEY))
      : false;
  } catch {
    return false;
  }
}

function writePendingReturn(serverId: string | undefined): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (serverId) {
      sessionStorage.setItem(MCP_OAUTH_PENDING_KEY, serverId);
    } else {
      sessionStorage.removeItem(MCP_OAUTH_PENDING_KEY);
    }
  } catch {
    // Storage may be unavailable in restricted browser contexts.
  }
}

export interface McpServersState {
  servers: McpOAuthServer[];
  busyServerId?: string;
  error?: string;
  authError?: string;
  /**
   * Increments whenever server connection state changes (e.g. after returning
   * from OAuth authorization or disconnecting) so session tool lists refresh.
   */
  toolsRevision: number;
  connect(serverId: string): Promise<void>;
  disconnect(serverId: string): Promise<void>;
  reload(): Promise<void>;
  dismissAuthError(): void;
  clearError(): void;
}

/**
 * Tracks the signed-in user's personal OAuth MCP server statuses, handles
 * `?mcpAuthError=` callback alerts, and signals session tool lists to refresh
 * whenever an MCP connection changes or returns from authorization.
 */
export function useMcpServers(
  api: AiChatApi,
  options?: {
    enabled?: boolean;
    onNavigateExternal?: (url: string) => void;
  },
): McpServersState {
  const enabled = options?.enabled ?? true;
  const onNavigateExternal = options?.onNavigateExternal;
  const location = useLocation();
  const navigate = useNavigate();

  const [servers, setServers] = useState<McpOAuthServer[]>([]);
  const [busyServerId, setBusyServerId] = useState<string>();
  const [error, setError] = useState<string>();
  const [authError, setAuthError] = useState<string>();
  const [toolsRevision, setToolsRevision] = useState(0);

  const signatureRef = useRef<string | undefined>(undefined);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Read and clear `?mcpAuthError=` when redirected back from `/mcp/oauth/callback`.
  useEffect(() => {
    if (!enabled) return;
    const params = new URLSearchParams(location.search);
    const rawCode = params.get(MCP_AUTH_ERROR_PARAM);
    if (!rawCode) return;
    setAuthError(describeMcpAuthError(rawCode));
    writePendingReturn(undefined);
    params.delete(MCP_AUTH_ERROR_PARAM);
    const nextSearch = params.toString();
    navigate(
      `${location.pathname}${nextSearch ? `?${nextSearch}` : ''}${
        location.hash
      }`,
      { replace: true },
    );
  }, [enabled, location.hash, location.pathname, location.search, navigate]);

  const reload = useCallback(async () => {
    if (!enabled || !api.listMcpServers) return;
    try {
      const list = await api.listMcpServers();
      if (!mountedRef.current) return;
      setServers(list);
      const nextSig = statusSignatureOf(list);
      const pendingReturn = readPendingReturn();
      if (pendingReturn) {
        writePendingReturn(undefined);
      }
      if (
        pendingReturn ||
        (signatureRef.current !== undefined && signatureRef.current !== nextSig)
      ) {
        setToolsRevision(prev => prev + 1);
      }
      signatureRef.current = nextSig;
    } catch {
      // The chat continues without MCP account controls if the endpoint fails.
    }
  }, [api, enabled]);

  useEffect(() => {
    if (!enabled || !api.listMcpServers) return;
    void reload();
  }, [api, enabled, reload]);

  // Refresh status on window focus / tab visibility return when OAuth MCP
  // servers exist so completing authorization in another tab updates tools.
  const hasServers = servers.length > 0;
  useEffect(() => {
    if (!enabled || !hasServers || typeof window === 'undefined') {
      return undefined;
    }
    const onFocus = () => {
      void reload();
    };
    const onVisibility = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible'
      ) {
        void reload();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, hasServers, reload]);

  const connect = useCallback(
    async (serverId: string) => {
      if (!api.startMcpOAuth) return;
      setBusyServerId(serverId);
      setError(undefined);
      try {
        const params = new URLSearchParams(location.search);
        params.delete(MCP_AUTH_ERROR_PARAM);
        const search = params.toString();
        const redirectAfter = `${location.pathname}${
          search ? `?${search}` : ''
        }`;
        const res = await api.startMcpOAuth(serverId, { redirectAfter });
        writePendingReturn(serverId);
        if (onNavigateExternal) {
          onNavigateExternal(res.authorizationUrl);
        } else if (typeof window !== 'undefined') {
          window.location.assign(res.authorizationUrl);
        }
      } catch (cause) {
        writePendingReturn(undefined);
        if (mountedRef.current) {
          setError(describeError(cause));
        }
      } finally {
        if (mountedRef.current) {
          setBusyServerId(undefined);
        }
      }
    },
    [api, location.pathname, location.search, onNavigateExternal],
  );

  const disconnect = useCallback(
    async (serverId: string) => {
      if (!api.disconnectMcpOAuth) return;
      setBusyServerId(serverId);
      setError(undefined);
      try {
        await api.disconnectMcpOAuth(serverId);
        await reload();
        if (mountedRef.current) {
          setToolsRevision(prev => prev + 1);
        }
      } catch (cause) {
        if (mountedRef.current) {
          setError(describeError(cause));
        }
      } finally {
        if (mountedRef.current) {
          setBusyServerId(undefined);
        }
      }
    },
    [api, reload],
  );

  const dismissAuthError = useCallback(() => setAuthError(undefined), []);
  const clearError = useCallback(() => setError(undefined), []);

  return {
    servers,
    busyServerId,
    error,
    authError,
    toolsRevision,
    connect,
    disconnect,
    reload,
    dismissAuthError,
    clearError,
  };
}
