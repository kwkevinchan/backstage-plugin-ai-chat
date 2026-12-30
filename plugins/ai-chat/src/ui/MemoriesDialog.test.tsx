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
import {
  aiChatApiRef,
  type ChatMemory,
  type ChatMemoryOrganizePreview,
} from '../api';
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

  it('shows the entry above the conversation lists, outside the part that scrolls', async () => {
    const api = mockApi({
      listMemories: jest.fn().mockResolvedValue([LONG_MEMORY]),
    });

    await renderChatPage(api);

    const entry = await screen.findByRole('button', {
      name: /Personal memories/i,
    });
    expect(entry.closest('.chat-sidebar-actions')).not.toBeNull();
    expect(entry.closest('.chat-sidebar-body')).toBeNull();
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

  it('hides the Organize button when talking to an older backend without organizeEnabled', async () => {
    const user = userEvent.setup();
    const api = mockApi({
      listMemoriesWithUsage: jest.fn().mockResolvedValue({
        memories: [LONG_MEMORY, SHORT_MEMORY],
      }),
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    expect(
      within(dialog).queryByRole('button', { name: /^Organize$/i }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByText(
        'Preferences and context remembered across your conversations.',
      ),
    ).toBeInTheDocument();
  });

  it('shows usage counts, injected count only when truncated, full banner only when all long-term at limit, and disables Organize under 2 memories', async () => {
    const user = userEvent.setup();
    const secondLong: ChatMemory = {
      ...LONG_MEMORY,
      id: 'mem-3',
      content: 'Owns payments and billing services',
    };

    // Case 1: full (2 of 2, all long_term) + truncated injection (1 of 2 read)
    let serverMemories = [LONG_MEMORY, secondLong];
    let serverInjected = 1;
    const listMemoriesWithUsage = jest.fn(async () => ({
      memories: [...serverMemories],
      limit: 2,
      longTermCount: serverMemories.filter(m => m.kind === 'long_term').length,
      longTermInjectedCount: serverInjected,
      organizeEnabled: true,
    }));
    const api = mockApi({
      listMemoriesWithUsage,
      deleteMemory: jest.fn(async id => {
        serverMemories = serverMemories.filter(m => m.id !== id);
        serverInjected = serverMemories.length;
      }),
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    expect(await within(dialog).findByText('2 of 2 saved')).toBeInTheDocument();
    expect(
      within(dialog).getByText('The assistant reads 1 of 2 long-term memories'),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        'Memory is full. New memories are not saved until you organize or delete some.',
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: /^Organize$/i }),
    ).toBeEnabled();

    const callsBeforeDelete = listMemoriesWithUsage.mock.calls.length;

    // Delete one memory manually -> usage refreshes from GET /memories,
    // full banner and truncated-injection line disappear, and Organize disables (< 2).
    const deleteButtons = within(dialog).getAllByRole('button', {
      name: /Delete memory/i,
    });
    await user.click(deleteButtons[1]);

    await waitFor(() =>
      expect(within(dialog).getByText('1 of 2 saved')).toBeInTheDocument(),
    );
    expect(listMemoriesWithUsage.mock.calls.length).toBeGreaterThan(
      callsBeforeDelete,
    );
    expect(
      within(dialog).queryByText(/The assistant reads/i),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByText(/Memory is full/i),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: /^Organize$/i }),
    ).toBeDisabled();
  });

  it('does not show the full banner when at limit but a short-term memory exists', async () => {
    const user = userEvent.setup();
    const api = mockApi({
      listMemoriesWithUsage: jest.fn().mockResolvedValue({
        memories: [LONG_MEMORY, SHORT_MEMORY],
        limit: 2,
        longTermCount: 1,
        longTermInjectedCount: 1,
        organizeEnabled: true,
      }),
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    expect(within(dialog).getByText('2 of 2 saved')).toBeInTheDocument();
    expect(
      within(dialog).queryByText(/Memory is full/i),
    ).not.toBeInTheDocument();
  });

  it('renders Nothing to organize and partial coverage notice when preview returns zero changes', async () => {
    const user = userEvent.setup();
    const api = mockApi({
      listMemoriesWithUsage: jest.fn().mockResolvedValue({
        memories: [LONG_MEMORY, SHORT_MEMORY],
        limit: 200,
        longTermCount: 1,
        longTermInjectedCount: 1,
        organizeEnabled: true,
      }),
      previewMemoryOrganization: jest.fn().mockResolvedValue({
        considered: 150,
        total: 200,
        changes: [],
      }),
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    await user.click(
      within(dialog).getByRole('button', { name: /^Organize$/i }),
    );

    expect(
      await within(dialog).findByText('Nothing to organize.'),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText('Looked at 150 of 200 memories.'),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('omits unchecked items and sends edited merge/rewrite text when applying organization changes', async () => {
    const user = userEvent.setup();
    const preview: ChatMemoryOrganizePreview = {
      considered: 3,
      total: 3,
      changes: [
        {
          type: 'merge',
          content: 'Owns payments and billing services',
          reason: 'Both describe team ownership',
          result: { source: 'inferred', kind: 'long_term' },
          sources: [
            {
              id: 'mem-1',
              revision: 'rev-1',
              content: 'Owns payments',
              source: 'stated',
              kind: 'long_term',
            },
            {
              id: 'mem-2',
              revision: 'rev-2',
              content: 'Owns billing',
              source: 'inferred',
              kind: 'short_term',
            },
          ],
        },
        {
          type: 'rewrite',
          content: 'Prefers concise bullet replies',
          reason: 'Shorter phrasing',
          result: { source: 'stated', kind: 'long_term' },
          sources: [
            {
              id: 'mem-3',
              revision: 'rev-3',
              content: 'Always answer with very concise bullet points please',
              source: 'stated',
              kind: 'long_term',
            },
          ],
        },
        {
          type: 'delete',
          reason: 'Superseded by newer memory',
          sources: [
            {
              id: 'mem-4',
              revision: 'rev-4',
              content: 'Old temporary task',
              source: 'inferred',
              kind: 'short_term',
            },
          ],
        },
      ],
    };

    const mergedResult: ChatMemory = {
      ...LONG_MEMORY,
      id: 'mem-1',
      content: 'Owns payments, billing, and invoices',
      source: 'inferred',
      kind: 'long_term',
    };
    const applyMock = jest.fn().mockResolvedValue({
      status: 'applied',
      memories: [mergedResult],
      limit: 200,
      longTermCount: 1,
      longTermInjectedCount: 1,
      organizeEnabled: true,
    });

    const api = mockApi({
      listMemoriesWithUsage: jest.fn().mockResolvedValue({
        memories: [LONG_MEMORY, SHORT_MEMORY],
        limit: 200,
        longTermCount: 1,
        longTermInjectedCount: 1,
        organizeEnabled: true,
      }),
      previewMemoryOrganization: jest.fn().mockResolvedValue(preview),
      applyMemoryOrganization: applyMock,
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    await user.click(
      within(dialog).getByRole('button', { name: /^Organize$/i }),
    );

    const changeList = await within(dialog).findByRole('list', {
      name: /Suggested memory changes/i,
    });
    const cards = changeList.querySelectorAll(':scope > li');
    expect(cards).toHaveLength(3);

    // Merge card shows both original sources and resulting kind/source badges.
    expect(
      within(cards[0] as HTMLElement).getByText('Owns payments'),
    ).toBeInTheDocument();
    expect(
      within(cards[0] as HTMLElement).getByText('Owns billing'),
    ).toBeInTheDocument();
    expect(
      within(cards[0] as HTMLElement).getByText('Both describe team ownership'),
    ).toBeInTheDocument();
    expect(
      within(cards[0] as HTMLElement).getAllByText('Long-term').length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      within(cards[0] as HTMLElement).getAllByText('Inferred').length,
    ).toBeGreaterThanOrEqual(2);

    // Edit merge text and uncheck the rewrite change (index 1).
    const mergeInput = within(dialog).getByLabelText(
      'Result for merge change 1',
    );
    await user.clear(mergeInput);
    await user.type(mergeInput, 'Owns payments, billing, and invoices');

    const rewriteCheckbox = within(dialog).getByRole('checkbox', {
      name: 'Select rewrite change 2',
    });
    await user.click(rewriteCheckbox);
    expect(rewriteCheckbox).not.toBeChecked();

    await user.click(
      within(dialog).getByRole('button', { name: /Apply 2 changes/i }),
    );

    await waitFor(() =>
      expect(applyMock).toHaveBeenCalledWith({
        changes: [
          {
            type: 'merge',
            content: 'Owns payments, billing, and invoices',
            sources: [
              { id: 'mem-1', revision: 'rev-1' },
              { id: 'mem-2', revision: 'rev-2' },
            ],
          },
          {
            type: 'delete',
            sources: [{ id: 'mem-4', revision: 'rev-4' }],
          },
        ],
      }),
    );

    // Returns to memories list with updated content from apply response.
    expect(
      await within(dialog).findByText('Owns payments, billing, and invoices'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('1 of 200 saved')).toBeInTheDocument();
  });

  it('unchecks and highlights only the conflicted item on 409 so re-applying sends only the remaining checked items', async () => {
    const user = userEvent.setup();
    const preview: ChatMemoryOrganizePreview = {
      considered: 3,
      total: 3,
      changes: [
        {
          type: 'delete',
          reason: 'Keep unchecked',
          sources: [
            {
              id: 'mem-0',
              revision: 'rev-0',
              content: 'Unchecked item',
              source: 'inferred',
              kind: 'short_term',
            },
          ],
        },
        {
          type: 'rewrite',
          content: 'Concise rewrite A',
          reason: 'Clearer',
          result: { source: 'stated', kind: 'long_term' },
          sources: [
            {
              id: 'mem-1',
              revision: 'rev-1',
              content: 'Verbose original A',
              source: 'stated',
              kind: 'long_term',
            },
          ],
        },
        {
          type: 'delete',
          reason: 'Stale item B',
          sources: [
            {
              id: 'mem-2',
              revision: 'rev-2',
              content: 'Original B changed elsewhere',
              source: 'inferred',
              kind: 'short_term',
            },
          ],
        },
      ],
    };

    const applyMock = jest
      .fn()
      // Submitted indices: 0 -> reviewIndex 1 (rewrite), 1 -> reviewIndex 2 (delete).
      // Conflict at submitted index 1 must uncheck reviewIndex 2 only!
      .mockResolvedValueOnce({
        status: 'conflict',
        conflictIndices: [1],
        message: 'Some memories changed since preview.',
      })
      .mockResolvedValueOnce({
        status: 'applied',
        memories: [LONG_MEMORY],
        limit: 200,
        longTermCount: 1,
        longTermInjectedCount: 1,
        organizeEnabled: true,
      });

    const api = mockApi({
      listMemoriesWithUsage: jest.fn().mockResolvedValue({
        memories: [LONG_MEMORY, SHORT_MEMORY],
        limit: 200,
        longTermCount: 1,
        longTermInjectedCount: 1,
        organizeEnabled: true,
      }),
      previewMemoryOrganization: jest.fn().mockResolvedValue(preview),
      applyMemoryOrganization: applyMock,
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    await user.click(
      within(dialog).getByRole('button', { name: /^Organize$/i }),
    );
    await within(dialog).findByRole('list', {
      name: /Suggested memory changes/i,
    });

    // Uncheck item 1 (index 0) before applying to verify submitted->review index mapping.
    await user.click(
      within(dialog).getByRole('checkbox', { name: 'Select delete change 1' }),
    );

    await user.click(
      within(dialog).getByRole('button', { name: /Apply 2 changes/i }),
    );

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(/Some memories changed since preview/i);

    const cb1 = within(dialog).getByRole('checkbox', {
      name: 'Select delete change 1',
    });
    const cb2 = within(dialog).getByRole('checkbox', {
      name: 'Select rewrite change 2',
    });
    const cb3 = within(dialog).getByRole('checkbox', {
      name: 'Select delete change 3',
    });
    expect(cb1).not.toBeChecked();
    expect(cb2).toBeChecked();
    expect(cb3).not.toBeChecked();
    expect(within(dialog).getAllByText('Changed since preview')).toHaveLength(
      1,
    );

    // Click Apply again -> only the remaining checked rewrite change is sent.
    await user.click(
      within(dialog).getByRole('button', { name: /Apply 1 change/i }),
    );

    await waitFor(() => expect(applyMock).toHaveBeenCalledTimes(2));
    expect(applyMock).toHaveBeenNthCalledWith(2, {
      changes: [
        {
          type: 'rewrite',
          content: 'Concise rewrite A',
          sources: [{ id: 'mem-1', revision: 'rev-1' }],
        },
      ],
    });
    expect(
      await within(dialog).findByRole('list', {
        name: /Personal memories list/i,
      }),
    ).toBeInTheDocument();
  });

  it('shows the exact 503 message on preview failure and allows Try again', async () => {
    const user = userEvent.setup();
    const unavailable = await ResponseError.fromResponse(
      new Response(JSON.stringify({ error: 'Model timed out' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const previewMock = jest
      .fn()
      .mockRejectedValueOnce(unavailable)
      .mockResolvedValueOnce({
        considered: 2,
        total: 2,
        changes: [],
      });

    const api = mockApi({
      listMemoriesWithUsage: jest.fn().mockResolvedValue({
        memories: [LONG_MEMORY, SHORT_MEMORY],
        limit: 200,
        longTermCount: 1,
        longTermInjectedCount: 1,
        organizeEnabled: true,
      }),
      previewMemoryOrganization: previewMock,
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    await user.click(
      within(dialog).getByRole('button', { name: /^Organize$/i }),
    );

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(
      'The model could not organize your memories. Nothing was changed.',
    );

    await user.click(
      within(dialog).getByRole('button', { name: /Try again/i }),
    );

    expect(
      await within(dialog).findByText('Nothing to organize.'),
    ).toBeInTheDocument();
    expect(previewMock).toHaveBeenCalledTimes(2);
  });

  it('aborts preview and ignores late responses when closing the dialog mid-organize', async () => {
    const user = userEvent.setup();
    let capturedSignal: AbortSignal | undefined;
    let resolvePreview:
      | ((value: ChatMemoryOrganizePreview) => void)
      | undefined;

    const previewMock = jest.fn(
      (signal?: AbortSignal) =>
        new Promise<ChatMemoryOrganizePreview>(resolve => {
          capturedSignal = signal;
          resolvePreview = resolve;
        }),
    );

    const api = mockApi({
      listMemoriesWithUsage: jest.fn().mockResolvedValue({
        memories: [LONG_MEMORY, SHORT_MEMORY],
        limit: 200,
        longTermCount: 1,
        longTermInjectedCount: 1,
        organizeEnabled: true,
      }),
      previewMemoryOrganization: previewMock,
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    await user.click(
      within(dialog).getByRole('button', { name: /^Organize$/i }),
    );
    expect(
      await within(dialog).findByText(/Organizing your memories/i),
    ).toBeInTheDocument();
    expect(capturedSignal?.aborted).toBe(false);

    // Close dialog while preview is still pending.
    await user.click(
      within(dialog).getByRole('button', { name: /Close personal memories/i }),
    );
    expect(
      screen.queryByRole('dialog', { name: /Personal memories/i }),
    ).not.toBeInTheDocument();
    expect(capturedSignal?.aborted).toBe(true);

    // Late response arrives after close; reopening starts cleanly on the list view.
    resolvePreview?.({
      considered: 2,
      total: 2,
      changes: [
        {
          type: 'delete',
          reason: 'Late response item',
          sources: [
            {
              id: 'mem-2',
              revision: 'rev-2',
              content: SHORT_MEMORY.content,
              source: 'inferred',
              kind: 'short_term',
            },
          ],
        },
      ],
    });
    await Promise.resolve();

    await user.click(
      screen.getByRole('button', { name: /Personal memories/i }),
    );
    const reopened = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });
    expect(
      within(reopened).getByRole('list', { name: /Personal memories list/i }),
    ).toBeInTheDocument();
    expect(
      within(reopened).queryByText('Late response item'),
    ).not.toBeInTheDocument();
  });

  it('handles two-layer Escape from organize view back to memories list before closing dialog', async () => {
    const user = userEvent.setup();
    const api = mockApi({
      listMemoriesWithUsage: jest.fn().mockResolvedValue({
        memories: [LONG_MEMORY, SHORT_MEMORY],
        limit: 200,
        longTermCount: 1,
        longTermInjectedCount: 1,
        organizeEnabled: true,
      }),
      previewMemoryOrganization: jest.fn().mockResolvedValue({
        considered: 2,
        total: 2,
        changes: [],
      }),
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    await user.click(
      within(dialog).getByRole('button', { name: /^Organize$/i }),
    );
    expect(
      await within(dialog).findByText('Nothing to organize.'),
    ).toBeInTheDocument();

    // First Escape returns from organize review to the memories list (dialog stays open).
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(
      await within(dialog).findByRole('list', {
        name: /Personal memories list/i,
      }),
    ).toBeInTheDocument();

    // Second Escape closes the dialog.
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: /Personal memories/i }),
      ).not.toBeInTheDocument(),
    );
  });

  it('supports Pinned badge, Pinned filter tab, single-click Pin/Unpin, pin-on-create/edit, core char usage, and Organize review pinned badges', async () => {
    const user = userEvent.setup();
    const pinnedLong: ChatMemory = {
      ...LONG_MEMORY,
      id: 'mem-pinned',
      content: 'Always use TypeScript strict mode',
      pinned: true,
    };
    const unpinnedLong: ChatMemory = {
      ...LONG_MEMORY,
      id: 'mem-unpinned',
      content: 'Owns checkout-service deployments',
      pinned: false,
    };
    let serverMemories: ChatMemory[] = [pinnedLong, unpinnedLong, SHORT_MEMORY];
    const buildPayload = () => ({
      memories: [...serverMemories],
      limit: 200,
      longTermCount: serverMemories.filter(m => m.kind === 'long_term').length,
      longTermInjectedCount: 1,
      pinnedCount: serverMemories.filter(
        m => m.kind === 'long_term' && m.pinned,
      ).length,
      coreUsedChars: 42,
      coreMaxChars: 4000,
      organizeEnabled: true,
    });

    const createMemory = jest.fn(async req => {
      const created: ChatMemory = {
        id: 'mem-created',
        content: req.content,
        source: 'stated',
        kind: req.kind ?? 'long_term',
        pinned: Boolean(req.pinned),
        createdAt: '2026-12-26T10:00:00.000Z',
        lastUsedAt: '2026-12-26T10:00:00.000Z',
        useCount: 0,
      };
      serverMemories = [created, ...serverMemories];
      return created;
    });
    const updateMemory = jest.fn(async (id, patch) => {
      serverMemories = serverMemories.map(item =>
        item.id === id
          ? {
              ...item,
              ...(patch.content !== undefined
                ? { content: patch.content }
                : {}),
              ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
              ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
            }
          : item,
      );
      return serverMemories.find(item => item.id === id)!;
    });
    const previewMemoryOrganization = jest.fn().mockResolvedValue({
      considered: 2,
      total: 2,
      changes: [
        {
          type: 'merge',
          content: 'Always use TypeScript strict mode for checkout-service',
          reason: 'Combines coding and service preferences',
          result: { source: 'stated', kind: 'long_term', pinned: true },
          sources: [
            {
              id: 'mem-pinned',
              revision: 'rev-1',
              content: pinnedLong.content,
              source: 'stated',
              kind: 'long_term',
              pinned: true,
            },
            {
              id: 'mem-unpinned',
              revision: 'rev-2',
              content: unpinnedLong.content,
              source: 'stated',
              kind: 'long_term',
              pinned: false,
            },
          ],
        },
      ],
    } satisfies ChatMemoryOrganizePreview);

    const api = mockApi({
      listMemoriesWithUsage: jest.fn(async () => buildPayload()),
      createMemory,
      updateMemory,
      previewMemoryOrganization,
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    // Header shows pinned count and core char budget.
    expect(
      await within(dialog).findByText(/1 pinned \(42 \/ 4,000 core chars\)/i),
    ).toBeInTheDocument();

    // Pinned badge appears only on pinned long_term item, and Pin/Unpin buttons only appear on long_term items.
    const list = within(dialog).getByRole('list', {
      name: /Personal memories list/i,
    });
    const rows = within(list).getAllByRole('listitem');
    expect(within(rows[0]).getByText('Pinned')).toBeInTheDocument();
    expect(
      within(rows[0]).getByRole('button', { name: /Unpin core memory/i }),
    ).toBeInTheDocument();
    expect(within(rows[1]).queryByText('Pinned')).not.toBeInTheDocument();
    expect(
      within(rows[1]).getByRole('button', { name: /Pin as core memory/i }),
    ).toBeInTheDocument();
    expect(
      within(rows[2]).queryByRole('button', { name: /Pin|Unpin/i }),
    ).not.toBeInTheDocument();

    // Pinned filter tab filters to pinned items only.
    await user.click(
      within(dialog).getByRole('tab', { name: /Pinned \(1\)/i }),
    );
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(
      within(list).getByText('Always use TypeScript strict mode'),
    ).toBeInTheDocument();

    // Switch back to All and single-click Pin on unpinned long_term memory.
    await user.click(within(dialog).getByRole('tab', { name: /All \(3\)/i }));
    await user.click(
      within(dialog).getByRole('button', { name: /Pin as core memory/i }),
    );
    await waitFor(() =>
      expect(updateMemory).toHaveBeenCalledWith('mem-unpinned', {
        pinned: true,
      }),
    );
    // Overflow notice appears when pinnedCount (2) > longTermInjectedCount (1).
    expect(
      await within(dialog).findByText(
        /Core loads 1 of 2 pinned; others remain searchable/i,
      ),
    ).toBeInTheDocument();

    // Create form: Pin as core memory checkbox hides for short_term and sends pinned: true for long_term.
    const kindSelect = within(dialog).getByLabelText(/Memory kind/i);
    const pinCheckbox = within(dialog).getByLabelText(/Pin as core memory/i);
    await user.click(pinCheckbox);
    expect(pinCheckbox).toBeChecked();

    await user.selectOptions(kindSelect, 'short_term');
    expect(
      within(dialog).queryByLabelText(/Pin as core memory/i),
    ).not.toBeInTheDocument();

    await user.selectOptions(kindSelect, 'long_term');
    const reopenedPinCheckbox =
      within(dialog).getByLabelText(/Pin as core memory/i);
    expect(reopenedPinCheckbox).not.toBeChecked();
    await user.click(reopenedPinCheckbox);
    await user.type(
      within(dialog).getByLabelText(/Add a memory/i),
      'Prefer concise diff summaries',
    );
    await user.click(
      within(dialog).getByRole('button', { name: /Add memory/i }),
    );
    await waitFor(() =>
      expect(createMemory).toHaveBeenCalledWith({
        content: 'Prefer concise diff summaries',
        kind: 'long_term',
        pinned: true,
      }),
    );

    // Organize review displays Pinned badge on pinned source and merged result.
    await user.click(
      within(dialog).getByRole('button', { name: /^Organize$/i }),
    );
    const changeList = await within(dialog).findByRole('list', {
      name: /Suggested memory changes/i,
    });
    expect(
      within(changeList).getAllByText('Pinned').length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('triggers Organize directly from the full-memory banner shortcut', async () => {
    const user = userEvent.setup();
    const secondLong: ChatMemory = {
      ...LONG_MEMORY,
      id: 'mem-3',
      content: 'Owns billing services',
    };
    const previewMemoryOrganization = jest.fn().mockResolvedValue({
      considered: 2,
      total: 2,
      changes: [],
    });
    const api = mockApi({
      listMemoriesWithUsage: jest.fn().mockResolvedValue({
        memories: [LONG_MEMORY, secondLong],
        limit: 2,
        longTermCount: 2,
        longTermInjectedCount: 2,
        pinnedCount: 2,
        coreUsedChars: 90,
        coreMaxChars: 4000,
        organizeEnabled: true,
      }),
      previewMemoryOrganization,
    });

    await renderChatPage(api);
    await user.click(
      await screen.findByRole('button', { name: /Personal memories/i }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: /Personal memories/i,
    });

    await user.click(
      await within(dialog).findByRole('button', { name: /Organize now/i }),
    );
    await waitFor(() =>
      expect(previewMemoryOrganization).toHaveBeenCalledTimes(1),
    );
    expect(
      await within(dialog).findByText('Nothing to organize.'),
    ).toBeInTheDocument();
  });
});
