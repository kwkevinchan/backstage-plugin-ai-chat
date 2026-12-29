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
import type { ChatExpiredSessionSummary } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import type { UiText } from '../domain/uiText';
import { describeError } from './describeError';

export type ExpiredSessions = {
  /** The backend keeps expired sessions; false until the list has answered. */
  enabled: boolean;
  items: ChatExpiredSessionSummary[];
  error?: UiText;
  /** The backend has expired sessions after the ones in `items`. */
  hasMore: boolean;
  /** Reads the list again from the first page, for example after the user opened its tab. */
  reload(): void;
  /** Reads the next page and adds it to `items`. */
  loadMore(): void;
};

/** The expired sessions of the user (SE-07), read when the page opens. */
export function useExpiredSessions(api: AiChatApi): ExpiredSessions {
  const [state, setState] = useState<
    Omit<ExpiredSessions, 'reload' | 'loadMore'>
  >({
    enabled: false,
    items: [],
    hasMore: false,
  });
  const nextCursor = useRef<string | undefined>();
  // The newest request wins: a list that is read again while a page is on its
  // way does not get that page added to it.
  const generation = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const read = useCallback(
    (append: boolean) => {
      const mine = ++generation.current;
      const cursor = append ? nextCursor.current : undefined;
      (cursor
        ? api.listExpiredSessions({ cursor })
        : api.listExpiredSessions()
      ).then(
        list => {
          if (!mounted.current || mine !== generation.current) return;
          nextCursor.current = list.nextCursor;
          setState(previous => ({
            enabled: list.enabled,
            items: append ? [...previous.items, ...list.items] : list.items,
            hasMore: list.nextCursor !== undefined,
          }));
        },
        error => {
          if (mounted.current && mine === generation.current) {
            setState(previous => ({
              ...previous,
              error: describeError(error),
            }));
          }
        },
      );
    },
    [api],
  );
  const reload = useCallback(() => read(false), [read]);
  const loadMore = useCallback(() => {
    if (nextCursor.current !== undefined) read(true);
  }, [read]);
  useEffect(reload, [reload]);
  return { ...state, reload, loadMore };
}
