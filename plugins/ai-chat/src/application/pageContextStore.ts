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
  AiChatPageContextApi,
  PageContextContribution,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';

const PAGE_CONTEXT_ORDER = Symbol.for(
  '@kwkevinchan/backstage-plugin-ai-chat/page-context-order',
);

interface PageContextEntry {
  readonly id: symbol;
  readonly read: () => PageContextContribution | undefined;
  readonly mountOrder?: number;
}

function readMountOrder(
  provider: () => PageContextContribution | undefined,
): number | undefined {
  const value = (provider as unknown as Record<symbol, unknown>)[
    PAGE_CONTEXT_ORDER
  ];
  return typeof value === 'number' ? value : undefined;
}

/**
 * Creates the in-memory LIFO registry backing `aiChatPageContextApiRef`.
 *
 * Nested page components resolve innermost-first (most recently registered,
 * preserving top-down React mount order when parents and children mount in the
 * same commit). Providers returning `undefined` or throwing fall through to
 * the next active registration so a misbehaving plugin hook never breaks
 * message sending.
 */
export function createAiChatPageContextStore(): AiChatPageContextApi {
  const entries: PageContextEntry[] = [];

  return {
    register(provider) {
      const id = Symbol('ai-chat-page-context');
      const mountOrder = readMountOrder(provider);
      const entry: PageContextEntry = { id, read: provider, mountOrder };
      if (mountOrder === undefined) {
        entries.push(entry);
      } else {
        let insertAt = entries.length;
        while (insertAt > 0) {
          const prev = entries[insertAt - 1];
          if (prev.mountOrder !== undefined && prev.mountOrder > mountOrder) {
            insertAt -= 1;
          } else {
            break;
          }
        }
        entries.splice(insertAt, 0, entry);
      }
      let removed = false;
      return () => {
        if (removed) return;
        removed = true;
        const idx = entries.findIndex(item => item.id === id);
        if (idx !== -1) {
          entries.splice(idx, 1);
        }
      };
    },

    getCurrent() {
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        try {
          const contribution = entries[i].read();
          if (contribution !== undefined) {
            return contribution;
          }
        } catch {
          // Ignore faulty plugin hooks and fall through to outer registrations.
        }
      }
      return undefined;
    },
  };
}
