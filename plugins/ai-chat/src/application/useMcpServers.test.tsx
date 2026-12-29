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

import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { AiChatApi, McpOAuthServer } from '../api';
import { mockApi } from '../testData';
import { useMcpServers } from './useMcpServers';
import { textOf } from '../domain/uiText';
import { t } from '../__testUtils__/translation';

function createWrapper(initialEntries: string[]) {
  let latestSearch = '';
  function LocationObserver() {
    const loc = useLocation();
    latestSearch = loc.search;
    return null;
  }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={initialEntries}>
      <LocationObserver />
      {children}
    </MemoryRouter>
  );
  return { wrapper, getSearch: () => latestSearch };
}

describe('useMcpServers', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('loads OAuth MCP servers, initiates connect with clean redirectAfter, and bumps toolsRevision on return', async () => {
    const servers: McpOAuthServer[] = [
      { id: 'github', prefix: 'gh', status: 'disconnected' },
    ];
    const listMcpServers = jest.fn(async () => servers);
    const startMcpOAuth = jest.fn(async () => ({
      authorizationUrl: 'https://idp.example.com/authorize?state=s-1',
    }));
    const disconnectMcpOAuth = jest.fn(async () => undefined);
    const api: AiChatApi = {
      ...mockApi(),
      listMcpServers,
      startMcpOAuth,
      disconnectMcpOAuth,
    };
    const navigated: string[] = [];
    const { wrapper } = createWrapper(['/ai-chat/s-1?tab=chat']);

    const { result, unmount } = renderHook(
      () =>
        useMcpServers(api, {
          onNavigateExternal: url => navigated.push(url),
        }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.servers).toEqual(servers));
    expect(result.current.toolsRevision).toBe(0);

    await act(async () => {
      await result.current.connect('github');
    });

    expect(startMcpOAuth).toHaveBeenCalledWith('github', {
      redirectAfter: '/ai-chat/s-1?tab=chat',
    });
    expect(navigated).toEqual(['https://idp.example.com/authorize?state=s-1']);
    expect(sessionStorage.getItem('ai-chat:mcp-oauth-pending')).toBe('github');
    unmount();

    // Simulate returning to the app after the OAuth callback redirected back.
    listMcpServers.mockResolvedValueOnce([
      { id: 'github', prefix: 'gh', status: 'connected' },
    ]);
    const returned = createWrapper(['/ai-chat/s-1?tab=chat']);
    const afterReturn = renderHook(() => useMcpServers(api), {
      wrapper: returned.wrapper,
    });

    await waitFor(() =>
      expect(afterReturn.result.current.servers[0]?.status).toBe('connected'),
    );
    expect(afterReturn.result.current.toolsRevision).toBe(1);
    expect(sessionStorage.getItem('ai-chat:mcp-oauth-pending')).toBeNull();
  });

  it('reads and clears ?mcpAuthError= from the URL and lets the user dismiss the alert', async () => {
    const api: AiChatApi = {
      ...mockApi(),
      listMcpServers: jest.fn(async () => []),
    };
    const { wrapper, getSearch } = createWrapper([
      '/ai-chat/s-1?foo=1&mcpAuthError=access_denied',
    ]);

    const { result } = renderHook(() => useMcpServers(api), { wrapper });

    await waitFor(() =>
      expect(textOf(t, result.current.authError!)).toContain(
        'authorization was denied',
      ),
    );
    expect(getSearch()).toBe('?foo=1');

    act(() => {
      result.current.dismissAuthError();
    });
    expect(result.current.authError).toBeUndefined();
  });

  it('disconnects a server, reloads statuses, and increments toolsRevision', async () => {
    const listMcpServers = jest
      .fn<Promise<McpOAuthServer[]>, []>()
      .mockResolvedValueOnce([
        { id: 'github', prefix: 'gh', status: 'connected' },
      ])
      .mockResolvedValueOnce([
        { id: 'github', prefix: 'gh', status: 'disconnected' },
      ]);
    const disconnectMcpOAuth = jest.fn(async () => undefined);
    const api: AiChatApi = {
      ...mockApi(),
      listMcpServers,
      disconnectMcpOAuth,
    };
    const { wrapper } = createWrapper(['/ai-chat/s-1']);

    const { result } = renderHook(() => useMcpServers(api), { wrapper });
    await waitFor(() =>
      expect(result.current.servers[0]?.status).toBe('connected'),
    );

    await act(async () => {
      await result.current.disconnect('github');
    });

    expect(disconnectMcpOAuth).toHaveBeenCalledWith('github');
    expect(result.current.servers[0]?.status).toBe('disconnected');
    expect(result.current.toolsRevision).toBeGreaterThanOrEqual(1);
  });
});
