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

import { Route, Routes } from 'react-router-dom';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ResponseError } from '@backstage/errors';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { aiChatApiRef, type ChatMemory } from '../api';
import { mockApi } from '../testData';
import { ChatPageContent } from './ChatPage';

const LONG_MEMORY: ChatMemory = {
  id: 'mem-1',
  content: 'Always answer with concise bullet points',
  source: 'stated',
  kind: 'long_term',
  createdAt: '2026-12-01T10:00:00.000Z',
  lastUsedAt: '2026-12-15T12:30:00.000Z',
  useCount: 4,
};

const SHORT_MEMORY: ChatMemory = {
  id: 'mem-2',
  content: 'Currently debugging billing-api latency spikes',
  source: 'inferred',
  kind: 'short_term',
  createdAt: '2026-12-15T09:00:00.000Z',
  lastUsedAt: '2026-12-16T08:00:00.000Z',
  expiresAt: '2026-12-23T08:00:00.000Z',
  useCount: 1,
};

function renderChatPage(api: ReturnType<typeof mockApi>) {
  return renderInTestApp(
    <TestApiProvider apis={[[aiChatApiRef, api]]}>
      <Routes>
        <Route path="/ai-chat/*" element={<ChatPageContent />} />
      </Routes>
    </TestApiProvider>,
    { routeEntries: ['/ai-chat'] },
  );
}

describe('Personal memories management panel', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('skips probing /memories and hides the entry when inputConfig reports memories disabled', async () => {
    const baseApi = mockApi();
    const baseConfig = await baseApi.getInputConfig();
    const api = mockApi({
      getInputConfig: jest.fn().mockResolvedValue({
        ...baseConfig,
        memories: { enabled: false },
      }),
      listMemories: jest.fn().mockResolvedValue([LONG_MEMORY]),
    });

    await renderChatPage(api);

    await waitFor(() => expect(api.getInputConfig).toHaveBeenCalledTimes(1));
    expect(api.listMemories).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('button', { name: /Personal memories/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('hides the Personal memories entry without errors when backend returns 404 (undefined)', async () => {
    const api = mockApi({
      listMemories: jest.fn().mockResolvedValue(undefined),
    });

    await renderChatPage(api);

    await waitFor(() => expect(api.listMemories).toHaveBeenCalledTimes(1));
    expect(
      screen.queryByRole('button', { name: /Personal memories/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('hides the Personal memories entry silently when listMemories rejects with 404 ResponseError', async () => {
    const notFound = await ResponseError.fromResponse(
      new Response('Not Found', { status: 404 }),
    );
    const api = mockApi({
      listMemories: jest.fn().mockRejectedValue(notFound),
    });

    await renderChatPage(api);

    await waitFor(() => expect(api.listMemories).toHaveBeenCalledTimes(1));
    expect(
      screen.queryByRole('button', { name: /Personal memories/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows entry in sidebar and collapsed bar, renders items, and supports kind filter and keyword search', async () => {
    const user = userEvent.setup();
    const api = mockApi({
      listMemories: jest.fn().mockResolvedValue([LONG_MEMORY, SHORT_MEMORY]),
    });

    await renderChatPage(api);

    const entryButton = await screen.findByRole('button', {
      name: /Personal memories/i,
    });
    expect(entryButton).toHaveTextContent('2');

    // Collapse sidebar and confirm the Personal memories button stays reachable.
    await user.click(
      screen.getByRole('button', { name: /Collapse conversations sidebar/i }),
    );
    const collapsedEntry = screen.getByRole('button', {
      name: /^Personal memories$/i,
    });
    await user.click(collapsedEntry);

    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    // Both items render with content, kind/source badges, use counts, and expiration.
    expect(
      within(dialog).getByText('Always answer with concise bullet points'),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        'Currently debugging billing-api latency spikes',
      ),
    ).toBeInTheDocument();

    const list = within(dialog).getByRole('list', {
      name: /Personal memories list/i,
    });
    const listItems = within(list).getAllByRole('listitem');
    expect(listItems).toHaveLength(2);

    expect(within(listItems[0]).getByText('Long-term')).toBeInTheDocument();
    expect(within(listItems[0]).getByText('Stated')).toBeInTheDocument();
    expect(within(listItems[0]).getByText('Used 4 times')).toBeInTheDocument();
    expect(
      within(listItems[0]).queryByText(/Expires /),
    ).not.toBeInTheDocument();

    expect(within(listItems[1]).getByText('Short-term')).toBeInTheDocument();
    expect(within(listItems[1]).getByText('Inferred')).toBeInTheDocument();
    expect(within(listItems[1]).getByText('Used 1 time')).toBeInTheDocument();
    expect(within(listItems[1]).getByText(/Expires /)).toBeInTheDocument();

    // Filter by kind tabs.
    await user.click(
      within(dialog).getByRole('tab', { name: /Short-term \(1\)/i }),
    );
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(
      within(list).getByText('Currently debugging billing-api latency spikes'),
    ).toBeInTheDocument();

    await user.click(
      within(dialog).getByRole('tab', { name: /Long-term \(1\)/i }),
    );
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(
      within(list).getByText('Always answer with concise bullet points'),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole('tab', { name: /All \(2\)/i }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);

    // Filter by search keyword.
    const searchInput = within(dialog).getByRole('searchbox', {
      name: /Search memories/i,
    });
    await user.type(searchInput, 'billing-api');
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(
      within(list).getByText('Currently debugging billing-api latency spikes'),
    ).toBeInTheDocument();

    await user.clear(searchInput);
    await user.type(searchInput, 'no-such-memory-match');
    expect(
      within(dialog).getByText(/No memories match the current filter/i),
    ).toBeInTheDocument();
  });

  it('creates a new memory with character counter and kind selection', async () => {
    const user = userEvent.setup();
    const created: ChatMemory = {
      id: 'mem-new',
      content: 'Use TypeScript strict mode examples',
      source: 'stated',
      kind: 'short_term',
      createdAt: '2026-12-16T08:30:00.000Z',
      lastUsedAt: '2026-12-16T08:30:00.000Z',
      expiresAt: '2026-12-23T08:30:00.000Z',
      useCount: 0,
    };
    const api = mockApi({
      listMemories: jest.fn().mockResolvedValue([]),
      createMemory: jest.fn().mockResolvedValue(created),
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );

    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });
    expect(within(dialog).getByText('0 / 500')).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: /Add memory/i }),
    ).toBeDisabled();

    const textarea = within(dialog).getByLabelText(/Add a memory/i);
    await user.type(textarea, 'Use TypeScript strict mode examples');
    expect(within(dialog).getByText('35 / 500')).toBeInTheDocument();

    const kindSelect = within(dialog).getByLabelText(/Memory kind/i);
    await user.selectOptions(kindSelect, 'short_term');

    await user.click(
      within(dialog).getByRole('button', { name: /Add memory/i }),
    );

    await waitFor(() =>
      expect(api.createMemory).toHaveBeenCalledWith({
        content: 'Use TypeScript strict mode examples',
        kind: 'short_term',
      }),
    );

    expect(
      await within(dialog).findByText('Use TypeScript strict mode examples'),
    ).toBeInTheDocument();
    expect(textarea).toHaveValue('');
    expect(within(dialog).getByText('0 / 500')).toBeInTheDocument();
  });

  it('supports inline editing, quick promotion from short-term to long-term, and deletion', async () => {
    const user = userEvent.setup();
    const promoted: ChatMemory = {
      ...SHORT_MEMORY,
      kind: 'long_term',
      expiresAt: undefined,
    };
    const edited: ChatMemory = {
      ...LONG_MEMORY,
      content: 'Reply in Traditional Chinese with code examples',
    };
    const api = mockApi({
      listMemories: jest.fn().mockResolvedValue([LONG_MEMORY, SHORT_MEMORY]),
      updateMemory: jest
        .fn()
        .mockResolvedValueOnce(promoted)
        .mockResolvedValueOnce(edited),
      deleteMemory: jest.fn().mockResolvedValue(undefined),
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    // Quick promote short-term memory to long-term.
    await user.click(
      within(dialog).getByRole('button', { name: /Promote to long-term/i }),
    );
    await waitFor(() =>
      expect(api.updateMemory).toHaveBeenNthCalledWith(1, 'mem-2', {
        kind: 'long_term',
      }),
    );
    expect(
      within(dialog).queryByRole('button', { name: /Promote to long-term/i }),
    ).not.toBeInTheDocument();

    // Inline edit the first memory.
    const editButtons = within(dialog).getAllByRole('button', {
      name: /Edit memory/i,
    });
    await user.click(editButtons[0]);

    const editBox = within(dialog).getByLabelText(/Edit memory content/i);
    await user.clear(editBox);
    await user.type(editBox, 'Reply in Traditional Chinese with code examples');
    await user.click(within(dialog).getByRole('button', { name: /^Save$/i }));

    await waitFor(() =>
      expect(api.updateMemory).toHaveBeenNthCalledWith(2, 'mem-1', {
        content: 'Reply in Traditional Chinese with code examples',
        kind: 'long_term',
      }),
    );
    expect(
      await within(dialog).findByText(
        'Reply in Traditional Chinese with code examples',
      ),
    ).toBeInTheDocument();

    // Delete the second memory.
    const deleteButtons = within(dialog).getAllByRole('button', {
      name: /Delete memory/i,
    });
    await user.click(deleteButtons[1]);

    await waitFor(() => expect(api.deleteMemory).toHaveBeenCalledWith('mem-2'));
    expect(
      within(dialog).queryByText(
        'Currently debugging billing-api latency spikes',
      ),
    ).not.toBeInTheDocument();
  });

  it('surfaces API errors in an alert banner and closes on Escape', async () => {
    const user = userEvent.setup();
    const conflict = await ResponseError.fromResponse(
      new Response(
        JSON.stringify({
          error: {
            name: 'ConflictError',
            message: 'Personal memory limit reached',
          },
        }),
        { status: 409, headers: { 'content-type': 'application/json' } },
      ),
    );
    const api = mockApi({
      listMemories: jest.fn().mockResolvedValue([LONG_MEMORY]),
      createMemory: jest.fn().mockRejectedValue(conflict),
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    await user.type(
      within(dialog).getByLabelText(/Add a memory/i),
      'One memory too many',
    );
    await user.click(
      within(dialog).getByRole('button', { name: /Add memory/i }),
    );

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(/Personal memory limit reached/i);

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: /Personal memories/i }),
      ).not.toBeInTheDocument(),
    );
  });
});
