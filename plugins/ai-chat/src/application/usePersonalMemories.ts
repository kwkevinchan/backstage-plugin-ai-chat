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
  ChatMemory,
  CreateChatMemoryRequest,
  UpdateChatMemoryRequest,
} from '../api';
import { describeError } from '../adapters/describeError';

export interface PersonalMemoriesState {
  /**
   * True when the backend exposes `/api/ai-chat/memories` for this user.
   * Stays false when the optional memory module is not installed (reported via
   * `GET /input-config` or HTTP 404) or when the client does not implement
   * `listMemories`.
   */
  supported: boolean;
  items: ChatMemory[];
  loading: boolean;
  error?: string;
  reload(): Promise<void>;
  create(request: CreateChatMemoryRequest): Promise<ChatMemory | undefined>;
  update(
    id: string,
    request: UpdateChatMemoryRequest,
  ): Promise<ChatMemory | undefined>;
  remove(id: string): Promise<boolean>;
  clearError(): void;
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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();

  const mounted = useRef(true);
  const supportedRef = useRef(false);
  const generation = useRef(0);

  const explicitlyDisabled = inputConfig?.memories?.enabled === false;
  const readyToProbe = inputConfig !== undefined && !explicitlyDisabled;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    if (!api.listMemories || explicitlyDisabled) {
      if (mounted.current) {
        supportedRef.current = false;
        setSupported(false);
        setItems([]);
        setLoading(false);
      }
      return;
    }
    const mine = ++generation.current;
    if (mounted.current) {
      setLoading(true);
      setError(undefined);
    }
    try {
      const list = await api.listMemories();
      if (!mounted.current || mine !== generation.current) return;
      if (list === undefined) {
        supportedRef.current = false;
        setSupported(false);
        setItems([]);
      } else {
        supportedRef.current = true;
        setSupported(true);
        setItems(list);
      }
    } catch (cause) {
      if (!mounted.current || mine !== generation.current) return;
      if (isUnsupportedError(cause) || !supportedRef.current) {
        supportedRef.current = false;
        setSupported(false);
        setItems([]);
      } else {
        setError(describeError(cause));
      }
    } finally {
      if (mounted.current && mine === generation.current) {
        setLoading(false);
      }
    }
  }, [api, explicitlyDisabled]);

  useEffect(() => {
    if (!readyToProbe) {
      if (explicitlyDisabled && mounted.current) {
        supportedRef.current = false;
        setSupported(false);
        setItems([]);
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
        return created;
      } catch (cause) {
        if (mounted.current) setError(describeError(cause));
        return undefined;
      }
    },
    [api],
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
        return updated;
      } catch (cause) {
        if (mounted.current) setError(describeError(cause));
        return undefined;
      }
    },
    [api],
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
        return true;
      } catch (cause) {
        if (mounted.current) setError(describeError(cause));
        return false;
      }
    },
    [api],
  );

  const clearError = useCallback(() => setError(undefined), []);

  return {
    supported,
    items,
    loading,
    error,
    reload,
    create,
    update,
    remove,
    clearError,
  };
}
