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

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { detail, items, mockApi, session, user } from '../testData';
import { ACTIVE_SESSION_STORAGE_KEY } from '../application/panelStore';
import { renderPage, where, waitingDetail } from './__testUtils__/chatPage';

beforeEach(() => {
  window.sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
});

describe('quickPrompts on the empty chat page', () => {
  it('auto-resumes the last active session on /ai-chat and clears it on New chat', async () => {
    window.sessionStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, 's-1');
    const api = mockApi({
      listSessions: jest
        .fn()
        .mockResolvedValue([{ ...session, id: 's-1', title: 'Earlier chat' }]),
      getSession: jest.fn().mockResolvedValue(waitingDetail),
    });

    await renderPage(api, '/ai-chat');

    await waitFor(() => expect(where()).toBe('/ai-chat/s-1'));
    expect(await screen.findByText('I will restart it.')).toBeInTheDocument();

    // Clicking New chat clears the stored active session and stays on /ai-chat.
    await userEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(where()).toBe('/ai-chat');
    expect(
      window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY),
    ).toBeNull();
    expect(screen.getByLabelText('Message')).toBeInTheDocument();
  });

  it('does not auto-resume when /ai-chat carries an entityRef query parameter', async () => {
    window.sessionStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, 's-1');
    const api = mockApi();

    await renderPage(api, '/ai-chat?entityRef=component:default/payments');

    expect(where()).toBe('/ai-chat?entityRef=component:default/payments');
    expect(screen.getByLabelText('Message')).toBeInTheDocument();
    expect(api.getSession).not.toHaveBeenCalled();
  });

  it('falls back cleanly to /ai-chat and clears activeSessionId when auto-resume hits 404', async () => {
    window.sessionStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, 's-gone');
    const api = mockApi({
      getSession: jest.fn().mockRejectedValue(new Error('404 Not Found')),
    });

    await renderPage(api, '/ai-chat');

    await waitFor(() =>
      expect(
        window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY),
      ).toBeNull(),
    );
    await waitFor(() => expect(where()).toBe('/ai-chat'));
    expect(screen.getByLabelText('Message')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not overwrite activeSessionId when viewing a read-only shared session or an expired session', async () => {
    window.sessionStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, 's-mine');
    const api = mockApi({
      getSession: jest.fn().mockResolvedValue(
        detail({
          session: { ...session, id: 's-shared', title: 'Shared chat' },
          shared: {
            mode: 'snapshot',
            snapshotAt: '2026-01-01T00:00:00.000Z',
          },
          items: items(user('Shared hello')),
        }),
      ),
      getExpiredSession: jest.fn().mockResolvedValue({
        id: 'exp-1',
        title: 'Expired chat',
        createdAt: '2026-01-01T00:00:00.000Z',
        expiredAt: '2026-02-01T00:00:00.000Z',
        items: [],
        runs: [],
      }),
    });

    const first = await renderPage(api, '/ai-chat/s-shared');
    expect(await screen.findByText('Shared hello')).toBeInTheDocument();
    expect(window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY)).toBe(
      's-mine',
    );
    first.unmount();

    await renderPage(api, '/ai-chat/expired/exp-1');
    expect(
      await screen.findByRole('status', { name: 'Expired conversation' }),
    ).toBeInTheDocument();
    expect(window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY)).toBe(
      's-mine',
    );
  });

  it('clears activeSessionId when the active session is archived or deleted', async () => {
    const api = mockApi({
      listSessions: jest
        .fn()
        .mockResolvedValue([{ ...session, id: 's-1', title: 'Active chat' }]),
      getSession: jest.fn().mockResolvedValue(
        detail({
          session: { ...session, id: 's-1', title: 'Active chat' },
          items: items(user('Hello')),
        }),
      ),
      updateSession: jest
        .fn()
        .mockResolvedValue({ ...session, id: 's-1', archivedAt: '2026-01-01' }),
    });

    await renderPage(api, '/ai-chat/s-1');
    expect(await screen.findByText('Hello')).toBeInTheDocument();
    expect(window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY)).toBe(
      's-1',
    );

    const nav = screen.getByRole('navigation', { name: 'Conversations' });
    await userEvent.click(
      await within(nav).findByRole('button', {
        name: 'Archive conversation Active chat',
      }),
    );
    await waitFor(() =>
      expect(
        window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY),
      ).toBeNull(),
    );
  });
});
