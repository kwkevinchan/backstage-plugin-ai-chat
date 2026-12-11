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
  AiChatLaunchRequest,
  AiChatPanelApi,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import {
  applyClose,
  applyLaunch,
  applyOpen,
  applyReset,
  applySelectSession,
  applySession,
  initialPanelState,
  type PanelState,
} from '../domain/panel';
import {
  createSendContentsStore,
  type SendContentsStore,
} from './sendContents';

export const ACTIVE_SESSION_STORAGE_KEY = 'ai-chat:active-session-id';

/**
 * Reads the last active session id from `sessionStorage`, falling back safely
 * to `undefined` when storage is unavailable or empty.
 */
export function readStoredActiveSessionId(): string | undefined {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return undefined;
    }
    const raw = window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    const trimmed = raw?.trim();
    return trimmed || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Persists or clears the active session id in `sessionStorage`, ignoring
 * storage errors (private mode, disabled storage, quota limits).
 */
export function writeStoredActiveSessionId(
  sessionId: string | undefined,
): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (sessionId) {
      window.sessionStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, sessionId);
    } else {
      window.sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

/**
 * The internal panel state and one-shot launch coordination backing an
 * {@link AiChatPanelApi} instance.
 */
export interface AiChatPanelStore {
  /** The current state. The same object until something changes. */
  getSnapshot(): PanelState;
  /** Calls `listener` after a change. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /**
   * The box of the panel: the references that `open()` and the user added,
   * and the page switch. It stays while the panel is closed.
   */
  contents: SendContentsStore;
  /** Returns the shared active session id across full-page and panel views. */
  getActiveSessionId(): string | undefined;
  /** Updates the shared active session id (persisted in `sessionStorage`). */
  setActiveSessionId(sessionId: string | undefined): void;
  /**
   * Clears the shared active session id. When `matchId` is provided, only
   * clears if it matches the stored active session id (and resets the panel
   * when it holds that session).
   */
  clearActiveSessionId(matchId?: string): void;
  /** Remembers or forgets the conversation on the panel. */
  setSession(sessionId: string | undefined): void;
  /** Switches the panel to an existing session, dropping any prior launch. */
  selectSession(sessionId: string): void;
  /** Clears the current session and launch context to start a new draft. */
  reset(): void;
  /**
   * Runs `task` once for this launch. A second call with the same id,
   * including one from a component that remounted, receives the same promise.
   * A task that fails is forgotten, so a later call can try again.
   */
  start<T>(launchId: number, task: () => Promise<T>): Promise<T>;
}

const stores = new WeakMap<AiChatPanelApi, AiChatPanelStore>();

/**
 * Creates one independent panel Utility API instance and associates its
 * internal store so the panel UI can coordinate sessions and launches.
 */
export function createAiChatPanelStore(): AiChatPanelApi {
  let state = initialPanelState();
  let activeSessionId: string | undefined = readStoredActiveSessionId();
  const storeListeners = new Set<() => void>();
  const openListeners = new Set<() => void>();
  const started = new Map<number, Promise<unknown>>();
  const contents = createSendContentsStore();

  const commit = (next: PanelState) => {
    if (next === state) return;
    const openChanged = next.open !== state.open;
    state = next;
    for (const listener of storeListeners) listener();
    if (openChanged) {
      for (const listener of openListeners) listener();
    }
  };

  const syncActiveSessionId = (next: string | undefined) => {
    const trimmed = next?.trim() || undefined;
    activeSessionId = trimmed;
    writeStoredActiveSessionId(trimmed);
  };

  const subscribeStore = (listener: () => void) => {
    storeListeners.add(listener);
    return () => {
      storeListeners.delete(listener);
    };
  };

  const subscribeOpen = (listener: () => void) => {
    openListeners.add(listener);
    return () => {
      openListeners.delete(listener);
    };
  };

  const api: AiChatPanelApi = {
    isOpen: () => state.open,
    open(request?: AiChatLaunchRequest) {
      if (Array.isArray(request?.references)) {
        contents.add(request.references);
      }
      if (
        request !== undefined &&
        (request.prompt !== undefined || request.entityRef !== undefined)
      ) {
        commit(applyLaunch(state, request));
      } else {
        const resumeId = activeSessionId ?? readStoredActiveSessionId();
        if (resumeId && state.sessionId !== resumeId) {
          activeSessionId = resumeId;
          commit(applySelectSession(applyOpen(state), resumeId));
        } else {
          commit(applyOpen(state));
        }
      }
    },
    close() {
      commit(applyClose(state));
    },
    subscribe: subscribeOpen,
  };

  const store: AiChatPanelStore = {
    getSnapshot: () => state,
    subscribe: subscribeStore,
    contents,
    getActiveSessionId: () => activeSessionId ?? readStoredActiveSessionId(),
    setActiveSessionId(sessionId) {
      syncActiveSessionId(sessionId);
      if (sessionId === undefined && !state.open && state.sessionId) {
        commit(applyReset(state));
      }
    },
    clearActiveSessionId(matchId) {
      const current = activeSessionId ?? readStoredActiveSessionId();
      if (matchId !== undefined) {
        if (current === matchId) {
          syncActiveSessionId(undefined);
        }
        if (state.sessionId === matchId) {
          commit(applyReset(state));
        }
        return;
      }
      syncActiveSessionId(undefined);
      if (!state.open && state.sessionId !== undefined) {
        commit(applyReset(state));
      }
    },
    setSession(sessionId) {
      syncActiveSessionId(sessionId);
      commit(applySession(state, sessionId));
    },
    selectSession(sessionId) {
      syncActiveSessionId(sessionId);
      commit(applySelectSession(state, sessionId));
    },
    reset() {
      syncActiveSessionId(undefined);
      commit(applyReset(state));
    },
    start<T>(launchId: number, task: () => Promise<T>): Promise<T> {
      const existing = started.get(launchId);
      if (existing) return existing as Promise<T>;
      const promise = task().finally(() => {
        if (started.get(launchId) === promise) {
          started.delete(launchId);
        }
      });
      // Stored before the first await, so a remount that runs at once shares it.
      started.set(launchId, promise);
      return promise;
    },
  };

  stores.set(api, store);
  return api;
}

/**
 * Returns the internal store backing `api`. Throws when `api` was not created
 * by {@link createAiChatPanelStore}.
 */
export function getAiChatPanelStore(api: AiChatPanelApi): AiChatPanelStore {
  const store = stores.get(api);
  if (!store) {
    throw new Error(
      'aiChatPanelApiRef must be implemented by createAiChatPanelStore()',
    );
  }
  return store;
}

/**
 * Returns the internal store backing `api`, or `undefined` when `api` is
 * absent or not backed by {@link createAiChatPanelStore}.
 */
export function getOptionalAiChatPanelStore(
  api: AiChatPanelApi | undefined,
): AiChatPanelStore | undefined {
  return api ? stores.get(api) : undefined;
}
