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

import { useCallback, useState } from 'react';

export const PANEL_PINNED_STORAGE_KEY = 'ai-chat:panel-pinned';
export const PANEL_DEFAULT_PINNED = true;

/** Reads the persisted pin preference, falling back safely to `PANEL_DEFAULT_PINNED`. */
export function readStoredPanelPinned(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return PANEL_DEFAULT_PINNED;
    }
    const raw = window.localStorage.getItem(PANEL_PINNED_STORAGE_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return PANEL_DEFAULT_PINNED;
  } catch {
    return PANEL_DEFAULT_PINNED;
  }
}

/** Persists the pin preference, ignoring storage failures (private mode, quota, disabled storage). */
export function writeStoredPanelPinned(pinned: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(PANEL_PINNED_STORAGE_KEY, String(pinned));
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Manages whether `AiChatPanel` stays open while interacting with the main
 * Backstage page (`pinned = true`) or auto-collapses on outside clicks / `Esc`
 * (`pinned = false`), persisting the preference in `localStorage`.
 */
export function usePanelPinned() {
  const [pinned, setPinnedState] = useState(readStoredPanelPinned);

  const setPinned = useCallback((next: boolean) => {
    setPinnedState(next);
    writeStoredPanelPinned(next);
  }, []);

  const togglePinned = useCallback(() => {
    setPinnedState(prev => {
      const next = !prev;
      writeStoredPanelPinned(next);
      return next;
    });
  }, []);

  return { pinned, setPinned, togglePinned };
}
