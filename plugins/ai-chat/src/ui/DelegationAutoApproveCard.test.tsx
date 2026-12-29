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
  parseAutoApproveDelegationResult,
  PROPOSE_DELEGATION_TOOL,
} from '../domain/delegationResult';
import {
  finishDelegationAuthPopup,
  subscribeDelegationAuthResult,
} from '../application/delegationAuthPopup';
import { DelegationAutoApproveCard } from './DelegationAutoApproveCard';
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

  describe('the sign-in window', () => {
    const url = 'https://idp.example/auth?state=s1';
    const result = {
      type: 'ai-chat-delegation-oauth-complete',
      sessionId: 's-1',
      status: 'ok',
    };
    const card = () =>
      render(<DelegationAutoApproveCard authorizationUrl={url} />);
    const press = () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'Authorize & start' }),
      );

    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
      window.localStorage.clear();
      window.history.replaceState(null, '', '/');
    });

    it('is a popup, and only a message from this origin is heard', () => {
      jest.useFakeTimers();
      const popup = { closed: false } as Window;
      const open = jest.spyOn(window, 'open').mockReturnValue(popup);
      const listener = jest.fn();
      const unsubscribe = subscribeDelegationAuthResult(listener);
      card();
      press();

      expect(open).toHaveBeenCalledWith(
        url,
        'ai-chat-delegation-oauth',
        'popup,width=600,height=720',
      );
      const post = (origin: string) =>
        window.dispatchEvent(
          new MessageEvent('message', { data: result, origin }),
        );
      post('https://evil.example');
      expect(listener).not.toHaveBeenCalled();
      post(window.location.origin);
      expect(listener).toHaveBeenCalledWith(result);
      unsubscribe();
    });

    it('stops watching a popup that the user closed', () => {
      jest.useFakeTimers();
      const popup = { closed: false };
      jest.spyOn(window, 'open').mockReturnValue(popup as Window);
      const remove = jest.spyOn(window, 'removeEventListener');
      card();
      press();
      popup.closed = true;
      jest.advanceTimersByTime(500);

      expect(remove).toHaveBeenCalledWith('message', expect.any(Function));
    });

    it('tells the opener over the channel from the popup and closes it', () => {
      const posted: unknown[] = [];
      const original = globalThis.BroadcastChannel;
      Object.assign(globalThis, {
        BroadcastChannel: class {
          postMessage(data: unknown) {
            posted.push(data);
          }
          close() {}
        },
      });
      const close = jest.spyOn(window, 'close').mockImplementation(() => {});
      window.localStorage.setItem(
        'ai-chat.delegation-oauth-popup',
        String(Date.now()),
      );
      window.history.replaceState(
        null,
        '',
        '/ai-chat/s-1?delegationAuthError=access_denied',
      );

      finishDelegationAuthPopup('s-1');

      expect(posted).toEqual([
        { ...result, status: 'error', error: 'access_denied' },
      ]);
      expect(close).toHaveBeenCalled();
      Object.assign(globalThis, { BroadcastChannel: original });
    });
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

  it('pins a failure notice outside collapsed work steps when propose_delegation fails', () => {
    const message: ChatUiMessage = {
      id: 'run_fail_1',
      role: 'assistant',
      parts: [
        { type: 'reasoning', text: 'Proposing a background delegation.' },
        proposeDelegationPart('call-fail', {
          state: 'output-error',
          errorText:
            'Could not propose a delegation: drafting the plan timed out. No confirmation card was created and nothing runs. Do not tell the user to review a confirmation card.',
        }),
        { type: 'text', text: 'Plan drafting timed out.' },
      ],
    };

    renderThread([message]);

    const toggle = screen.getByRole('button', {
      name: 'Worked for 1 tool call',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    const notice = screen.getByTestId('delegation-draft-notice');
    expect(notice).toHaveAttribute('data-kind', 'error');
    expect(notice).toHaveTextContent('No delegation plan was created');
    expect(notice).toHaveTextContent('drafting the plan timed out');
    expect(notice).not.toHaveTextContent('Do not tell the user');
  });

  it('pins an information_missing notice outside collapsed work steps and shows More info needed instead of Done', () => {
    const message: ChatUiMessage = {
      id: 'run_missing_1',
      role: 'assistant',
      parts: [
        { type: 'reasoning', text: 'Checking whether all fields are present.' },
        proposeDelegationPart('call-missing', {
          state: 'output-available',
          output: {
            mode: 'information_missing',
            missing: ['Target repository', 'Base branch'],
            message: 'No plan or confirmation card was created.',
          },
        }),
        { type: 'text', text: 'Which repo and branch should I use?' },
      ],
    };

    renderThread([message]);

    const toggle = screen.getByRole('button', {
      name: 'Worked for 1 tool call',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    const notice = screen.getByTestId('delegation-draft-notice');
    expect(notice).toHaveAttribute('data-kind', 'information_missing');
    expect(notice).toHaveTextContent('more information needed');
    expect(notice).toHaveTextContent('Target repository');
    expect(notice).toHaveTextContent('Base branch');

    // Expanding the tool row shows warning "More info needed" instead of green "Done".
    fireEvent.click(toggle);
    expect(screen.getByText('More info needed')).toBeInTheDocument();
    expect(screen.queryByText('Done')).not.toBeInTheDocument();
  });

  it('stops pinning an earlier failed propose_delegation notice once a later call succeeds', () => {
    const sameMessageRetry: ChatUiMessage = {
      id: 'run_retry_same',
      role: 'assistant',
      parts: [
        proposeDelegationPart('call-f1', {
          state: 'output-error',
          errorText: 'Could not propose a delegation: drafting timed out.',
        }),
        proposeDelegationPart('call-ok1', {
          state: 'output-available',
          output: {
            mode: 'auto_approved',
            goal: 'Succeeded on retry',
            authorizationUrl: 'https://idp.example/auth?state=ok',
          },
        }),
        { type: 'text', text: 'Ready to authorize.' },
      ],
    };

    const { unmount } = renderThread([sameMessageRetry]);
    expect(
      screen.queryByTestId('delegation-draft-notice'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId('delegation-auto-approve-card'),
    ).toBeInTheDocument();
    unmount();

    // Also hides stale failure from an earlier turn once a later turn succeeds with awaiting_confirm.
    const earlierFailure: ChatUiMessage = {
      id: 'run_turn_1',
      role: 'assistant',
      parts: [
        proposeDelegationPart('call-turn-1', {
          state: 'output-error',
          errorText: 'Could not propose a delegation: drafting timed out.',
        }),
        { type: 'text', text: 'Timed out, trying again.' },
      ],
    };
    const laterSuccess: ChatUiMessage = {
      id: 'run_turn_2',
      role: 'assistant',
      parts: [
        proposeDelegationPart('call-turn-2', {
          state: 'output-available',
          output: {
            mode: 'awaiting_confirm',
            goal: 'Draft ready',
            message: 'Review confirmation card.',
          },
        }),
        { type: 'text', text: 'Please review the confirmation card.' },
      ],
    };

    renderThread([earlierFailure, laterSuccess]);
    expect(
      screen.queryByTestId('delegation-draft-notice'),
    ).not.toBeInTheDocument();
  });
});
