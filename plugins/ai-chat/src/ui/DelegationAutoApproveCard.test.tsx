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

import { fireEvent, render, screen } from '@testing-library/react';
import type { ChatUiMessage } from '../domain/types';
import {
  DelegationAutoApproveCard,
  parseAutoApproveDelegationResult,
  PROPOSE_DELEGATION_TOOL,
} from './DelegationAutoApproveCard';
import { renderThread } from './__testUtils__/renderThread';

function proposeDelegationPart(
  toolCallId: string,
  extra: Record<string, unknown>,
) {
  return {
    type: `tool-${PROPOSE_DELEGATION_TOOL}`,
    toolCallId,
    input: {},
    ...extra,
  } as never;
}

describe('DelegationAutoApproveCard', () => {
  it('parses valid http(s) auto-approved results and rejects other modes or unsafe schemes', () => {
    expect(
      parseAutoApproveDelegationResult({
        mode: 'auto_approved',
        goal: 'Inspect service health',
        authorizationUrl: 'https://idp.example/auth?state=abc',
      }),
    ).toEqual({
      goal: 'Inspect service health',
      authorizationUrl: 'https://idp.example/auth?state=abc',
    });

    expect(
      parseAutoApproveDelegationResult({
        mode: 'awaiting_confirm',
        goal: 'Inspect service health',
        authorizationUrl: 'https://idp.example/auth?state=abc',
      }),
    ).toBeUndefined();

    expect(
      parseAutoApproveDelegationResult({
        mode: 'auto_approved',
        goal: 'Bad scheme',
        authorizationUrl: ['javascript', 'alert(1)'].join(':'),
      }),
    ).toBeUndefined();

    expect(
      parseAutoApproveDelegationResult({
        mode: 'auto_approved',
        goal: 'Relative path',
        authorizationUrl: '/relative/path',
      }),
    ).toBeUndefined();
  });

  it('invokes onAuthorize with the authorization URL and respects readOnly', () => {
    const onAuthorize = jest.fn();
    const { rerender } = render(
      <DelegationAutoApproveCard
        goal="Inspect catalog"
        authorizationUrl="https://idp.example/auth?state=s1"
        onAuthorize={onAuthorize}
      />,
    );

    expect(screen.getByText('Inspect catalog')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Authorize & start' });
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(onAuthorize).toHaveBeenCalledWith(
      'https://idp.example/auth?state=s1',
    );

    rerender(
      <DelegationAutoApproveCard
        goal="Inspect catalog"
        authorizationUrl="https://idp.example/auth?state=s1"
        readOnly
        onAuthorize={onAuthorize}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Authorize & start' }),
    ).toBeDisabled();
  });

  it('renders Authorize & start outside collapsed work steps in MessageList for auto-approved propose_delegation', () => {
    const message: ChatUiMessage = {
      id: 'run_auto_1',
      role: 'assistant',
      parts: [
        { type: 'reasoning', text: 'This task should run in the background.' },
        proposeDelegationPart('call-1', {
          state: 'output-available',
          output: {
            mode: 'auto_approved',
            goal: 'Investigate checkout errors',
            authorizationUrl: 'https://idp.example/auth?state=s-auto',
            message: 'Present the authorization link.',
          },
        }),
        {
          type: 'text',
          text: 'Your delegation was auto-approved. Authorize it to begin.',
        },
      ],
    };

    renderThread([message]);

    const toggle = screen.getByRole('button', {
      name: 'Worked for 1 tool call',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    const card = screen.getByTestId('delegation-auto-approve-card');
    expect(card).toHaveTextContent('Investigate checkout errors');
    expect(
      screen.getByRole('button', { name: 'Authorize & start' }),
    ).not.toBeDisabled();
  });

  it('does not render the auto-approve card for awaiting_confirm or unsafe URLs and disables button in readOnly mode', () => {
    const awaitingMessage: ChatUiMessage = {
      id: 'run_wait_1',
      role: 'assistant',
      parts: [
        proposeDelegationPart('call-2', {
          state: 'output-available',
          output: {
            mode: 'awaiting_confirm',
            goal: 'Manual plan',
            message: 'Review card.',
          },
        }),
        { type: 'text', text: 'Please confirm the card below.' },
      ],
    };
    const unsafeMessage: ChatUiMessage = {
      id: 'run_unsafe_1',
      role: 'assistant',
      parts: [
        proposeDelegationPart('call-3', {
          state: 'output-available',
          output: {
            mode: 'auto_approved',
            goal: 'Unsafe link',
            authorizationUrl: ['javascript', 'alert(1)'].join(':'),
          },
        }),
        { type: 'text', text: 'Done.' },
      ],
    };
    const readOnlyAutoMessage: ChatUiMessage = {
      id: 'run_ro_1',
      role: 'assistant',
      parts: [
        proposeDelegationPart('call-4', {
          state: 'output-available',
          output: {
            mode: 'auto_approved',
            goal: 'Read-only view',
            authorizationUrl: 'https://idp.example/auth?state=s-ro',
          },
        }),
        { type: 'text', text: 'Shared transcript.' },
      ],
    };

    renderThread([awaitingMessage, unsafeMessage, readOnlyAutoMessage], {
      list: { toolResultsReadOnly: true },
    });

    const cards = screen.getAllByTestId('delegation-auto-approve-card');
    expect(cards).toHaveLength(1);
    expect(cards[0]).toHaveTextContent('Read-only view');
    expect(
      screen.getByRole('button', { name: 'Authorize & start' }),
    ).toBeDisabled();
  });
});
