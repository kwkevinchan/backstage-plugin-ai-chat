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

import { Button } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { RiArrowRightSLine, RiLinkM } from '@remixicon/react';
import type { McpOAuthServer, McpOAuthServerStatus } from '../api';
import { aiChatTranslationRef } from '../translation';
import { textOf, type UiText } from '../domain/uiText';
import { cx } from './styles';

function statusLabelOf(status: McpOAuthServerStatus): string {
  switch (status) {
    case 'connected':
      return 'Connected';
    case 'reauth_required':
      return 'Reconnect required';
    case 'disconnected':
    default:
      return 'Not connected';
  }
}

export interface McpAccountsPanelProps {
  servers: readonly McpOAuthServer[];
  busyServerId?: string;
  error?: UiText;
  disabled?: boolean;
  onConnect(serverId: string): void;
  onDisconnect(serverId: string): void;
}

/**
 * Toolbar panel showing personal OAuth MCP server connections and actions
 * (`Connect`, `Reconnect`, `Disconnect`). Renders nothing when no OAuth MCP
 * servers are configured on the backend.
 */
export function McpAccountsPanel(props: McpAccountsPanelProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { servers, busyServerId, error, disabled = false } = props;
  if (servers.length === 0) return null;

  const connectedCount = servers.filter(s => s.status === 'connected').length;
  const needsReauthCount = servers.filter(
    s => s.status === 'reauth_required',
  ).length;

  return (
    <details className={cx('chat-mcp-accounts')}>
      <summary>
        <RiLinkM size="1em" aria-hidden="true" />
        <span>
          MCP accounts ({connectedCount} of {servers.length} connected)
        </span>
        {needsReauthCount > 0 && (
          <span
            className={cx('chat-mcp-status', 'chat-mcp-status-reauth_required')}
          >
            {needsReauthCount} needs reconnect
          </span>
        )}
        <RiArrowRightSLine
          size="1em"
          className={cx('chat-tool-chevron')}
          aria-hidden="true"
        />
      </summary>
      <div className={cx('chat-mcp-accounts-body')}>
        <ul className={cx('chat-mcp-accounts-list')} aria-label="MCP accounts">
          {servers.map(server => {
            const isBusy = busyServerId === server.id;
            const actionDisabled = disabled || Boolean(busyServerId);
            return (
              <li key={server.id} className={cx('chat-mcp-account-row')}>
                <div className={cx('chat-mcp-account-info')}>
                  <span className={cx('chat-mcp-account-name')}>
                    {server.id}
                    {server.prefix && server.prefix !== server.id && (
                      <span className={cx('chat-id')}> ({server.prefix})</span>
                    )}
                  </span>
                  <span
                    className={cx(
                      'chat-mcp-status',
                      `chat-mcp-status-${server.status}`,
                    )}
                  >
                    {statusLabelOf(server.status)}
                  </span>
                </div>
                <div className={cx('chat-mcp-account-actions')}>
                  {server.status === 'disconnected' && (
                    <Button
                      variant="secondary"
                      size="small"
                      isDisabled={actionDisabled}
                      onPress={() => props.onConnect(server.id)}
                    >
                      {isBusy ? 'Connecting…' : 'Connect'}
                    </Button>
                  )}
                  {server.status === 'reauth_required' && (
                    <>
                      <Button
                        variant="secondary"
                        size="small"
                        isDisabled={actionDisabled}
                        onPress={() => props.onConnect(server.id)}
                      >
                        {isBusy ? 'Reconnecting…' : 'Reconnect'}
                      </Button>
                      <Button
                        variant="tertiary"
                        size="small"
                        isDisabled={actionDisabled}
                        onPress={() => props.onDisconnect(server.id)}
                      >
                        Disconnect
                      </Button>
                    </>
                  )}
                  {server.status === 'connected' && (
                    <>
                      <Button
                        variant="tertiary"
                        size="small"
                        isDisabled={actionDisabled}
                        onPress={() => props.onConnect(server.id)}
                      >
                        {isBusy ? 'Working…' : 'Reconnect'}
                      </Button>
                      <Button
                        variant="tertiary"
                        size="small"
                        isDisabled={actionDisabled}
                        onPress={() => props.onDisconnect(server.id)}
                      >
                        Disconnect
                      </Button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {error && (
          <div className={cx('chat-error')} role="alert">
            {textOf(t, error)}
          </div>
        )}
      </div>
    </details>
  );
}

/**
 * Dismissible alert shown when an MCP OAuth callback redirects back with
 * `?mcpAuthError=`. Renders nothing when no error is present.
 */
export function McpAuthErrorBanner(props: {
  message?: UiText;
  onDismiss(): void;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  if (!props.message) return null;
  return (
    <div className={cx('mcp-auth-error-banner')} role="alert">
      <span>{textOf(t, props.message)}</span>
      <Button variant="tertiary" size="small" onPress={props.onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}
