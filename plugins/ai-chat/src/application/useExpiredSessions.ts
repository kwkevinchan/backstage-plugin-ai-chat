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
import { describeError } from '../adapters/describeError';

export type ExpiredSessions = {
  /** The backend keeps expired sessions; false until the list has answered. */
  enabled: boolean;
  items: ChatExpiredSessionSummary[];
  error?: string;
  /** Reads the list again, for example after the user opened its tab. */
  reload(): void;
};

/** The expired sessions of the user (SE-07), read when the page opens. */
export function useExpiredSessions(api: AiChatApi): ExpiredSessions {
  const [state, setState] = useState<Omit<ExpiredSessions, 'reload'>>({
    enabled: false,
    items: [],
  });
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const reload = useCallback(() => {
    api.listExpiredSessions().then(
      list => {
        if (mounted.current) {
          setState({ enabled: list.enabled, items: list.items });
        }
      },
      error => {
        if (mounted.current) {
          setState(previous => ({ ...previous, error: describeError(error) }));
        }
      },
    );
  }, [api]);
  useEffect(reload, [reload]);
  return { ...state, reload };
}
