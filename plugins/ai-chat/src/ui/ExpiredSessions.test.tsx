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

import { StrictMode } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ApiRef } from '@backstage/core-plugin-api';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import {
  aiChatToolResultsApiRef,
  type AiChatToolResultProps,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import type { ChatExpiredSession } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { aiChatApiRef } from '../api';
import { createAiChatToolResultsApi } from '../application/toolResultsApi';
import { call, items, mockApi, run, session } from '../testData';
import { t } from '../__testUtils__/translation';
import { ChatPageContent } from './ChatPage';

function Where() {
  const location = useLocation();
  return <div data-testid="where">{location.pathname}</div>;
}

function renderPage(
  api: ReturnType<typeof mockApi>,
  entry = '/ai-chat',
  more: [ApiRef<any>, unknown][] = [],
) {
  return renderInTestApp(
    <TestApiProvider apis={[[aiChatApiRef, api], ...more] as never}>
      <Routes>
        <Route
          path="/ai-chat/*"
          element={
            <>
              <ChatPageContent />
              <Where />
            </>
          }
        />
      </Routes>
    </TestApiProvider>,
    { routeEntries: [entry] },
  );
}

const where = () => screen.getByTestId('where').textContent;

const summary = {
  id: 's-old',
  agentId: 'default',
  title: 'Old deploy notes',
  createdAt: '2025-01-01T10:00:00.000Z',
  updatedAt: '2025-01-02T10:00:00.000Z',
  expiredAt: '2025-04-03T10:00:00.000Z',
};

const expired: ChatExpiredSession = {
  session: {
    ...session,
    id: 's-old',
    title: 'Old deploy notes',
    updatedAt: summary.updatedAt,
  },
  expiredAt: summary.expiredAt,
  runs: [
    {
      ...run('completed'),
      sessionId: 's-old',
      usage: { steps: 1, toolCalls: 0, elapsedSeconds: 3 },
    },
  ],
  items: items(
    {
      kind: 'user_message',
      text: 'How did the deploy go?',
      attachments: [
        { id: 'a-1', mediaType: 'image/png', name: 'graph.png', size: 3 },
      ],
    },
    { kind: 'agent_message', text: 'It went well.' },
  ),
  queue: [],
};

const withExpired = (overrides = {}) =>
  mockApi({
    listExpiredSessions: jest
      .fn()
      .mockResolvedValue({ enabled: true, items: [summary] }),
    getExpiredSession: jest.fn().mockResolvedValue(expired),
    ...overrides,
  });

describe('expired sessions on the chat page (SE-07)', () => {
  it('has no tabs when the backend keeps no expired sessions', async () => {
    const api = mockApi();
    await renderPage(api);
    expect(
      await screen.findByRole('searchbox', { name: 'Search conversations' }),
    ).toBeInTheDocument();
    expect(api.listExpiredSessions).toHaveBeenCalled();
    expect(screen.queryByRole('tab', { name: 'Expired' })).toBeNull();
  });

  it('lists the expired sessions in their own tab and opens one read-only', async () => {
    const api = withExpired();
    await renderPage(api);

    await userEvent.click(await screen.findByRole('tab', { name: 'Expired' }));
    expect(screen.getByRole('tab', { name: 'Expired' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.queryByRole('searchbox')).toBeNull();
    const list = screen.getByRole('list', { name: 'Expired conversations' });
    await userEvent.click(within(list).getByText('Old deploy notes'));

    expect(where()).toBe('/ai-chat/expired/s-old');
    expect(api.getExpiredSession).toHaveBeenCalledWith('s-old');
    expect(await screen.findByText('It went well.')).toBeInTheDocument();
    expect(screen.getByText('How did the deploy go?')).toBeInTheDocument();
    expect(
      screen.getByRole('status', { name: 'Expired conversation' }),
    ).toHaveTextContent(/Expired conversation \(removed .+\) — read-only/);
    // Read-only: no box, no share, no toolsets.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
    // The bytes of the image are not kept.
    expect(
      await screen.findByText(/graph\.png\. The image no longer exists\./),
    ).toBeInTheDocument();
    expect(api.readAttachment).not.toHaveBeenCalled();
    expect(api.getSession).not.toHaveBeenCalled();
    expect(api.listSessionTools).not.toHaveBeenCalled();
  });

  it('tells the result components of an expired session that the screen is read-only', async () => {
    const received: AiChatToolResultProps[] = [];
    function Result(props: AiChatToolResultProps) {
      received.push(props);
      return <p>Result shown</p>;
    }
    const api = withExpired({
      getExpiredSession: jest.fn().mockResolvedValue({
        ...expired,
        items: items(
          { kind: 'user_message', text: 'restart payments' },
          call('c1'),
          {
            kind: 'tool_result',
            callId: 'c1',
            status: 'ok',
            output: { status: 'restarting' },
          },
        ),
      }),
    });
    await renderPage(api, '/ai-chat/expired/s-old', [
      [
        aiChatToolResultsApiRef,
        createAiChatToolResultsApi([
          { actionId: 'dev-actions:restart-service', component: Result },
        ]),
      ],
    ]);

    expect(await screen.findByText('Result shown')).toBeInTheDocument();
    expect(received.length).toBeGreaterThan(0);
    expect(received.every(props => props.readOnly === true)).toBe(true);
  });

  it('opens the tab of the expired session that the URL names', async () => {
    const api = withExpired();
    await renderPage(api, '/ai-chat/expired/s-old');
    expect(await screen.findByText('It went well.')).toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: 'Expired' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(api.getSession).not.toHaveBeenCalled();
  });

  it('copies the expired session into a new session and opens it', async () => {
    const forked = { ...session, id: 's-copy', title: 'Old deploy notes' };
    const api = withExpired({
      forkExpiredSession: jest.fn().mockResolvedValue(forked),
    });
    await renderPage(api, '/ai-chat/expired/s-old');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Copy to my sessions' }),
    );
    expect(api.forkExpiredSession).toHaveBeenCalledWith('s-old');
    expect(where()).toBe('/ai-chat/s-copy');
    expect(api.getSession).toHaveBeenCalledWith('s-copy');
    expect(
      await screen.findByRole('tab', { name: 'Conversations' }),
    ).toHaveAttribute('aria-selected', 'true');
  });

  it('says why an expired session could not be opened or copied', async () => {
    const api = withExpired({
      forkExpiredSession: jest.fn().mockRejectedValue(new Error('no room')),
    });
    await renderPage(api, '/ai-chat/expired/s-old');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Copy to my sessions' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('no room');
    expect(where()).toBe('/ai-chat/expired/s-old');
  });

  it('says so when there is no expired session', async () => {
    const api = withExpired({
      listExpiredSessions: jest
        .fn()
        .mockResolvedValue({ enabled: true, items: [] }),
    });
    await renderPage(api);
    await userEvent.click(await screen.findByRole('tab', { name: 'Expired' }));
    expect(
      screen.getByText(t('conversationList.expiredEmpty')),
    ).toBeInTheDocument();
    // Opening the tab reads the list again.
    expect(api.listExpiredSessions).toHaveBeenCalledTimes(2);
  });

  it('reads the expired sessions page by page: Load more adds the next page, and the button goes with the last one (6-01)', async () => {
    const second = { ...summary, id: 's-older', title: 'Older notes' };
    // The list is read again when its tab opens: a read without a cursor is
    // always the first page.
    const listExpiredSessions = jest.fn(async (options?: { cursor?: string }) =>
      options?.cursor
        ? { enabled: true, items: [second] }
        : { enabled: true, items: [summary], nextCursor: 'c1' },
    );
    const api = withExpired({ listExpiredSessions });
    await renderPage(api);
    await userEvent.click(await screen.findByRole('tab', { name: 'Expired' }));
    expect(await screen.findByText('Old deploy notes')).toBeInTheDocument();
    expect(listExpiredSessions).toHaveBeenLastCalledWith();

    expect(
      screen
        .getByRole('button', { name: 'Load more' })
        .closest('.chat-sidebar-body'),
    ).not.toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('Older notes')).toBeInTheDocument();
    expect(screen.getByText('Old deploy notes')).toBeInTheDocument();
    expect(listExpiredSessions).toHaveBeenLastCalledWith({ cursor: 'c1' });
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('shows no Load more on the last page', async () => {
    const api = withExpired();
    await renderPage(api);
    await userEvent.click(await screen.findByRole('tab', { name: 'Expired' }));
    expect(await screen.findByText('Old deploy notes')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('loads expired sessions under React StrictMode remounting', async () => {
    const api = withExpired();
    await renderInTestApp(
      <StrictMode>
        <TestApiProvider apis={[[aiChatApiRef, api]] as never}>
          <Routes>
            <Route path="/ai-chat/*" element={<ChatPageContent />} />
          </Routes>
        </TestApiProvider>
      </StrictMode>,
      { routeEntries: ['/ai-chat'] },
    );
    await userEvent.click(await screen.findByRole('tab', { name: 'Expired' }));
    expect(await screen.findByText('Old deploy notes')).toBeInTheDocument();
  });
});
