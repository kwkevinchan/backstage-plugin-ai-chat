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
import { renderInTestApp } from '@backstage/test-utils';
import {
  answer,
  detail,
  items,
  mockApi,
  streamResponse,
  user,
} from '../testData';
import { SessionView } from './SessionView';

describe('SessionView delegation polling', () => {
  const delegationConfig = {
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
    references: {
      maxPerMessage: 5,
      maxTextLength: 4000,
    },
    allowAutoApproveTasks: false,
    delegation: { enabled: true, offlineAuthEnabled: true },
  };

  function summary(
    status:
      | 'queued'
      | 'running'
      | 'waiting_approval'
      | 'completed'
      | 'failed'
      | 'stopped',
    extra: Record<string, unknown> = {},
  ) {
    return {
      id: `d-${status}`,
      sessionId: 's-1',
      workflowId: `wf-${status}`,
      goal: `Delegation ${status}`,
      status,
      approvalMode: 'manual' as const,
      queuedForQuota: false,
      currentStepIndex: 0,
      totalSteps: 1,
      completedSteps: 0,
      failedSteps: 0,
      consecutiveFailures: 0,
      circuitBreakerTripped: false,
      usedTokens: 0,
      maxTotalTokens: 1000,
      toolCalls: 0,
      maxToolCalls: 10,
      executionMs: 0,
      createdAt: '2026-12-21T00:00:00.000Z',
      updatedAt: '2026-12-21T00:00:00.000Z',
      ...extra,
    };
  }

  afterEach(() => {
    jest.useRealTimers();
  });

  it('does not poll queued or waiting_approval delegations', async () => {
    jest.useFakeTimers();
    const api = mockApi({
      listDelegationDrafts: jest.fn().mockResolvedValue([]),
      listDelegations: jest
        .fn()
        .mockResolvedValue([summary('queued'), summary('waiting_approval')]),
    });

    await renderInTestApp(
      <SessionView
        api={api}
        detail={detail({ items: items(user('hi'), answer('ok')) })}
        toolsets={[]}
        inputConfig={delegationConfig}
      />,
      { routeEntries: ['/ai-chat/s-1'] },
    );

    await waitFor(() => expect(api.listDelegations).toHaveBeenCalledTimes(1));
    jest.advanceTimersByTime(30_000);
    await Promise.resolve();
    expect(api.listDelegations).toHaveBeenCalledTimes(1);
  });

  it('polls a delegation that waits for a child approval', async () => {
    jest.useFakeTimers();
    const api = mockApi({
      listDelegationDrafts: jest.fn().mockResolvedValue([]),
      listDelegations: jest.fn().mockResolvedValue([
        summary('waiting_approval', {
          waitingForChildApproval: { workflowId: 'child-wf' },
        }),
      ]),
    });

    await renderInTestApp(
      <SessionView
        api={api}
        detail={detail({ items: items(user('hi'), answer('ok')) })}
        toolsets={[]}
        inputConfig={delegationConfig}
      />,
      { routeEntries: ['/ai-chat/s-1'] },
    );

    await waitFor(() => expect(api.listDelegations).toHaveBeenCalledTimes(1));
    jest.advanceTimersByTime(5_000);
    await waitFor(() => expect(api.listDelegations).toHaveBeenCalledTimes(2));
  });

  it('polls running delegations every 5s and pauses while hidden', async () => {
    jest.useFakeTimers();
    let visibility: DocumentVisibilityState = 'visible';
    const original = Object.getOwnPropertyDescriptor(
      document,
      'visibilityState',
    );
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    try {
      const api = mockApi({
        listDelegationDrafts: jest.fn().mockResolvedValue([]),
        listDelegations: jest.fn().mockResolvedValue([summary('running')]),
      });

      await renderInTestApp(
        <SessionView
          api={api}
          detail={detail({ items: items(user('hi'), answer('ok')) })}
          toolsets={[]}
          inputConfig={delegationConfig}
        />,
        { routeEntries: ['/ai-chat/s-1'] },
      );

      await waitFor(() => expect(api.listDelegations).toHaveBeenCalledTimes(1));

      jest.advanceTimersByTime(4_999);
      await Promise.resolve();
      expect(api.listDelegations).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(1);
      await waitFor(() => expect(api.listDelegations).toHaveBeenCalledTimes(2));

      // Hiding the tab clears the interval and stops polling.
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      jest.advanceTimersByTime(15_000);
      await Promise.resolve();
      expect(api.listDelegations).toHaveBeenCalledTimes(2);

      // Showing the tab refreshes immediately and resumes the 5s interval.
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await waitFor(() => expect(api.listDelegations).toHaveBeenCalledTimes(3));

      jest.advanceTimersByTime(5_000);
      await waitFor(() => expect(api.listDelegations).toHaveBeenCalledTimes(4));
    } finally {
      if (original) {
        Object.defineProperty(document, 'visibilityState', original);
      } else {
        delete (document as { visibilityState?: DocumentVisibilityState })
          .visibilityState;
      }
    }
  });

  function draftFixture(id = 'draft-1') {
    return {
      id,
      sessionId: 's-1',
      status: 'draft' as const,
      createdAt: '2026-12-24T00:00:00.000Z',
      expiresAt: '2026-12-24T00:30:00.000Z',
      plan: {
        goal: 'Inspect repository and open PR',
        steps: [
          {
            id: 'step-1',
            title: 'Inspect code',
            dod: 'Findings written',
            kind: 'agent' as const,
            role: 'researcher' as const,
          },
        ],
        allowedTools: [],
        directWriteTools: [],
        budget: {
          maxTotalTokens: 500_000,
          maxToolCalls: 40,
          maxSteps: 10,
          maxWallClockSeconds: 7200,
        },
      },
    };
  }

  it('shows the confirmation card when drafts are loaded after a run finishes', async () => {
    const draft = draftFixture();
    const listDelegationDrafts = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValue([draft]);
    const api = mockApi({
      listDelegationDrafts,
      listDelegations: jest.fn().mockResolvedValue([]),
      sendMessage: jest
        .fn()
        .mockResolvedValue(
          streamResponse([
            { type: 'start', messageId: 'run_r-2' },
            { type: 'start-step' },
            { type: 'text-start', id: 't' },
            { type: 'text-delta', id: 't', delta: 'Review the card below.' },
            { type: 'text-end', id: 't' },
            { type: 'finish-step' },
            { type: 'finish', finishReason: 'stop' },
          ]),
        ),
    });

    await renderInTestApp(
      <SessionView
        api={api}
        detail={detail({ items: items(user('hi'), answer('ok')) })}
        toolsets={[]}
        inputConfig={delegationConfig}
      />,
      { routeEntries: ['/ai-chat/s-1'] },
    );

    await waitFor(() => expect(listDelegationDrafts).toHaveBeenCalledTimes(1));
    expect(
      screen.queryByTestId('delegation-plan-card'),
    ).not.toBeInTheDocument();

    await userEvent.type(
      screen.getByLabelText('Message'),
      'run in background{Enter}',
    );
    expect(
      await screen.findByText('Review the card below.'),
    ).toBeInTheDocument();

    const card = await screen.findByTestId('delegation-plan-card');
    expect(card).toHaveTextContent('Inspect repository and open PR');
  });

  it('shows an error with Retry when loading drafts fails and renders the card after Retry succeeds', async () => {
    const draft = draftFixture('draft-retry');
    const listDelegationDrafts = jest
      .fn()
      .mockRejectedValueOnce(new Error('backend temporarily unavailable'))
      .mockResolvedValueOnce([draft]);
    const api = mockApi({
      listDelegationDrafts,
      listDelegations: jest.fn().mockResolvedValue([]),
    });

    await renderInTestApp(
      <SessionView
        api={api}
        detail={detail({ items: items(user('hi'), answer('ok')) })}
        toolsets={[]}
        inputConfig={delegationConfig}
      />,
      { routeEntries: ['/ai-chat/s-1'] },
    );

    const errorBanner = await screen.findByTestId('delegation-drafts-error');
    expect(errorBanner).toHaveTextContent('backend temporarily unavailable');
    expect(
      screen.queryByTestId('delegation-plan-card'),
    ).not.toBeInTheDocument();

    await userEvent.click(
      within(errorBanner).getByRole('button', { name: 'Retry' }),
    );

    const card = await screen.findByTestId('delegation-plan-card');
    expect(card).toHaveTextContent('Inspect repository and open PR');
    expect(
      screen.queryByTestId('delegation-drafts-error'),
    ).not.toBeInTheDocument();
  });

  it('still shows the confirmation card when listDelegations fails while listDelegationDrafts succeeds', async () => {
    const draft = draftFixture('draft-partial');
    const api = mockApi({
      listDelegationDrafts: jest.fn().mockResolvedValue([draft]),
      listDelegations: jest.fn().mockRejectedValue(new Error('temporal down')),
    });

    await renderInTestApp(
      <SessionView
        api={api}
        detail={detail({ items: items(user('hi'), answer('ok')) })}
        toolsets={[]}
        inputConfig={delegationConfig}
      />,
      { routeEntries: ['/ai-chat/s-1'] },
    );

    const card = await screen.findByTestId('delegation-plan-card');
    expect(card).toHaveTextContent('Inspect repository and open PR');
    expect(
      screen.queryByTestId('delegation-drafts-error'),
    ).not.toBeInTheDocument();
  });

  it('retries GET /input-config once after an initial failure so delegation drafts still load', async () => {
    jest.useFakeTimers();
    const draft = draftFixture('draft-after-config-retry');
    const getInputConfig = jest
      .fn()
      .mockRejectedValueOnce(new Error('transient 502'))
      .mockResolvedValueOnce(delegationConfig);
    const listDelegationDrafts = jest.fn().mockResolvedValue([draft]);
    const api = mockApi({
      getInputConfig,
      listDelegationDrafts,
      listDelegations: jest.fn().mockResolvedValue([]),
    });

    await renderInTestApp(
      <SessionView
        api={api}
        detail={detail({ items: items(user('hi'), answer('ok')) })}
        toolsets={[]}
      />,
      { routeEntries: ['/ai-chat/s-1'] },
    );

    await waitFor(() => expect(getInputConfig).toHaveBeenCalledTimes(1));
    expect(listDelegationDrafts).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1_500);

    await waitFor(() => expect(getInputConfig).toHaveBeenCalledTimes(2));
    const card = await screen.findByTestId('delegation-plan-card');
    expect(card).toHaveTextContent('Inspect repository and open PR');
  });
});
