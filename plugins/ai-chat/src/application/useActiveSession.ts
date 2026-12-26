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

import { useCallback } from 'react';
import { useApiHolder } from '@backstage/core-plugin-api';
import { aiChatPanelApiRef } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import {
  getOptionalAiChatPanelStore,
  readStoredActiveSessionId,
  writeStoredActiveSessionId,
} from './panelStore';

/**
 * The session that the user has open, which the chat page shares with the
 * panel. An app without the panel API keeps it in the storage only.
 */
export function useActiveSession() {
  const panelApi = useApiHolder().get(aiChatPanelApiRef);
  const panelStore = getOptionalAiChatPanelStore(panelApi);

  const getActiveSessionId = useCallback(
    () =>
      panelStore
        ? panelStore.getActiveSessionId()
        : readStoredActiveSessionId(),
    [panelStore],
  );

  const setActiveSessionId = useCallback(
    (sessionId: string) => {
      if (panelStore) {
        panelStore.setActiveSessionId(sessionId);
      } else {
        writeStoredActiveSessionId(sessionId);
      }
    },
    [panelStore],
  );

  /** Forgets the session; with `matchId`, only when it is that one. */
  const clearActiveSessionId = useCallback(
    (matchId?: string) => {
      if (panelStore) {
        panelStore.clearActiveSessionId(matchId);
      } else if (
        matchId === undefined ||
        readStoredActiveSessionId() === matchId
      ) {
        writeStoredActiveSessionId(undefined);
      }
    },
    [panelStore],
  );

  return { getActiveSessionId, setActiveSessionId, clearActiveSessionId };
}
