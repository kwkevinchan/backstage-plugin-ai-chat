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

import { useEffect, useSyncExternalStore } from 'react';
import { useRouteRef } from '@backstage/core-plugin-api';
import { rootRouteRef } from '../routes';

const DEFAULT_CHAT_PATH = '/ai-chat';
const UUID_SEGMENT =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let mountedChatPageCount = 0;
const listeners = new Set<() => void>();

function notifyChatPageMountListeners(): void {
  listeners.forEach(listener => listener());
}

function subscribeChatPageMount(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getChatPageMountedSnapshot(): boolean {
  return mountedChatPageCount > 0;
}

/**
 * Registers an active `ChatPageContent` mount so the floating panel and page
 * context hooks reliably know when the standalone chat page is mounted, even
 * when hosted at `/` or opened with a non-UUID session id.
 */
export function useRegisterChatPageMount(): void {
  useEffect(() => {
    mountedChatPageCount += 1;
    notifyChatPageMountListeners();
    return () => {
      mountedChatPageCount = Math.max(0, mountedChatPageCount - 1);
      notifyChatPageMountListeners();
    };
  }, []);
}

/** Whether a standalone `ChatPageContent` is currently mounted on screen. */
export function useIsChatPageMounted(): boolean {
  return useSyncExternalStore(
    subscribeChatPageMount,
    getChatPageMountedSnapshot,
    getChatPageMountedSnapshot,
  );
}

/**
 * Resolves the mounted path of the chat page from `rootRouteRef`, falling
 * back to `/ai-chat` when the page route is not mounted in the host app or
 * test router. Trailing slashes are removed (empty string for `/`).
 */
export function useChatRootPath(): string {
  try {
    const rootRoute = useRouteRef(rootRouteRef);
    return rootRoute().replace(/\/+$/, '');
  } catch {
    return DEFAULT_CHAT_PATH;
  }
}

/** Whether `pathname` is on the chat page mounted at `rootPath`. */
export function isOnChatRootPath(pathname: string, rootPath: string): boolean {
  const base = rootPath.replace(/\/+$/, '');
  if (!base) {
    if (!pathname.startsWith('/')) return false;
    const segments = pathname.split('/').filter(Boolean);
    if (segments.length === 0) return true;
    if (segments.length === 1) return UUID_SEGMENT.test(segments[0]);
    if (segments.length === 2) {
      return segments[0] === 'expired' && UUID_SEGMENT.test(segments[1]);
    }
    return false;
  }
  return pathname === base || pathname.startsWith(`${base}/`);
}
