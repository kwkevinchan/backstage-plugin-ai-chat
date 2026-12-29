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

import { createContext, useContext } from 'react';
import { Button } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { RiLockUnlockLine, RiExternalLinkLine } from '@remixicon/react';
import type { AiChatToolResultProps } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { aiChatTranslationRef } from '../translation';
import { textOf, type UiText } from '../domain/uiText';
import { cx } from './styles';

export interface A2AAuthCardActions {
  canStartOAuth: boolean;
  busyTargetId?: string;
  error?: UiText;
  connectedTargetId?: string;
  startOAuth(targetId: string, externalTaskId?: string): void;
  continueTask?(targetId: string): void;
}

export const A2AAuthActionsContext = createContext<
  A2AAuthCardActions | undefined
>(undefined);

interface AuthRequiredPayload {
  targetId: string;
  message?: string;
  authUrl?: string;
  externalTaskId?: string;
  canAuthorize?: boolean;
}

function parseAuthRequiredPayload(
  output: unknown,
): AuthRequiredPayload | undefined {
  if (!output || typeof output !== 'object' || Array.isArray(output)) {
    return undefined;
  }
  const obj = output as Record<string, unknown>;
  if (obj.kind !== 'ai-chat.auth-required') return undefined;
  const targetId =
    typeof obj.targetId === 'string' && obj.targetId.trim().length > 0
      ? obj.targetId.trim()
      : undefined;
  if (!targetId) return undefined;
  return {
    targetId,
    ...(typeof obj.message === 'string' && obj.message.trim()
      ? { message: obj.message.trim() }
      : {}),
    ...(typeof obj.authUrl === 'string' && obj.authUrl.trim()
      ? { authUrl: obj.authUrl.trim() }
      : {}),
    ...(typeof obj.externalTaskId === 'string' && obj.externalTaskId.trim()
      ? { externalTaskId: obj.externalTaskId.trim() }
      : {}),
    ...(typeof obj.canAuthorize === 'boolean'
      ? { canAuthorize: obj.canAuthorize }
      : {}),
  };
}

function isSafeExternalAuthUrl(raw: string | undefined): raw is string {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Dismissible alert banner shown when an A2A OAuth callback returns with
 * `?a2aAuthError=`.
 */
export function A2AAuthErrorBanner(props: {
  message?: UiText;
  onDismiss(): void;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  if (!props.message) return null;
  return (
    <div className={cx('chat-mcp-auth-banner')} role="alert">
      <span>{textOf(t, props.message)}</span>
      <Button variant="tertiary" size="small" onPress={props.onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}

/**
 * Built-in pinned tool result card rendered for `a2a:auth-required`
 * (`kind: 'ai-chat.auth-required'`). Prompts the user to complete OAuth 2.1
 * authorization for the target agent and resume the paused task with its
 * preserved `externalTaskId`.
 */
export function A2AAuthRequiredToolResult(props: AiChatToolResultProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const actions = useContext(A2AAuthActionsContext);
  const payload = parseAuthRequiredPayload(props.output);
  if (!payload) return null;

  const isBusy = actions?.busyTargetId === payload.targetId;
  const isConnected = actions?.connectedTargetId === payload.targetId;
  const canStartLocal = Boolean(
    !props.readOnly && actions?.canStartOAuth && payload.canAuthorize !== false,
  );
  const safeAuthUrl = isSafeExternalAuthUrl(payload.authUrl)
    ? payload.authUrl
    : undefined;

  return (
    <section
      className={cx('chat-a2a-card')}
      aria-label={`Authorization required: ${payload.targetId}`}
    >
      <div className={cx('chat-a2a-card-header')}>
        <RiLockUnlockLine size="1em" aria-hidden="true" />
        <span className={cx('chat-a2a-card-title')}>
          Authorization required
        </span>
        <span className={cx('chat-a2a-card-badge')}>{payload.targetId}</span>
      </div>
      <p className={cx('chat-a2a-card-body')}>
        {payload.message ?? t('a2aAuth.signIn')}
      </p>
      {payload.externalTaskId && (
        <div className={cx('chat-a2a-card-meta')}>
          Task: <code className={cx('chat-id')}>{payload.externalTaskId}</code>
        </div>
      )}
      {!props.readOnly && (
        <div className={cx('chat-a2a-card-actions')}>
          {canStartLocal && (
            <Button
              variant="primary"
              size="small"
              isDisabled={Boolean(actions?.busyTargetId)}
              onPress={() =>
                actions?.startOAuth(payload.targetId, payload.externalTaskId)
              }
            >
              {isBusy ? 'Redirecting…' : 'Authorize & continue'}
            </Button>
          )}
          {!canStartLocal && safeAuthUrl && (
            <a
              className={cx('chat-a2a-card-link')}
              href={safeAuthUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <RiExternalLinkLine size="1em" aria-hidden="true" />
              <span>Open authorization page</span>
            </a>
          )}
          {isConnected && actions?.continueTask && (
            <Button
              variant="secondary"
              size="small"
              onPress={() => actions.continueTask?.(payload.targetId)}
            >
              Continue task
            </Button>
          )}
        </div>
      )}
      {actions?.error && (
        <div className={cx('chat-error')} role="alert">
          {textOf(t, actions.error)}
        </div>
      )}
    </section>
  );
}
