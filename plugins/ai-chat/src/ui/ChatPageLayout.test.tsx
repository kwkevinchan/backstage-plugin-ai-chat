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

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, session } from '../testData';
import { ACTIVE_SESSION_STORAGE_KEY } from '../application/panelStore';
import {
  CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY,
  CHAT_SIDEBAR_NARROW_MEDIA_QUERY,
} from '../application/useChatSidebarCollapsed';
import { renderPage, where, waitingDetail } from './__testUtils__/chatPage';

beforeEach(() => {
  window.sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
});

describe('quickPrompts on the empty chat page', () => {
  it('collapses and expands the conversations sidebar, persists preference, and keeps quick New chat', async () => {
    window.localStorage.removeItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY);
    const api = mockApi({
      listSessions: jest
        .fn()
        .mockResolvedValue([{ ...session, id: 's-1', title: 'Earlier chat' }]),
      getSession: jest.fn().mockResolvedValue(waitingDetail),
    });

    const first = await renderPage(api, '/ai-chat/s-1');
    expect(await screen.findByText('I will restart it.')).toBeInTheDocument();
    expect(
      screen.getByRole('navigation', { name: 'Conversations' }),
    ).toBeInTheDocument();

    const collapseBtn = screen.getByRole('button', {
      name: 'Collapse conversations sidebar',
    });
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(collapseBtn);

    expect(
      screen.queryByRole('navigation', { name: 'Conversations' }),
    ).toBeNull();
    expect(
      window.localStorage.getItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY),
    ).toBe('true');

    const expandBtn = screen.getByRole('button', {
      name: 'Expand conversations sidebar',
    });
    expect(expandBtn).toHaveAttribute('aria-expanded', 'false');

    // Quick New chat works while collapsed and maintains collapsed state.
    await userEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(where()).toBe('/ai-chat');
    expect(
      screen.queryByRole('navigation', { name: 'Conversations' }),
    ).toBeNull();

    first.unmount();

    // Reloading restores collapsed state from localStorage.
    await renderPage(api, '/ai-chat/s-1');
    expect(await screen.findByText('I will restart it.')).toBeInTheDocument();
    expect(
      screen.queryByRole('navigation', { name: 'Conversations' }),
    ).toBeNull();

    await userEvent.click(
      screen.getByRole('button', { name: 'Expand conversations sidebar' }),
    );
    expect(
      screen.getByRole('navigation', { name: 'Conversations' }),
    ).toBeInTheDocument();
    expect(
      window.localStorage.getItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY),
    ).toBe('false');
    window.localStorage.removeItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY);
  });

  it('defaults collapsed on narrow screens and closes overlay drawer on Esc, backdrop click, and conversation selection', async () => {
    window.localStorage.setItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY, 'false');
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = jest.fn(
      (query: string) =>
        ({
          matches: query === CHAT_SIDEBAR_NARROW_MEDIA_QUERY,
          media: query,
          onchange: null,
          addEventListener: jest.fn(),
          removeEventListener: jest.fn(),
          addListener: jest.fn(),
          removeListener: jest.fn(),
          dispatchEvent: jest.fn(),
        } as unknown as MediaQueryList),
    );

    try {
      const api = mockApi({
        listSessions: jest
          .fn()
          .mockResolvedValue([
            { ...session, id: 's-1', title: 'Earlier chat' },
          ]),
        getSession: jest.fn().mockResolvedValue(waitingDetail),
        listExpiredSessions: jest.fn().mockResolvedValue({
          enabled: true,
          items: [
            {
              id: 'exp-1',
              title: 'Old expired chat',
              createdAt: '2026-01-01T00:00:00.000Z',
              expiredAt: '2026-02-01T00:00:00.000Z',
            },
          ],
          hasMore: false,
        }),
        getExpiredSession: jest.fn().mockResolvedValue({
          id: 'exp-1',
          title: 'Old expired chat',
          createdAt: '2026-01-01T00:00:00.000Z',
          expiredAt: '2026-02-01T00:00:00.000Z',
          items: [],
          runs: [],
        }),
      });

      await renderPage(api, '/ai-chat');

      // Defaults collapsed on narrow screen without overwriting localStorage.
      expect(
        screen.queryByRole('dialog', { name: 'Conversations' }),
      ).toBeNull();
      expect(
        window.localStorage.getItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY),
      ).toBe('false');

      // Open drawer, close with Escape.
      await userEvent.click(
        screen.getByRole('button', { name: 'Expand conversations sidebar' }),
      );
      expect(
        screen.getByRole('dialog', { name: 'Conversations' }),
      ).toBeInTheDocument();
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(
        screen.queryByRole('dialog', { name: 'Conversations' }),
      ).toBeNull();

      // Open drawer, close by clicking backdrop.
      await userEvent.click(
        screen.getByRole('button', { name: 'Expand conversations sidebar' }),
      );
      expect(
        screen.getByRole('dialog', { name: 'Conversations' }),
      ).toBeInTheDocument();
      await userEvent.click(screen.getByTestId('chat-sidebar-backdrop'));
      expect(
        screen.queryByRole('dialog', { name: 'Conversations' }),
      ).toBeNull();

      // Open drawer, select a normal conversation -> auto-closes.
      await userEvent.click(
        screen.getByRole('button', { name: 'Expand conversations sidebar' }),
      );
      const drawer = screen.getByRole('dialog', { name: 'Conversations' });
      await userEvent.click(await within(drawer).findByText('Earlier chat'));
      expect(
        screen.queryByRole('dialog', { name: 'Conversations' }),
      ).toBeNull();
      expect(where()).toBe('/ai-chat/s-1');

      // Open drawer, select an expired conversation -> auto-closes.
      await userEvent.click(
        screen.getByRole('button', { name: 'Expand conversations sidebar' }),
      );
      const drawer2 = screen.getByRole('dialog', { name: 'Conversations' });
      await userEvent.click(
        within(drawer2).getByRole('tab', { name: 'Expired' }),
      );
      await userEvent.click(
        await within(drawer2).findByText('Old expired chat'),
      );
      expect(
        screen.queryByRole('dialog', { name: 'Conversations' }),
      ).toBeNull();
      expect(where()).toBe('/ai-chat/expired/exp-1');

      // Open drawer, click New chat -> auto-closes.
      await userEvent.click(
        screen.getByRole('button', { name: 'Expand conversations sidebar' }),
      );
      const drawer3 = screen.getByRole('dialog', { name: 'Conversations' });
      await userEvent.click(
        within(drawer3).getByRole('button', { name: 'New chat' }),
      );
      expect(
        screen.queryByRole('dialog', { name: 'Conversations' }),
      ).toBeNull();
      expect(where()).toBe('/ai-chat');
    } finally {
      window.matchMedia = originalMatchMedia;
      window.localStorage.removeItem(CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY);
    }
  });

  it('toggles fullscreen mode with button and Escape, locks body scroll, and restores on unmount', async () => {
    const api = mockApi();
    const rendered = await renderPage(api, '/ai-chat');

    const enterBtn = await screen.findByRole('button', {
      name: 'Enter fullscreen',
    });
    expect(enterBtn).toHaveAttribute('aria-pressed', 'false');
    const layout = enterBtn.closest('[class*="chat-layout"]') as HTMLElement;
    expect(layout).toBeInTheDocument();
    expect(layout).not.toHaveAttribute('data-fullscreen', 'true');

    // Type a draft message to ensure toggling fullscreen preserves input state.
    const box = screen.getByLabelText('Message');
    await userEvent.type(box, 'Keep this draft');

    // Enter fullscreen via button.
    await userEvent.click(enterBtn);
    const exitBtn = screen.getByRole('button', { name: 'Exit fullscreen' });
    expect(exitBtn).toHaveAttribute('aria-pressed', 'true');
    expect(layout).toHaveAttribute('data-fullscreen', 'true');
    expect(layout.className).toContain('chat-layout-fullscreen');
    expect(document.body.style.overflow).toBe('hidden');
    expect(screen.getByLabelText('Message')).toHaveValue('Keep this draft');

    // Exit fullscreen via Escape when no overlay is open.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(
      screen.getByRole('button', { name: 'Enter fullscreen' }),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(layout).not.toHaveAttribute('data-fullscreen', 'true');
    expect(document.body.style.overflow).toBe('');

    // Enter again and exit via button click.
    await userEvent.click(
      screen.getByRole('button', { name: 'Enter fullscreen' }),
    );
    expect(layout).toHaveAttribute('data-fullscreen', 'true');
    await userEvent.click(
      screen.getByRole('button', { name: 'Exit fullscreen' }),
    );
    expect(layout).not.toHaveAttribute('data-fullscreen', 'true');

    // Re-enter and unmount: body overflow must be restored cleanly.
    await userEvent.click(
      screen.getByRole('button', { name: 'Enter fullscreen' }),
    );
    expect(document.body.style.overflow).toBe('hidden');
    rendered.unmount();
    expect(document.body.style.overflow).toBe('');
  });

  it('closes MemoriesDialog on Escape without exiting fullscreen until a second Escape', async () => {
    const api = mockApi({
      listMemories: jest.fn().mockResolvedValue([
        {
          id: 'm1',
          content: 'Prefer concise diffs',
          source: 'stated',
          kind: 'long_term',
          createdAt: '2026-12-01T00:00:00.000Z',
          lastUsedAt: '2026-12-02T00:00:00.000Z',
          useCount: 1,
        },
      ]),
    });

    await renderPage(api, '/ai-chat');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Enter fullscreen' }),
    );
    const exitBtn = screen.getByRole('button', { name: 'Exit fullscreen' });
    const layout = exitBtn.closest('[class*="chat-layout"]') as HTMLElement;
    expect(layout).toHaveAttribute('data-fullscreen', 'true');

    await userEvent.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    expect(
      await screen.findByRole('dialog', { name: /Personal memories/i }),
    ).toBeInTheDocument();

    // First Escape closes MemoriesDialog only; fullscreen remains active.
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: /Personal memories/i }),
      ).not.toBeInTheDocument(),
    );
    expect(layout).toHaveAttribute('data-fullscreen', 'true');
    expect(
      screen.getByRole('button', { name: 'Exit fullscreen' }),
    ).toHaveAttribute('aria-pressed', 'true');

    // Second Escape exits fullscreen.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(layout).not.toHaveAttribute('data-fullscreen', 'true');
    expect(
      screen.getByRole('button', { name: 'Enter fullscreen' }),
    ).toHaveAttribute('aria-pressed', 'false');
  });

  it('closes the narrow sidebar drawer on Escape without exiting fullscreen until a second Escape', async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: query === CHAT_SIDEBAR_NARROW_MEDIA_QUERY,
      media: query,
      onchange: null,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));
    try {
      const api = mockApi();
      await renderPage(api, '/ai-chat');

      await userEvent.click(
        await screen.findByRole('button', { name: 'Enter fullscreen' }),
      );
      const layout = screen
        .getByRole('button', { name: 'Exit fullscreen' })
        .closest('[class*="chat-layout"]') as HTMLElement;
      expect(layout).toHaveAttribute('data-fullscreen', 'true');

      await userEvent.click(
        screen.getByRole('button', { name: 'Expand conversations sidebar' }),
      );
      expect(
        screen.getByRole('dialog', { name: 'Conversations' }),
      ).toBeInTheDocument();

      // First Escape closes the sidebar drawer only; fullscreen stays on.
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(
        screen.queryByRole('dialog', { name: 'Conversations' }),
      ).toBeNull();
      expect(layout).toHaveAttribute('data-fullscreen', 'true');

      // Second Escape exits fullscreen.
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(layout).not.toHaveAttribute('data-fullscreen', 'true');
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});
