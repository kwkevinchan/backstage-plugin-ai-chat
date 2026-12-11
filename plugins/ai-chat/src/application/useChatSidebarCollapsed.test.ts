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

import { act, renderHook } from '@testing-library/react';
import {
  CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY,
  CHAT_SIDEBAR_NARROW_MEDIA_QUERY,
  readStoredChatSidebarCollapsed,
  useChatSidebarCollapsed,
  writeStoredChatSidebarCollapsed,
} from './useChatSidebarCollapsed';

function mockMatchMedia(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const mql = {
    get matches() {
      return matches;
    },
    media: CHAT_SIDEBAR_NARROW_MEDIA_QUERY,
    onchange: null,
    addEventListener: jest.fn(
      (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.add(listener);
      },
    ),
    removeEventListener: jest.fn(
      (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.delete(listener);
      },
    ),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn(),
  };
  const original = window.matchMedia;
  window.matchMedia = jest.fn(() => mql as unknown as MediaQueryList);
  return {
    setMatches(next: boolean) {
      matches = next;
      const event = { matches: next } as MediaQueryListEvent;
      for (const listener of listeners) {
        listener(event);
      }
    },
    restore() {
      window.matchMedia = original;
    },
  };
}

describe('useChatSidebarCollapsed', () => {
  beforeEach(() => {
    window.localStorage.removeItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY);
  });

  it('defaults to expanded on wide viewports and persists changes in localStorage', () => {
    const media = mockMatchMedia(false);
    try {
      const { result, unmount } = renderHook(() => useChatSidebarCollapsed());
      expect(result.current.collapsed).toBe(false);
      expect(result.current.isNarrow).toBe(false);
      expect(result.current.isDrawerOpen).toBe(false);

      act(() => result.current.collapse());
      expect(result.current.collapsed).toBe(true);
      expect(
        window.localStorage.getItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY),
      ).toBe('true');

      unmount();

      const second = renderHook(() => useChatSidebarCollapsed());
      expect(second.result.current.collapsed).toBe(true);

      act(() => second.result.current.expand());
      expect(second.result.current.collapsed).toBe(false);
      expect(
        window.localStorage.getItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY),
      ).toBe('false');
    } finally {
      media.restore();
    }
  });

  it('falls back safely to expanded when localStorage holds invalid values or throws', () => {
    window.localStorage.setItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY, 'bogus');
    expect(readStoredChatSidebarCollapsed()).toBe(false);

    const getSpy = jest
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('storage blocked');
      });
    const setSpy = jest
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('quota exceeded');
      });
    try {
      expect(readStoredChatSidebarCollapsed()).toBe(false);
      expect(() => writeStoredChatSidebarCollapsed(true)).not.toThrow();
    } finally {
      getSpy.mockRestore();
      setSpy.mockRestore();
    }
  });

  it('defaults to collapsed drawer on narrow viewports without overwriting wide-screen preference', () => {
    window.localStorage.setItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY, 'false');
    const media = mockMatchMedia(true);
    try {
      const { result } = renderHook(() => useChatSidebarCollapsed());
      expect(result.current.isNarrow).toBe(true);
      expect(result.current.collapsed).toBe(true);
      expect(result.current.isDrawerOpen).toBe(false);

      act(() => result.current.expand());
      expect(result.current.collapsed).toBe(false);
      expect(result.current.isDrawerOpen).toBe(true);
      expect(
        window.localStorage.getItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY),
      ).toBe('false');

      act(() => result.current.closeIfNarrow());
      expect(result.current.collapsed).toBe(true);
      expect(result.current.isDrawerOpen).toBe(false);
      expect(
        window.localStorage.getItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY),
      ).toBe('false');

      // Resizing back to wide restores the stored wide-screen preference.
      act(() => media.setMatches(false));
      expect(result.current.isNarrow).toBe(false);
      expect(result.current.collapsed).toBe(false);
      expect(result.current.isDrawerOpen).toBe(false);
    } finally {
      media.restore();
    }
  });
});
