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

import { useEffect, useRef } from 'react';
import { useApiHolder } from '@backstage/core-plugin-api';
import {
  aiChatPageContextApiRef,
  type PageContextProvider,
} from '../pageContext';

const PAGE_CONTEXT_ORDER = Symbol.for(
  '@kwkevinchan/backstage-plugin-ai-chat/page-context-order',
);

let nextMountOrder = 0;

type OrderedPageContextReader = (() =>
  | ReturnType<Extract<PageContextProvider, (...args: never[]) => unknown>>
  | undefined) & {
  [PAGE_CONTEXT_ORDER]?: number;
};

/**
 * Registers structured page context for the AI chat while this component is
 * mounted, and automatically clears it on unmount.
 *
 * Accepts either a static {@link PageContextContribution} object or a lazy
 * callback `() => PageContextContribution | undefined`. The registration stays
 * stable across re-renders without rewriting the registry; callbacks are only
 * invoked on demand when the user sends, inserts, or queues a message.
 *
 * When nested components call this hook, the innermost (most recently mounted)
 * active registration takes precedence. When the AI chat plugin is not
 * installed, this hook is a no-op.
 *
 * @public
 */
export function useAiChatPageContext(
  contribution: PageContextProvider | undefined,
): void {
  const api = useApiHolder().get(aiChatPageContextApiRef);
  const latestRef = useRef(contribution);
  latestRef.current = contribution;
  const orderRef = useRef<number | null>(null);
  if (orderRef.current === null) {
    nextMountOrder += 1;
    orderRef.current = nextMountOrder;
  }

  useEffect(() => {
    if (!api) return undefined;
    const reader: OrderedPageContextReader = () => {
      const current = latestRef.current;
      return typeof current === 'function' ? current() : current;
    };
    reader[PAGE_CONTEXT_ORDER] = orderRef.current ?? undefined;
    return api.register(reader);
  }, [api]);
}
