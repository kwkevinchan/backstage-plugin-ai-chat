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

import { createRef } from 'react';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { screen } from '@testing-library/react';
import { aiChatApiRef } from '../api';
import {
  ACTIVE_SESSION_STORAGE_KEY,
  createAiChatPanelStore,
  getAiChatPanelStore,
} from '../application/panelStore';
import { answer, detail, items, mockApi, user } from '../testData';
import { PanelConversation } from './PanelConversation';

async function renderConversation(
  api: ReturnType<typeof mockApi>,
  sessionId?: string,
) {
  const panelApi = createAiChatPanelStore();
  const store = getAiChatPanelStore(panelApi);
  if (sessionId) store.selectSession(sessionId);
  await renderInTestApp(
    <TestApiProvider apis={[[aiChatApiRef, api]] as never}>
      <PanelConversation
        panelApi={panelApi}
        store={store}
        state={store.getSnapshot()}
        chatRootPath="/ai-chat"
        asideRef={createRef<HTMLElement>()}
        pinned={false}
        onTogglePinned={() => {}}
        onStartingChange={() => {}}
        onActivityChange={() => {}}
      />
    </TestApiProvider>,
    { routeEntries: ['/catalog?mcpAuthError=access_denied'] },
  );
}

beforeEach(() => {
  window.sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
});

describe('PanelConversation', () => {
  it('shows the MCP sign-in error on an empty draft', async () => {
    await renderConversation(mockApi());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'MCP authorization was denied',
    );
  });

  it('shows the MCP sign-in error on an existing conversation', async () => {
    const api = mockApi();
    api.getSession.mockResolvedValue(
      detail({ items: items(user('earlier question'), answer('done', 1)) }),
    );
    await renderConversation(api, 's-1');

    expect(await screen.findByText('earlier question')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'MCP authorization was denied',
    );
  });
});
