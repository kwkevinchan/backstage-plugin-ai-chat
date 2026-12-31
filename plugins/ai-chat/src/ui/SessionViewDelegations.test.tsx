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

import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderInTestApp } from '@backstage/test-utils';
import type {
  ChatDelegationSummary,
  ChatInputConfig,
  DelegationDraft,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import { answer, detail, items, mockApi, user } from '../testData';
import { SessionView } from './SessionView';

const INPUT_CONFIG: ChatInputConfig = {
  images: {
    enabled: false,
    mediaTypes: [],
    maxPerMessage: 0,
    maxBytes: 0,
    maxBytesPerInput: 0,
    maxPendingPerSession: 0,
  },
  insertMaxPerRun: 5,
  queueMaxMessages: 5,
  references: { maxPerMessage: 5, maxTextLength: 4000 },
  delegation: { enabled: true, offlineAuthEnabled: true },
};

const draft: DelegationDraft = {
  id: 'draft-1',
  rootSessionId: 's-1',
  status: 'awaiting_confirm',
  planHash: 'hash-1',
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  expiresAt: '2026-01-01T10:30:00.000Z',
  plan: {
    goal: 'Inspect the repository',
    steps: [
      {
        id: 'step-1',
        title: 'Inspect code',
        dod: 'Findings written',
        kind: 'agent',
        role: 'researcher',
      },
    ],
    allowedTools: [],
    directWriteTools: [],
    budget: {
      maxTotalTokens: 1000,
      maxToolCalls: 10,
      maxSteps: 5,
      maxWallClockSeconds: 600,
    },
    ttlSeconds: 1800,
  },
};

function delegation(
  overrides: Partial<ChatDelegationSummary> = {},
): ChatDelegationSummary {
  return {
    id: 'd-1',
    sessionId: 's-1',
    workflowId: 'wf-1',
    goal: 'Upgrade the service',
    status: 'running',
    approvalMode: 'manual',
    queuedForQuota: false,
    currentStepIndex: 0,
    totalSteps: 2,
    completedSteps: 1,
    failedSteps: 0,
    consecutiveFailures: 0,
    circuitBreakerTripped: false,
    usedTokens: 0,
    maxTotalTokens: 1000,
    toolCalls: 0,
    maxToolCalls: 10,
    executionMs: 0,
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

const waitingForApproval = delegation({
  status: 'waiting_approval',
  waitingForApproval: {
    stepId: 'step-2',
    title: 'Deploy',
    requestedAt: '2026-01-01T10:00:00.000Z',
    expiresAt: '2026-01-01T10:30:00.000Z',
  },
});

/** The panel of a running delegation is one summary line until it is opened. */
async function openDelegations() {
  await userEvent.click(
    screen.getByRole('button', { name: /Background delegations/ }),
  );
}

async function open(overrides: Partial<AiChatApi>) {
  const api = mockApi({
    listDelegationDrafts: jest.fn().mockResolvedValue([]),
    listDelegations: jest.fn().mockResolvedValue([]),
    ...overrides,
  });
  await renderInTestApp(
    <SessionView
      api={api}
      detail={detail({ items: items(user('hi'), answer('ok')) })}
      toolsets={[]}
      inputConfig={INPUT_CONFIG}
    />,
    { routeEntries: ['/ai-chat/s-1'] },
  );
  return api;
}

const button = (name: string, within_: HTMLElement) =>
  within(within_).getByRole('button', { name });

describe('SessionView delegation actions', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/ai-chat/s-1?tab=chat');
    // A blocked popup: the browser goes to the page itself.
    jest.spyOn(window, 'open').mockReturnValue(null);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  describe('a draft', () => {
    it('is authorized with the current address to come back to, and the browser goes to the authorization URL', async () => {
      const authorizeDelegationDraft = jest.fn().mockResolvedValue({
        // A fragment is the only navigation that jsdom carries out.
        authorizationUrl: '#authorize-draft-1',
        state: 'state-1',
      });
      const rejectDelegationDraft = jest.fn();
      await open({
        listDelegationDrafts: jest.fn().mockResolvedValue([draft]),
        authorizeDelegationDraft,
        rejectDelegationDraft,
      });
      const card = await screen.findByTestId('delegation-plan-card');

      await userEvent.click(button('Authorize & start', card));

      await waitFor(() =>
        expect(window.location.hash).toBe('#authorize-draft-1'),
      );
      expect(authorizeDelegationDraft.mock.calls).toEqual([
        ['s-1', 'draft-1', { redirectAfter: '/ai-chat/s-1?tab=chat' }],
      ]);
      expect(rejectDelegationDraft).not.toHaveBeenCalled();
    });

    it('is read again in place when the sign-in popup reports back', async () => {
      jest.spyOn(window, 'open').mockReturnValue({ closed: false } as Window);
      const listDelegationDrafts = jest.fn().mockResolvedValue([draft]);
      await open({
        listDelegationDrafts,
        authorizeDelegationDraft: jest.fn().mockResolvedValue({
          authorizationUrl: 'https://idp.example/auth',
          state: 'state-1',
        }),
      });
      const card = await screen.findByTestId('delegation-plan-card');
      await userEvent.click(button('Authorize & start', card));
      listDelegationDrafts.mockResolvedValue([]);

      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: window.location.origin,
            data: {
              type: 'ai-chat-delegation-oauth-complete',
              sessionId: 's-1',
              status: 'ok',
            },
          }),
        );
      });

      await waitFor(() =>
        expect(screen.queryByTestId('delegation-plan-card')).toBeNull(),
      );
      expect(window.location.hash).toBe('');
    });

    it('explains a missing offline token that the sign-in popup reports', async () => {
      jest.spyOn(window, 'open').mockReturnValue({ closed: false } as Window);
      await open({
        listDelegationDrafts: jest.fn().mockResolvedValue([draft]),
        authorizeDelegationDraft: jest.fn().mockResolvedValue({
          authorizationUrl: 'https://idp.example/auth',
          state: 'state-1',
        }),
      });
      const card = await screen.findByTestId('delegation-plan-card');
      await userEvent.click(button('Authorize & start', card));

      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: window.location.origin,
            data: {
              type: 'ai-chat-delegation-oauth-complete',
              sessionId: 's-1',
              status: 'error',
              error: 'DELEGATION_OFFLINE_TOKEN_REQUIRED',
            },
          }),
        );
      });

      expect(
        await screen.findByText(/did not issue an offline token/),
      ).toBeInTheDocument();
    });

    it('stays, with the reason, when the authorization could not start', async () => {
      await open({
        listDelegationDrafts: jest.fn().mockResolvedValue([draft]),
        authorizeDelegationDraft: jest
          .fn()
          .mockRejectedValue(new Error('no offline access')),
      });
      const card = await screen.findByTestId('delegation-plan-card');

      await userEvent.click(button('Authorize & start', card));

      expect(await within(card).findByRole('alert')).toHaveTextContent(
        'no offline access',
      );
      expect(button('Authorize & start', card)).toBeEnabled();
      expect(window.location.hash).toBe('');
    });

    it('is rejected with Cancel, and leaves the conversation', async () => {
      const rejectDelegationDraft = jest.fn().mockResolvedValue(undefined);
      const authorizeDelegationDraft = jest.fn();
      await open({
        listDelegationDrafts: jest.fn().mockResolvedValue([draft]),
        authorizeDelegationDraft,
        rejectDelegationDraft,
      });

      await userEvent.click(
        button('Cancel', await screen.findByTestId('delegation-plan-card')),
      );

      await waitFor(() =>
        expect(screen.queryByTestId('delegation-plan-card')).toBeNull(),
      );
      expect(rejectDelegationDraft.mock.calls).toEqual([['s-1', 'draft-1']]);
      expect(authorizeDelegationDraft).not.toHaveBeenCalled();
    });

    it('stays, with the reason, when it could not be rejected', async () => {
      await open({
        listDelegationDrafts: jest.fn().mockResolvedValue([draft]),
        rejectDelegationDraft: jest
          .fn()
          .mockRejectedValue(new Error('draft is locked')),
      });
      const card = await screen.findByTestId('delegation-plan-card');

      await userEvent.click(button('Cancel', card));

      expect(await within(card).findByRole('alert')).toHaveTextContent(
        'draft is locked',
      );
    });
  });

  describe('a delegation', () => {
    it.each([
      ['Approve step', 'approve'],
      ['Reject step', 'reject'],
    ])(
      '%s sends the decision for the step, then shows the new state',
      async (name, decision) => {
        const approveDelegationStep = jest.fn().mockResolvedValue({});
        await open({
          listDelegations: jest
            .fn()
            .mockResolvedValueOnce([waitingForApproval])
            .mockResolvedValue([delegation()]),
          approveDelegationStep,
        });
        const item = await screen.findByTestId('delegation-item-d-1');
        expect(item).toHaveTextContent('Step awaiting approval: Deploy');

        await userEvent.click(button(name, item));

        await waitFor(() =>
          expect(item).not.toHaveTextContent('Step awaiting approval'),
        );
        expect(item).toHaveTextContent('Running');
        expect(approveDelegationStep.mock.calls).toEqual([
          ['s-1', 'd-1', { stepId: 'step-2', decision }],
        ]);
      },
    );

    it('takes a follow-up message, then clears the box', async () => {
      const appendDelegationMessage = jest.fn().mockResolvedValue({});
      const api = await open({
        listDelegations: jest.fn().mockResolvedValue([delegation()]),
        appendDelegationMessage,
      });
      const item = await screen.findByTestId('delegation-item-d-1');
      await openDelegations();
      const box = within(item).getByLabelText(
        'Send follow-up to delegation d-1',
      );

      await userEvent.type(box, '  also run the tests ');
      await userEvent.click(button('Send', item));

      await waitFor(() => expect(box).toHaveValue(''));
      expect(appendDelegationMessage.mock.calls).toEqual([
        ['s-1', 'd-1', { message: 'also run the tests' }],
      ]);
      // It goes to the delegation, not to the conversation.
      expect(api.sendMessage).not.toHaveBeenCalled();
    });

    it('stops with Stop, then shows the new state', async () => {
      const stopDelegation = jest.fn().mockResolvedValue({});
      await open({
        listDelegations: jest
          .fn()
          .mockResolvedValueOnce([delegation()])
          .mockResolvedValue([delegation({ status: 'stopped' })]),
        stopDelegation,
      });

      const item = await screen.findByTestId('delegation-item-d-1');
      await openDelegations();
      await userEvent.click(button('Stop', item));

      await waitFor(() =>
        expect(screen.queryByTestId('delegation-item-d-1')).toBeNull(),
      );
      expect(stopDelegation.mock.calls).toEqual([['s-1', 'd-1']]);
    });

    it.each([
      ['Approve step', 'approveDelegationStep'],
      ['Stop', 'stopDelegation'],
    ])(
      'says why when %s was refused, and can be tried again',
      async (name, method) => {
        await open({
          listDelegations: jest.fn().mockResolvedValue([waitingForApproval]),
          [method]: jest.fn().mockRejectedValue(new Error('worker is down')),
        });
        const item = await screen.findByTestId('delegation-item-d-1');

        await userEvent.click(button(name, item));

        expect(await screen.findByRole('alert')).toHaveTextContent(
          'worker is down',
        );
        expect(button(name, item)).toBeEnabled();
      },
    );

    it('reads the conversation again when its report was delivered', async () => {
      jest.useFakeTimers();
      const api = await open({
        listDelegations: jest
          .fn()
          .mockResolvedValueOnce([delegation()])
          .mockResolvedValue([
            delegation({
              status: 'completed',
              reportDeliveredAt: '2026-01-01T10:05:00.000Z',
            }),
          ]),
        getSession: jest.fn().mockResolvedValue(
          detail({
            items: items(user('hi'), answer('ok'), answer('Upgrade is done')),
          }),
        ),
      });
      await screen.findByTestId('delegation-item-d-1');
      expect(api.getSession).not.toHaveBeenCalled();

      await act(async () => {
        jest.advanceTimersByTime(5_000);
      });

      expect(await screen.findByText('Upgrade is done')).toBeInTheDocument();
      expect(api.getSession).toHaveBeenCalledTimes(1);
      expect(api.getSession).toHaveBeenCalledWith('s-1');
    });
  });

  it('explains a missing offline token that the address brings back', async () => {
    window.history.replaceState(
      null,
      '',
      '/ai-chat/s-1?delegationAuthError=DELEGATION_OFFLINE_TOKEN_REQUIRED',
    );
    await open({});

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('did not issue an offline token');
    expect(alert).not.toHaveTextContent('DELEGATION_OFFLINE_TOKEN_REQUIRED');
  });

  it('shows the authorization error that the address brings back', async () => {
    window.history.replaceState(
      null,
      '',
      '/ai-chat/s-1?delegationAuthError=access_denied',
    );
    await open({});

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Delegation authorization failed: access_denied',
    );
  });
});
