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
import { ResponseError } from '@backstage/errors';
import type { ChatInputConfig } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  AiChatApi,
  ApplyChatMemoryOrganizationRequest,
  ApplyChatMemoryOrganizationResult,
  ChatMemory,
  ChatMemoryListResponse,
  ChatMemoryOrganizePreview,
  CreateChatMemoryRequest,
  UpdateChatMemoryRequest,
} from '../api';
import type { UiText } from '../domain/uiText';
import { describeError } from './describeError';

/** The longest text that the backend takes for a memory. */
export const MEMORY_CONTENT_MAX_LENGTH = 500;

export interface PersonalMemoriesUsage {
  limit?: number;
  longTermCount?: number;
  longTermInjectedCount?: number;
  pinnedCount?: number;
  coreUsedChars?: number;
  coreMaxChars?: number;
  organizeEnabled: boolean;
}

export interface PersonalMemoriesState {
  /**
   * True when the backend exposes `/api/ai-chat/memories` for this user.
   * Stays false when the optional memory module is not installed (reported via
   * `GET /input-config` or HTTP 404) or when the client does not implement
   * `listMemories`.
   */
  supported: boolean;
  items: ChatMemory[];
  usage: PersonalMemoriesUsage;
  loading: boolean;
  error?: UiText;
  reload(): Promise<void>;
  create(request: CreateChatMemoryRequest): Promise<ChatMemory | undefined>;
  update(
    id: string,
    request: UpdateChatMemoryRequest,
  ): Promise<ChatMemory | undefined>;
  remove(id: string): Promise<boolean>;
  previewOrganize(signal?: AbortSignal): Promise<ChatMemoryOrganizePreview>;
  applyOrganize(
    request: ApplyChatMemoryOrganizationRequest,
  ): Promise<ApplyChatMemoryOrganizationResult>;
  clearError(): void;
}

const EMPTY_USAGE: PersonalMemoriesUsage = { organizeEnabled: false };

function extractUsage(payload: ChatMemoryListResponse): PersonalMemoriesUsage {
  return {
    ...(typeof payload.limit === 'number' ? { limit: payload.limit } : {}),
    ...(typeof payload.longTermCount === 'number'
      ? { longTermCount: payload.longTermCount }
      : {}),
    ...(typeof payload.longTermInjectedCount === 'number'
      ? { longTermInjectedCount: payload.longTermInjectedCount }
      : {}),
    ...(typeof payload.pinnedCount === 'number'
      ? { pinnedCount: payload.pinnedCount }
      : {}),
    ...(typeof payload.coreUsedChars === 'number'
      ? { coreUsedChars: payload.coreUsedChars }
      : {}),
    ...(typeof payload.coreMaxChars === 'number'
      ? { coreMaxChars: payload.coreMaxChars }
      : {}),
    organizeEnabled: payload.organizeEnabled === true,
  };
}

function isUnsupportedError(error: unknown): boolean {
  if (error instanceof ResponseError) {
    return error.response.status === 404 || error.response.status === 403;
  }
  return false;
}

/**
 * Loads and mutates the signed-in user's personal memories. Skips probing
 * `/api/ai-chat/memories` when `GET /input-config` reports `memories.enabled: false`
 * so browsers do not log 404 errors, while still degrading gracefully on HTTP 404
 * against older backends that omit `memories` from `/input-config`.
 */
export function usePersonalMemories(
  api: AiChatApi,
  inputConfig?: ChatInputConfig,
): PersonalMemoriesState {
  const [supported, setSupported] = useState(false);
  const [items, setItems] = useState<ChatMemory[]>([]);
  const [usage, setUsage] = useState<PersonalMemoriesUsage>(EMPTY_USAGE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<UiText>();

  const mounted = useRef(true);
  const supportedRef = useRef(false);
  const generation = useRef(0);
  // `loading` follows the reloads alone: a mutation that replaces the list
  // while a reload is out must not leave it on.
  const reloads = useRef(0);

  const explicitlyDisabled = inputConfig?.memories?.enabled === false;
  const readyToProbe = inputConfig !== undefined && !explicitlyDisabled;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const fetchMemoryPayload = useCallback(async (): Promise<
    ChatMemoryListResponse | undefined
  > => {
    if (api.listMemoriesWithUsage) {
      return api.listMemoriesWithUsage();
    }
    if (api.listMemories) {
      const list = await api.listMemories();
      return list === undefined ? undefined : { memories: list };
    }
    return undefined;
  }, [api]);

  const refreshUsageSilently = useCallback(async () => {
    if (!api.listMemoriesWithUsage) return;
    const mine = ++generation.current;
    try {
      const payload = await api.listMemoriesWithUsage();
      if (!mounted.current || mine !== generation.current || !payload) return;
      supportedRef.current = true;
      setSupported(true);
      setItems(payload.memories);
      setUsage(extractUsage(payload));
    } catch {
      // Keep the optimistic mutation result if the follow-up usage read fails.
    }
  }, [api]);

  const reload = useCallback(async () => {
    if (
      (!api.listMemoriesWithUsage && !api.listMemories) ||
      explicitlyDisabled
    ) {
      if (mounted.current) {
        supportedRef.current = false;
        setSupported(false);
        setItems([]);
        setUsage(EMPTY_USAGE);
        setLoading(false);
      }
      return;
    }
    const mine = ++generation.current;
    const myReload = ++reloads.current;
    if (mounted.current) {
      setLoading(true);
      setError(undefined);
    }
    try {
      const payload = await fetchMemoryPayload();
      if (!mounted.current || mine !== generation.current) return;
      if (payload === undefined) {
        supportedRef.current = false;
        setSupported(false);
        setItems([]);
        setUsage(EMPTY_USAGE);
      } else {
        supportedRef.current = true;
        setSupported(true);
        setItems(payload.memories);
        setUsage(extractUsage(payload));
      }
    } catch (cause) {
      if (!mounted.current || mine !== generation.current) return;
      if (isUnsupportedError(cause) || !supportedRef.current) {
        supportedRef.current = false;
        setSupported(false);
        setItems([]);
        setUsage(EMPTY_USAGE);
      } else {
        setError(describeError(cause));
      }
    } finally {
      if (mounted.current && myReload === reloads.current) {
        setLoading(false);
      }
    }
  }, [api, explicitlyDisabled, fetchMemoryPayload]);

  useEffect(() => {
    if (!readyToProbe) {
      if (explicitlyDisabled && mounted.current) {
        supportedRef.current = false;
        setSupported(false);
        setItems([]);
        setUsage(EMPTY_USAGE);
        setLoading(false);
      }
      return;
    }
    void reload();
  }, [explicitlyDisabled, readyToProbe, reload]);

  const create = useCallback(
    async (
      request: CreateChatMemoryRequest,
    ): Promise<ChatMemory | undefined> => {
      if (!api.createMemory) return undefined;
      setError(undefined);
      try {
        const created = await api.createMemory(request);
        if (mounted.current) {
          setItems(prev => [
            created,
            ...prev.filter(item => item.id !== created.id),
          ]);
        }
        await refreshUsageSilently();
        return created;
      } catch (cause) {
        if (mounted.current) setError(describeError(cause));
        return undefined;
      }
    },
    [api, refreshUsageSilently],
  );

  const update = useCallback(
    async (
      id: string,
      request: UpdateChatMemoryRequest,
    ): Promise<ChatMemory | undefined> => {
      if (!api.updateMemory) return undefined;
      setError(undefined);
      try {
        const updated = await api.updateMemory(id, request);
        if (mounted.current) {
          setItems(prev => prev.map(item => (item.id === id ? updated : item)));
        }
        await refreshUsageSilently();
        return updated;
      } catch (cause) {
        if (mounted.current) setError(describeError(cause));
        return undefined;
      }
    },
    [api, refreshUsageSilently],
  );

  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      if (!api.deleteMemory) return false;
      setError(undefined);
      try {
        await api.deleteMemory(id);
        if (mounted.current) {
          setItems(prev => prev.filter(item => item.id !== id));
        }
        await refreshUsageSilently();
        return true;
      } catch (cause) {
        if (mounted.current) setError(describeError(cause));
        return false;
      }
    },
    [api, refreshUsageSilently],
  );

  const previewOrganize = useCallback(
    async (signal?: AbortSignal): Promise<ChatMemoryOrganizePreview> => {
      if (!api.previewMemoryOrganization) {
        throw new Error('Memory organization is not supported.');
      }
      return api.previewMemoryOrganization(signal);
    },
    [api],
  );

  const applyOrganize = useCallback(
    async (
      request: ApplyChatMemoryOrganizationRequest,
    ): Promise<ApplyChatMemoryOrganizationResult> => {
      if (!api.applyMemoryOrganization) {
        throw new Error('Memory organization is not supported.');
      }
      try {
        const result = await api.applyMemoryOrganization(request);
        if (result.status === 'applied') {
          const mine = ++generation.current;
          if (mounted.current && mine === generation.current) {
            supportedRef.current = true;
            setSupported(true);
            setItems(result.memories);
            setUsage(extractUsage(result));
          }
        }
        return result;
      } catch (cause) {
        // Re-read the list in case the server committed before the response
        // reached the browser, then rethrow so the dialog can surface the error.
        void refreshUsageSilently();
        throw cause;
      }
    },
    [api, refreshUsageSilently],
  );

  const clearError = useCallback(() => setError(undefined), []);

  return {
    supported,
    items,
    usage,
    loading,
    error,
    reload,
    create,
    update,
    remove,
    previewOrganize,
    applyOrganize,
    clearError,
  };
}
