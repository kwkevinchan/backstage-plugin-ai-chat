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
import { renderPage, where } from './__testUtils__/chatPage';

beforeEach(() => {
  window.sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
});

describe('session list controls and live status', () => {
  it('searches sessions with debounced query and clears back to the full list', async () => {
    const api = mockApi({
      listSessions: jest
        .fn()
        .mockResolvedValueOnce([
          { ...session, id: 's-1', title: 'Alpha chat' },
          { ...session, id: 's-2', title: 'Beta chat' },
        ])
        .mockResolvedValueOnce([{ ...session, id: 's-2', title: 'Beta chat' }])
        .mockResolvedValueOnce([
          { ...session, id: 's-1', title: 'Alpha chat' },
          { ...session, id: 's-2', title: 'Beta chat' },
        ]),
    });
    await renderPage(api);
    expect(await screen.findByText('Alpha chat')).toBeInTheDocument();

    const searchBox = screen.getByRole('searchbox', {
      name: 'Search conversations',
    });
    await userEvent.type(searchBox, 'Beta');
    await waitFor(() =>
      expect(api.listSessions).toHaveBeenCalledWith({ query: 'Beta' }),
    );
    expect(await screen.findByText('Beta chat')).toBeInTheDocument();
    expect(screen.queryByText('Alpha chat')).toBeNull();

    await userEvent.clear(searchBox);
    await waitFor(() => expect(api.listSessions).toHaveBeenLastCalledWith({}));
    expect(await screen.findByText('Alpha chat')).toBeInTheDocument();
  });

  it('pins and unpins a session and rolls back on failure', async () => {
    let pinned = false;
    const api = mockApi({
      listSessions: jest.fn(async () => [
        { ...session, id: 's-1', title: 'Deploy', pinned },
      ]),
      updateSession: jest
        .fn()
        .mockImplementationOnce(async () => {
          pinned = true;
          return { ...session, id: 's-1', title: 'Deploy', pinned: true };
        })
        .mockRejectedValueOnce(new Error('Pin failed')),
    });
    await renderPage(api);

    const pinButton = await screen.findByRole('button', {
      name: 'Pin conversation Deploy',
    });
    await userEvent.click(pinButton);

    await waitFor(() =>
      expect(api.updateSession).toHaveBeenCalledWith('s-1', { pinned: true }),
    );

    const unpinButton = await screen.findByRole('button', {
      name: 'Unpin conversation Deploy',
    });
    await userEvent.click(unpinButton);

    expect(await screen.findByRole('alert')).toHaveTextContent('Pin failed');
    // Optimistic unpin rolled back to pinned state.
    expect(
      await screen.findByRole('button', {
        name: 'Unpin conversation Deploy',
      }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('renames inline: empty initial value for untitled, blocks blank submit, and rolls back on error', async () => {
    const api = mockApi({
      listSessions: jest.fn().mockResolvedValue([
        {
          ...session,
          id: 's-1',
          title: undefined,
          activity: 'running' as const,
        },
        { ...session, id: 's-2', title: 'Old title' },
      ]),
      updateSession: jest
        .fn()
        .mockRejectedValueOnce(new Error('Rename failed'))
        .mockResolvedValueOnce({ ...session, id: 's-2', title: 'Saved title' }),
    });
    await renderPage(api);

    // Untitled conversation starts with an empty input, not "New conversation".
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Rename conversation New conversation',
      }),
    );
    const untitledInput = screen.getByRole('textbox', {
      name: 'Conversation title',
    });
    expect(untitledInput).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Save title' })).toBeDisabled();
    await userEvent.type(untitledInput, '   {Enter}');
    expect(api.updateSession).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Cancel rename' }),
    );

    // Titled conversation starts with its actual title and rolls back when API rejects.
    await userEvent.click(
      screen.getByRole('button', { name: 'Rename conversation Old title' }),
    );
    const titledInput = screen.getByRole('textbox', {
      name: 'Conversation title',
    });
    expect(titledInput).toHaveValue('Old title');
    await userEvent.clear(titledInput);
    await userEvent.type(titledInput, 'Broken title{Enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent('Rename failed');
    expect(await screen.findByText('Old title')).toBeInTheDocument();

    // Succeeding on the next rename clears the previous error and saves.
    await userEvent.click(
      screen.getByRole('button', { name: 'Rename conversation Old title' }),
    );
    const retryInput = screen.getByRole('textbox', {
      name: 'Conversation title',
    });
    await userEvent.clear(retryInput);
    await userEvent.type(retryInput, 'Saved title{Enter}');
    await waitFor(() =>
      expect(api.updateSession).toHaveBeenLastCalledWith('s-2', {
        title: 'Saved title',
      }),
    );
    expect(await screen.findByText('Saved title')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the URL when archiving the open conversation, shows archived, opens without unarchiving, and unarchives', async () => {
    let archivedAt: string | undefined;
    const api = mockApi({
      listSessions: jest.fn(async opts => {
        if (archivedAt && !opts?.includeArchived) return [];
        return [{ ...session, id: 's-1', title: 'Current chat', archivedAt }];
      }),
      getSession: jest.fn().mockResolvedValue(detail()),
      updateSession: jest.fn(async (_id, patch) => {
        archivedAt = patch.archived ? '2026-11-26T00:00:00.000Z' : undefined;
        return { ...session, id: 's-1', title: 'Current chat', archivedAt };
      }),
    });
    await renderPage(api, '/ai-chat/s-1');
    expect(await screen.findByText('Current chat')).toBeInTheDocument();

    // Archiving the currently open conversation stays on /ai-chat/s-1.
    await userEvent.click(
      screen.getByRole('button', { name: 'Archive conversation Current chat' }),
    );
    await waitFor(() =>
      expect(api.updateSession).toHaveBeenCalledWith('s-1', { archived: true }),
    );
    expect(where()).toBe('/ai-chat/s-1');

    // Toggle "Show archived" to see archived sessions.
    await userEvent.click(screen.getByLabelText('Show archived'));
    await waitFor(() =>
      expect(api.listSessions).toHaveBeenCalledWith({ includeArchived: true }),
    );
    expect(await screen.findByText('Archived')).toBeInTheDocument();

    // Clicking an archived item does not auto-unarchive it.
    await userEvent.click(screen.getByText('Current chat'));
    expect(api.updateSession).toHaveBeenCalledTimes(1);

    // Explicit Unarchive restores the conversation.
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Unarchive conversation Current chat',
      }),
    );
    await waitFor(() =>
      expect(api.updateSession).toHaveBeenLastCalledWith('s-1', {
        archived: false,
      }),
    );
  });

  it('rolls back failed delete and clears the error on the next action', async () => {
    const api = mockApi({
      listSessions: jest
        .fn()
        .mockResolvedValue([{ ...session, id: 's-1', title: 'Keep me' }]),
      deleteSession: jest
        .fn()
        .mockRejectedValueOnce(new Error('Delete denied')),
    });
    await renderPage(api);

    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Delete conversation Keep me',
      }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete permanently' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Delete denied');
    expect(await screen.findByText('Keep me')).toBeInTheDocument();

    // Next action clears the previous delete error.
    await userEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('syncs the active conversation across row clicks and browser back', async () => {
    const api = mockApi({
      listSessions: jest.fn().mockResolvedValue([
        { ...session, id: 's-1', title: 'First chat' },
        { ...session, id: 's-2', title: 'Second chat' },
      ]),
      getSession: jest.fn(async id =>
        detail({
          session: {
            ...session,
            id,
            title: id === 's-1' ? 'First chat' : 'Second chat',
          },
          items: items(user(`Message in ${id}`)),
        }),
      ),
    });
    await renderPage(api);

    await userEvent.click(await screen.findByText('First chat'));
    expect(where()).toBe('/ai-chat/s-1');
    expect(await screen.findByText('Message in s-1')).toBeInTheDocument();

    await userEvent.click(screen.getByText('Second chat'));
    expect(where()).toBe('/ai-chat/s-2');
    expect(await screen.findByText('Message in s-2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Second chat' })).toHaveAttribute(
      'aria-current',
      'true',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Browser back' }));
    await waitFor(() => expect(where()).toBe('/ai-chat/s-1'));
    expect(await screen.findByText('Message in s-1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'First chat' })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('does not auto-unarchive when opening an archived conversation directly by URL or navigating back to it', async () => {
    const archivedSession = {
      ...session,
      id: 's-arch',
      title: 'Archived chat',
      archivedAt: '2026-11-26T00:00:00.000Z',
    };
    const regularSession = {
      ...session,
      id: 's-reg',
      title: 'Regular chat',
    };
    const api = mockApi({
      listSessions: jest.fn(async opts =>
        opts?.includeArchived
          ? [regularSession, archivedSession]
          : [regularSession],
      ),
      getSession: jest.fn(async id =>
        detail({
          session: id === 's-arch' ? archivedSession : regularSession,
          items: items(user(`Message in ${id}`)),
        }),
      ),
    });

    // 1. Direct URL open of an archived conversation must NOT PATCH archived: false.
    await renderPage(api, '/ai-chat/s-arch');
    expect(await screen.findByText('Message in s-arch')).toBeInTheDocument();
    expect(where()).toBe('/ai-chat/s-arch');
    expect(api.updateSession).not.toHaveBeenCalled();

    // 2. Navigate to another conversation, then go back to the archived one: still no unarchive.
    await userEvent.click(await screen.findByText('Regular chat'));
    await waitFor(() => expect(where()).toBe('/ai-chat/s-reg'));
    expect(await screen.findByText('Message in s-reg')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Browser back' }));
    await waitFor(() => expect(where()).toBe('/ai-chat/s-arch'));
    expect(await screen.findByText('Message in s-arch')).toBeInTheDocument();
    expect(api.updateSession).not.toHaveBeenCalled();
  });

  it('navigates back to /ai-chat when deleting s-2 after archiving/unarchiving/re-archiving s-1', async () => {
    const state = new Map<
      string,
      { id: string; title: string; archivedAt?: string }
    >([
      ['s-1', { id: 's-1', title: 'First chat' }],
      ['s-2', { id: 's-2', title: 'Second chat' }],
    ]);
    const api = mockApi({
      listSessions: jest.fn(async opts =>
        [...state.values()]
          .filter(s => opts?.includeArchived || !s.archivedAt)
          .map(s => ({ ...session, ...s })),
      ),
      getSession: jest.fn(async id => {
        const found = state.get(id);
        return detail({
          session: {
            ...session,
            id,
            title: found?.title,
            archivedAt: found?.archivedAt,
          },
        });
      }),
      updateSession: jest.fn(async (id, patch) => {
        const cur = state.get(id)!;
        const next = {
          ...cur,
          archivedAt: patch.archived ? '2026-11-26T00:00:00.000Z' : undefined,
        };
        state.set(id, next);
        return { ...session, ...next };
      }),
      deleteSession: jest.fn(async id => {
        state.delete(id);
      }),
    });

    await renderPage(api, '/ai-chat/s-1');
    expect(await screen.findByText('First chat')).toBeInTheDocument();

    // Archive s-1 -> stays on /ai-chat/s-1.
    await userEvent.click(
      screen.getByRole('button', { name: 'Archive conversation First chat' }),
    );
    await waitFor(() =>
      expect(api.updateSession).toHaveBeenCalledWith('s-1', { archived: true }),
    );
    expect(where()).toBe('/ai-chat/s-1');

    // Show archived -> unarchive s-1 -> archive s-1 again.
    await userEvent.click(screen.getByLabelText('Show archived'));
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Unarchive conversation First chat',
      }),
    );
    await waitFor(() =>
      expect(api.updateSession).toHaveBeenLastCalledWith('s-1', {
        archived: false,
      }),
    );
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Archive conversation First chat',
      }),
    );
    await waitFor(() =>
      expect(api.updateSession).toHaveBeenLastCalledWith('s-1', {
        archived: true,
      }),
    );

    // Switch to s-2, then delete s-2: URL must return to /ai-chat (no stale archive flag).
    await userEvent.click(screen.getByText('Second chat'));
    await waitFor(() => expect(where()).toBe('/ai-chat/s-2'));
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete conversation Second chat' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete permanently' }),
    );
    await waitFor(() => expect(api.deleteSession).toHaveBeenCalledWith('s-2'));
    await waitFor(() => expect(where()).toBe('/ai-chat'));
  });

  it('navigates back to /ai-chat when deleting the open conversation after archiving it', async () => {
    let archived = false;
    const api = mockApi({
      listSessions: jest.fn(async opts =>
        !archived || opts?.includeArchived
          ? [
              {
                ...session,
                id: 's-1',
                title: 'Archive then delete',
                ...(archived && { archivedAt: '2026-11-26T00:00:00.000Z' }),
              },
            ]
          : [],
      ),
      getSession: jest.fn(async () =>
        detail({
          session: {
            ...session,
            id: 's-1',
            title: 'Archive then delete',
            ...(archived && { archivedAt: '2026-11-26T00:00:00.000Z' }),
          },
        }),
      ),
      updateSession: jest.fn(async (_id, patch) => {
        archived = Boolean(patch.archived);
        return {
          ...session,
          id: 's-1',
          title: 'Archive then delete',
          ...(archived && { archivedAt: '2026-11-26T00:00:00.000Z' }),
        };
      }),
      deleteSession: jest.fn(async () => {}),
    });

    await renderPage(api, '/ai-chat/s-1');
    expect(await screen.findByText('Archive then delete')).toBeInTheDocument();

    // Archive open session -> stays on /ai-chat/s-1.
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Archive conversation Archive then delete',
      }),
    );
    await waitFor(() =>
      expect(api.updateSession).toHaveBeenCalledWith('s-1', { archived: true }),
    );
    expect(where()).toBe('/ai-chat/s-1');

    // Reveal archived and delete s-1 -> navigates back to /ai-chat.
    await userEvent.click(screen.getByLabelText('Show archived'));
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Delete conversation Archive then delete',
      }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete permanently' }),
    );
    await waitFor(() => expect(api.deleteSession).toHaveBeenCalledWith('s-1'));
    await waitFor(() => expect(where()).toBe('/ai-chat'));
  });

  it('navigates back to /ai-chat when deleting an archived conversation opened directly by URL', async () => {
    const archivedSession = {
      ...session,
      id: 's-arch',
      title: 'Direct archived',
      archivedAt: '2026-11-26T00:00:00.000Z',
    };
    const api = mockApi({
      listSessions: jest.fn(async opts =>
        opts?.includeArchived ? [archivedSession] : [],
      ),
      getSession: jest.fn(async () => detail({ session: archivedSession })),
      deleteSession: jest.fn(async () => {}),
    });

    await renderPage(api, '/ai-chat/s-arch');
    expect(where()).toBe('/ai-chat/s-arch');

    await userEvent.click(screen.getByLabelText('Show archived'));
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Delete conversation Direct archived',
      }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete permanently' }),
    );
    await waitFor(() =>
      expect(api.deleteSession).toHaveBeenCalledWith('s-arch'),
    );
    await waitFor(() => expect(where()).toBe('/ai-chat'));
  });

  it('offers archiving instead of permanent deletion and warns before archiving a waiting-approval session', async () => {
    const waitingSession = {
      ...session,
      id: 's-wait',
      title: 'Pending approval chat',
      activity: 'waiting_approval' as const,
    };
    const api = mockApi({
      listSessions: jest.fn().mockResolvedValue([waitingSession]),
      updateSession: jest.fn().mockResolvedValue({
        ...waitingSession,
        archivedAt: '2026-12-08T00:00:00.000Z',
      }),
    });

    await renderPage(api);
    expect(
      await screen.findByText('Pending approval chat'),
    ).toBeInTheDocument();

    // Archiving a waiting_approval session shows a warning before calling updateSession.
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Archive conversation Pending approval chat',
      }),
    );
    const archiveDialog = screen.getByRole('alertdialog');
    expect(archiveDialog).toHaveTextContent(/cancels the pending approval/i);
    expect(api.updateSession).not.toHaveBeenCalled();

    // Cancelling leaves it untouched.
    await userEvent.click(
      within(archiveDialog).getByRole('button', { name: 'Cancel' }),
    );
    expect(api.updateSession).not.toHaveBeenCalled();

    // Clicking Delete offers "Archive instead".
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Delete conversation Pending approval chat',
      }),
    );
    const deleteDialog = screen.getByRole('alertdialog');
    expect(deleteDialog).toHaveTextContent(/pending approval/i);
    await userEvent.click(
      within(deleteDialog).getByRole('button', { name: 'Archive instead' }),
    );
    await waitFor(() =>
      expect(api.updateSession).toHaveBeenCalledWith('s-wait', {
        archived: true,
      }),
    );
    expect(api.deleteSession).not.toHaveBeenCalled();
  });

  it('does not silently truncate pasted messages over 8000 characters and disables Send with an alert', async () => {
    const api = mockApi();
    await renderPage(api);

    const input = (await screen.findByLabelText(
      'Message',
    )) as HTMLTextAreaElement;
    expect(input).not.toHaveAttribute('maxLength');

    const longText = 'a'.repeat(8050);
    await userEvent.click(input);
    await userEvent.paste(longText);

    expect(input.value).toHaveLength(8050);
    expect(screen.getByRole('alert')).toHaveTextContent(/8,050.*8,000/);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('shows previewTitle for untitled sessions with messages and hides empty draft sessions unless open', async () => {
    const api = mockApi({
      listSessions: jest.fn().mockResolvedValue([
        {
          ...session,
          id: 's-prev',
          title: undefined,
          previewTitle: 'Check why payments failed',
          activity: 'running' as const,
        },
        {
          ...session,
          id: 's-empty',
          title: undefined,
        },
      ]),
    });

    await renderPage(api);

    expect(
      await screen.findByText('Check why payments failed'),
    ).toBeInTheDocument();
    expect(screen.queryByText('New conversation')).not.toBeInTheDocument();

    // Inline rename of an untitled session still starts empty.
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Rename conversation Check why payments failed',
      }),
    );
    expect(screen.getByLabelText('Conversation title')).toHaveValue('');
  });

  describe('the pages of the session list (6-01)', () => {
    const named = (id: string, title: string) => ({ ...session, id, title });

    it('reads the next page with Load more, keeps the first one, and the button goes with the last page', async () => {
      const listSessionPage = jest.fn(async (options?: { cursor?: string }) =>
        options?.cursor
          ? { items: [named('s-2', 'Beta chat')] }
          : { items: [named('s-1', 'Alpha chat')], nextCursor: 'c1' },
      );
      const api = mockApi({ listSessionPage });
      await renderPage(api);
      expect(await screen.findByText('Alpha chat')).toBeInTheDocument();
      expect(listSessionPage).toHaveBeenLastCalledWith({});

      const loadMore = screen.getByRole('button', { name: 'Load more' });
      // It scrolls with the list it extends.
      expect(loadMore.closest('.chat-sidebar-body')).not.toBeNull();
      await userEvent.click(loadMore);

      expect(await screen.findByText('Beta chat')).toBeInTheDocument();
      expect(screen.getByText('Alpha chat')).toBeInTheDocument();
      expect(listSessionPage).toHaveBeenLastCalledWith({ cursor: 'c1' });
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull(),
      );
    });

    it('starts from the first page again when the search changes', async () => {
      const listSessionPage = jest.fn(
        async (options?: { cursor?: string; query?: string }) => {
          if (options?.query === 'Gamma') {
            return { items: [named('s-3', 'Gamma chat')], nextCursor: 'g1' };
          }
          return options?.cursor
            ? { items: [named('s-2', 'Beta chat')] }
            : { items: [named('s-1', 'Alpha chat')], nextCursor: 'c1' };
        },
      );
      const api = mockApi({ listSessionPage });
      await renderPage(api);
      await screen.findByText('Alpha chat');
      await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
      await screen.findByText('Beta chat');

      await userEvent.type(
        screen.getByRole('searchbox', { name: 'Search conversations' }),
        'Gamma',
      );

      expect(await screen.findByText('Gamma chat')).toBeInTheDocument();
      // The search read its first page only, with no cursor of the old list.
      expect(listSessionPage).toHaveBeenLastCalledWith({ query: 'Gamma' });
      expect(screen.queryByText('Beta chat')).toBeNull();
    });
  });

  it('shows an explicit error when archiving is blocked by an active background delegation (409 DelegationAlreadyActive)', async () => {
    const { ResponseError } = await import('@backstage/errors');
    const conflict = await ResponseError.fromResponse(
      new Response(
        JSON.stringify({
          error: {
            name: 'DelegationAlreadyActive',
            message:
              'Session s-1 still has an active delegation; stop it or wait for it to finish before archiving the session',
          },
          response: { statusCode: 409 },
        }),
        { status: 409, headers: { 'content-type': 'application/json' } },
      ),
    );
    const api = mockApi({
      listSessions: jest
        .fn()
        .mockResolvedValue([
          { ...session, id: 's-1', title: 'Delegated chat' },
        ]),
      updateSession: jest.fn().mockRejectedValue(conflict),
    });

    await renderPage(api);
    expect(await screen.findByText('Delegated chat')).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', {
        name: 'Archive conversation Delegated chat',
      }),
    );

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/active background delegation/i);
    expect(alert).toHaveTextContent(/stop it or wait for it to finish/i);
  });
});
