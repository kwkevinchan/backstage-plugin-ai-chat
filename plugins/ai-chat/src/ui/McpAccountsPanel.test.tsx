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

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderInTestApp } from '@backstage/test-utils';
import type { AiChatApi, McpOAuthServer } from '../api';
import { detail, mockApi } from '../testData';
import { McpAccountsPanel, McpAuthErrorBanner } from './McpAccountsPanel';
import { SessionView } from './SessionView';

describe('McpAccountsPanel', () => {
  it('renders nothing when no OAuth MCP servers exist', async () => {
    const { container } = await renderInTestApp(
      <McpAccountsPanel
        servers={[]}
        onConnect={jest.fn()}
        onDisconnect={jest.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('shows Connect, Reconnect, and Disconnect actions by server status', async () => {
    const onConnect = jest.fn();
    const onDisconnect = jest.fn();
    const servers: McpOAuthServer[] = [
      { id: 'github', prefix: 'gh', status: 'disconnected' },
      { id: 'jira', prefix: 'jira', status: 'reauth_required' },
      { id: 'docs', prefix: 'docs', status: 'connected' },
    ];
    const user = userEvent.setup();

    await renderInTestApp(
      <McpAccountsPanel
        servers={servers}
        onConnect={onConnect}
        onDisconnect={onDisconnect}
      />,
    );

    const summary = screen.getByText('MCP accounts (1 of 3 connected)');
    expect(summary).toBeInTheDocument();
    expect(screen.getByText('1 needs reconnect')).toBeInTheDocument();

    await user.click(summary);
    expect(screen.getByText('Not connected')).toBeInTheDocument();
    expect(screen.getByText('Reconnect required')).toBeInTheDocument();
    expect(screen.getByText('Connected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(onConnect).toHaveBeenCalledWith('github');

    const reconnectButtons = screen.getAllByRole('button', {
      name: 'Reconnect',
    });
    await user.click(reconnectButtons[0]);
    expect(onConnect).toHaveBeenCalledWith('jira');

    const disconnectButtons = screen.getAllByRole('button', {
      name: 'Disconnect',
    });
    await user.click(disconnectButtons[1]);
    expect(onDisconnect).toHaveBeenCalledWith('docs');
  });

  it('shows and dismisses McpAuthErrorBanner', async () => {
    const onDismiss = jest.fn();
    const user = userEvent.setup();
    await renderInTestApp(
      <McpAuthErrorBanner
        message="MCP authorization was denied."
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'MCP authorization was denied.',
    );
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('SessionView MCP OAuth integration', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('renders zero MCP controls when the backend reports no OAuth MCP servers', async () => {
    const api: AiChatApi = {
      ...mockApi(),
      listMcpServers: jest.fn(async () => []),
    };
    await renderInTestApp(
      <SessionView api={api} detail={detail()} toolsets={[]} />,
      { routeEntries: ['/ai-chat/s-1'] },
    );
    await waitFor(() => expect(api.listMcpServers).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/MCP accounts/i)).not.toBeInTheDocument();
  });

  it('renders ?mcpAuthError= banner, disconnects an OAuth MCP server, and refreshes session tools', async () => {
    const listMcpServers = jest
      .fn<Promise<McpOAuthServer[]>, []>()
      .mockResolvedValueOnce([
        { id: 'github', prefix: 'gh', status: 'connected' },
      ])
      .mockResolvedValueOnce([
        { id: 'github', prefix: 'gh', status: 'disconnected' },
      ]);
    const disconnectMcpOAuth = jest.fn(async () => undefined);
    const base = mockApi();
    const api: AiChatApi = {
      ...base,
      listMcpServers,
      disconnectMcpOAuth,
    };
    const user = userEvent.setup();

    await renderInTestApp(
      <SessionView api={api} detail={detail()} toolsets={[]} />,
      { routeEntries: ['/ai-chat/s-1?mcpAuthError=invalid_state'] },
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /authorization expired/i,
    );
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    const summary = await screen.findByText('MCP accounts (1 of 1 connected)');
    await waitFor(() => expect(base.listSessionTools).toHaveBeenCalledTimes(1));

    await user.click(summary);
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));

    await waitFor(() =>
      expect(disconnectMcpOAuth).toHaveBeenCalledWith('github'),
    );
    await waitFor(() =>
      expect(
        screen.getByText('MCP accounts (0 of 1 connected)'),
      ).toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(base.listSessionTools.mock.calls.length).toBeGreaterThanOrEqual(2),
    );
  });
});
