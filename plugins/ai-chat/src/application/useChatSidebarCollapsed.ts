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

import { useCallback, useEffect, useState } from 'react';

export const CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY =
  'ai-chat:chat-page-sidebar-collapsed';
export const CHAT_SIDEBAR_NARROW_MEDIA_QUERY = '(max-width: 959px)';

/**
 * Reads the persisted wide-screen sidebar collapse preference, falling back
 * safely to `false` (expanded) when storage is unavailable or invalid.
 */
export function readStoredChatSidebarCollapsed(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return false;
    }
    const raw = window.localStorage.getItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return false;
  } catch {
    return false;
  }
}

/**
 * Persists the wide-screen sidebar collapse preference, ignoring storage
 * errors (private mode, disabled storage, quota limits).
 */
export function writeStoredChatSidebarCollapsed(collapsed: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY,
      String(collapsed),
    );
  } catch {
    // Ignore storage errors.
  }
}

function readNarrowViewport(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia(CHAT_SIDEBAR_NARROW_MEDIA_QUERY).matches;
}

/**
 * Manages the collapsible state of the full-page `ChatPage` conversation
 * sidebar.
 *
 * - On wide viewports (`>= 960px`), defaults to expanded and persists user
 *   changes in `localStorage`.
 * - On narrow viewports (`< 960px`), defaults to collapsed as an overlay
 *   drawer without overwriting the user's wide-screen preference.
 */
export function useChatSidebarCollapsed() {
  const [isNarrow, setIsNarrow] = useState(readNarrowViewport);
  const [wideCollapsed, setWideCollapsed] = useState(
    readStoredChatSidebarCollapsed,
  );
  const [narrowOpen, setNarrowOpen] = useState(false);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return undefined;
    }
    const media = window.matchMedia(CHAT_SIDEBAR_NARROW_MEDIA_QUERY);
    setIsNarrow(media.matches);
    const onChange = (event: MediaQueryListEvent) => {
      setIsNarrow(event.matches);
      if (event.matches) {
        setNarrowOpen(false);
      }
    };
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    }
    media.addListener(onChange);
    return () => media.removeListener(onChange);
  }, []);

  const collapse = useCallback(() => {
    if (isNarrow) {
      setNarrowOpen(false);
      return;
    }
    setWideCollapsed(true);
    writeStoredChatSidebarCollapsed(true);
  }, [isNarrow]);

  const expand = useCallback(() => {
    if (isNarrow) {
      setNarrowOpen(true);
      return;
    }
    setWideCollapsed(false);
    writeStoredChatSidebarCollapsed(false);
  }, [isNarrow]);

  const toggle = useCallback(() => {
    if (isNarrow) {
      setNarrowOpen(prev => !prev);
      return;
    }
    setWideCollapsed(prev => {
      const next = !prev;
      writeStoredChatSidebarCollapsed(next);
      return next;
    });
  }, [isNarrow]);

  const closeIfNarrow = useCallback(() => {
    setNarrowOpen(prev => (prev ? false : prev));
  }, []);

  const collapsed = isNarrow ? !narrowOpen : wideCollapsed;
  const isDrawerOpen = isNarrow && narrowOpen;

  return {
    collapsed,
    isNarrow,
    isDrawerOpen,
    collapse,
    expand,
    toggle,
    closeIfNarrow,
  };
}
