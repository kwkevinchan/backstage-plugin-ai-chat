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

import { useRouteRef } from '@backstage/core-plugin-api';
import { rootRouteRef } from '../routes';

const DEFAULT_CHAT_PATH = '/ai-chat';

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
    return (
      segments.length <= 1 ||
      (segments.length === 2 && segments[0] === 'expired')
    );
  }
  return pathname === base || pathname.startsWith(`${base}/`);
}
