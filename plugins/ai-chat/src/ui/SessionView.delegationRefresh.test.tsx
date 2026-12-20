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

import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderInTestApp } from '@backstage/test-utils';
import type {
  ChatDelegationSummary,
  ChatInputConfig,
  DelegationDraft,
  DelegationPendingAction,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { DELEGATION_LIVE_REFRESH_MS } from '../application/useDelegationLiveRefresh';
import { detail, mockApi, session } from '../testData';
import { SessionView } from './SessionView';

const inputConfig: ChatInputConfig = {
  images: {
    enabled: false,
    mediaTypes: ['image/png'],
    maxPerMessage: 4,
    maxBytes: 5 * 1024 * 1024,
    maxBytesPerInput: 20 * 1024 * 1024,
    maxPendingPerSession: 12,
  },
  insertMaxPerRun: 5,
  queueMaxMessages: 5,
  references: { maxPerMessage: 5, maxTextLength: 4000 },
  delegation: { enabled: true },
};

function chain(
  overrides: Partial<ChatDelegationSummary> = {},
): ChatDelegationSummary {
  return {
    chainId: 'chain-1',
    rootSessionId: 's-1',
    goal: 'Inspect logs',
    status: 'active',
    useCase: 'subagent',
    approvalMode: 'manual',
    usedTotalTokens: 10,
    maxTotalTokens: 1000,
    usedToolCalls: 0,
    maxToolCalls: 10,
    usedSteps: 0,
    maxSteps: 4,
    blockedCallsCount: 0,
    circuitBreakerLimit: 3,
    expiresAt: '2026-06-16T12:00:00.000Z',
    createdAt: '2026-06-15T10:00:00.000Z',
    updatedAt: '2026-06-15T10:00:00.000Z',
    ...overrides,
  };
}

function pendingAction(
  overrides: Partial<DelegationPendingAction> = {},
): DelegationPendingAction {
  return {
    id: 'pa-1',
    chainId: 'chain-1',
    delegationId: 'del-1',
    rootSessionId: 's-1',
    sourceSessionId: 's-child',
    sourceRunId: 'run-child',
    callId: 'call-1',
    toolId: 'github:create-pr',
    input: { title: 'Fix typo' },
    reason: 'out_of_plan',
    status: 'pending',
    expiresAt: '2026-06-16T12:00:00.000Z',
    createdAt: '2026-06-15T10:00:00.000Z',
    updatedAt: '2026-06-15T10:00:00.000Z',
    ...overrides,
  };
}

function draft(rootSessionId = 's-1'): DelegationDraft {
  return {
    id: 'draft-1',
    rootSessionId,
    status: 'awaiting_confirm',
    plan: {
      goal: 'Draft a rollout plan',
      steps: [{ id: 'step-1', title: 'Check logs', dod: 'Logs checked' }],
      allowedTools: ['github:list-prs'],
      directWriteTools: [],
      budget: {
        maxTotalTokens: 1000,
        maxToolCalls: 5,
        maxSteps: 3,
        maxWallClockSeconds: 600,
      },
      ttlSeconds: 3600,
    },
    planHash: 'hash',
    expiresAt: '2026-06-16T12:00:00.000Z',
    createdAt: '2026-06-15T10:00:00.000Z',
    updatedAt: '2026-06-15T10:00:00.000Z',
  };
}

function mockDocumentHidden() {
  let hidden = false;
  let previous: PropertyDescriptor | undefined;
  let installed = false;
  return {
    install() {
      if (installed) return;
      previous = Object.getOwnPropertyDescriptor(document, 'hidden');
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => hidden,
      });
      installed = true;
    },
    set(next: boolean) {
      hidden = next;
    },
    restore() {
      if (!installed) return;
      if (previous) {
        Object.defineProperty(document, 'hidden', previous);
      } else {
        delete (document as { hidden?: boolean }).hidden;
      }
      installed = false;
    },
  };
}

function callsFor(fn: jest.Mock, sessionId: string): number {
  return fn.mock.calls.filter(call => call[0] === sessionId).length;
}

describe('SessionView delegation live refresh', () => {
  const visibility = mockDocumentHidden();

  beforeAll(() => {
    visibility.install();
  });

  beforeEach(() => {
    jest.useFakeTimers({
      doNotFake: [
        'nextTick',
        'setImmediate',
        'queueMicrotask',
        'setTimeout',
        'clearTimeout',
        'Date',
        'performance',
      ],
    });
    visibility.set(false);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  afterAll(() => {
    visibility.restore();
  });

  function delegationApi(options?: {
    drafts?: DelegationDraft[];
    actions?: DelegationPendingAction[];
    chains?: ChatDelegationSummary[];
  }) {
    const listDelegationDrafts = jest
      .fn()
      .mockResolvedValue(options?.drafts ?? []);
    const listDelegationPendingActions = jest
      .fn()
      .mockResolvedValue(options?.actions ?? []);
    const listDelegations = jest.fn().mockResolvedValue(options?.chains ?? []);
    const api = mockApi({
      listDelegationDrafts,
      listDelegationPendingActions,
      listDelegations,
    });
    return {
      api,
      listDelegationDrafts,
      listDelegationPendingActions,
      listDelegations,
    };
  }

  async function renderSession(
    api: ReturnType<typeof mockApi>,
    sessionId = 's-1',
  ) {
    return renderInTestApp(
      <SessionView
        api={api}
        detail={detail({ session: { ...session, id: sessionId } })}
        toolsets={[]}
        inputConfig={inputConfig}
      />,
      { routeEntries: [`/ai-chat/${sessionId}`] },
    );
  }

  it('shows a background pending action after one poll while the main run is idle, then stops', async () => {
    const lists = delegationApi({
      chains: [chain({ status: 'reporting', goal: 'Write the report' })],
    });
    await renderSession(lists.api);

    // Idle composer: Enter sends. A running main conversation would not.
    expect(
      await screen.findByPlaceholderText(/Enter sends/),
    ).toBeInTheDocument();
    expect(await screen.findByText('Reporting')).toBeInTheDocument();
    expect(
      screen.queryByTestId('delegation-pending-actions-panel'),
    ).not.toBeInTheDocument();

    const baseline = {
      drafts: lists.listDelegationDrafts.mock.calls.length,
      actions: lists.listDelegationPendingActions.mock.calls.length,
      chains: lists.listDelegations.mock.calls.length,
    };
    expect(baseline.chains).toBeGreaterThan(0);

    lists.listDelegationPendingActions.mockResolvedValue([
      pendingAction({ toolId: 'github:create-pr' }),
    ]);
    lists.listDelegations.mockResolvedValue([
      chain({ status: 'completed', goal: 'Write the report' }),
    ]);

    await act(async () => {
      jest.advanceTimersByTime(DELEGATION_LIVE_REFRESH_MS);
    });

    expect(
      await screen.findByTestId('delegation-pending-actions-panel'),
    ).toBeInTheDocument();
    expect(screen.getByText('github:create-pr')).toBeInTheDocument();
    expect(
      screen.getByText(/Pending actions \(1 waiting\)/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Reporting')).not.toBeInTheDocument();

    expect(lists.listDelegationDrafts).toHaveBeenCalledTimes(
      baseline.drafts + 1,
    );
    expect(lists.listDelegationPendingActions).toHaveBeenCalledTimes(
      baseline.actions + 1,
    );
    expect(lists.listDelegations).toHaveBeenCalledTimes(baseline.chains + 1);
    expect(lists.listDelegationPendingActions).toHaveBeenLastCalledWith('s-1', {
      status: 'pending',
    });

    const afterPoll = {
      drafts: lists.listDelegationDrafts.mock.calls.length,
      actions: lists.listDelegationPendingActions.mock.calls.length,
      chains: lists.listDelegations.mock.calls.length,
    };
    await act(async () => {
      jest.advanceTimersByTime(DELEGATION_LIVE_REFRESH_MS * 6);
    });
    expect(lists.listDelegationDrafts).toHaveBeenCalledTimes(afterPoll.drafts);
    expect(lists.listDelegationPendingActions).toHaveBeenCalledTimes(
      afterPoll.actions,
    );
    expect(lists.listDelegations).toHaveBeenCalledTimes(afterPoll.chains);
  });

  async function expectNoFurtherDelegationReads(
    lists: ReturnType<typeof delegationApi>,
  ) {
    await waitFor(() =>
      expect(lists.listDelegations).toHaveBeenCalledWith('s-1'),
    );
    const baseline = {
      drafts: lists.listDelegationDrafts.mock.calls.length,
      actions: lists.listDelegationPendingActions.mock.calls.length,
      chains: lists.listDelegations.mock.calls.length,
    };
    await act(async () => {
      jest.advanceTimersByTime(DELEGATION_LIVE_REFRESH_MS * 8);
    });
    expect(lists.listDelegationDrafts).toHaveBeenCalledTimes(baseline.drafts);
    expect(lists.listDelegationPendingActions).toHaveBeenCalledTimes(
      baseline.actions,
    );
    expect(lists.listDelegations).toHaveBeenCalledTimes(baseline.chains);
  }

  it('does not poll when every chain is completed or cancelled', async () => {
    const lists = delegationApi({
      chains: [
        chain({ status: 'completed' }),
        chain({ chainId: 'c-2', status: 'cancelled' }),
      ],
    });
    await renderSession(lists.api);
    await expectNoFurtherDelegationReads(lists);
  });

  it('does not poll when the session has no chains', async () => {
    const lists = delegationApi();
    await renderSession(lists.api);
    await expectNoFurtherDelegationReads(lists);
  });

  it('does not poll when only a draft is waiting', async () => {
    const lists = delegationApi({ drafts: [draft()] });
    await renderSession(lists.api);
    expect(await screen.findByText('Draft a rollout plan')).toBeInTheDocument();
    await expectNoFurtherDelegationReads(lists);
  });

  it('pauses while the document is hidden and refreshes when it is visible again', async () => {
    const lists = delegationApi({
      chains: [chain({ status: 'active', goal: 'Keep watching' })],
    });
    await renderSession(lists.api);
    expect(await screen.findByText('Keep watching')).toBeInTheDocument();
    const baseline = lists.listDelegations.mock.calls.length;

    visibility.set(true);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      jest.advanceTimersByTime(DELEGATION_LIVE_REFRESH_MS * 4);
    });
    expect(lists.listDelegations).toHaveBeenCalledTimes(baseline);
    expect(lists.listDelegationDrafts).toHaveBeenCalledTimes(baseline);
    expect(lists.listDelegationPendingActions).toHaveBeenCalledTimes(baseline);

    visibility.set(false);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() =>
      expect(lists.listDelegations).toHaveBeenCalledTimes(baseline + 1),
    );
    expect(lists.listDelegationDrafts).toHaveBeenCalledTimes(baseline + 1);
    expect(lists.listDelegationPendingActions).toHaveBeenCalledTimes(
      baseline + 1,
    );

    await act(async () => {
      jest.advanceTimersByTime(DELEGATION_LIVE_REFRESH_MS);
    });
    await waitFor(() =>
      expect(lists.listDelegations).toHaveBeenCalledTimes(baseline + 2),
    );
  });

  it('clears the poll timer and the visibility listener on unmount', async () => {
    const lists = delegationApi({
      chains: [chain({ status: 'queued', goal: 'Waiting to start' })],
    });
    const before = jest.getTimerCount();
    const rendered = await renderSession(lists.api);
    expect(await screen.findByText('Waiting to start')).toBeInTheDocument();
    expect(jest.getTimerCount()).toBeGreaterThan(before);

    const removeSpy = jest.spyOn(document, 'removeEventListener');
    rendered.unmount();
    expect(jest.getTimerCount()).toBe(before);
    expect(removeSpy).toHaveBeenCalledWith(
      'visibilitychange',
      expect.any(Function),
    );
    removeSpy.mockRestore();

    const calls = lists.listDelegations.mock.calls.length;
    await act(async () => {
      jest.advanceTimersByTime(DELEGATION_LIVE_REFRESH_MS * 4);
    });
    expect(lists.listDelegations).toHaveBeenCalledTimes(calls);
  });

  it('ignores an in-flight refresh from the previous session and does not poll it', async () => {
    let releaseOldPoll: () => void = () => {};
    let phase: 'initial' | 'poll' = 'initial';
    const listDelegationDrafts = jest.fn(async () => [] as DelegationDraft[]);
    const listDelegationPendingActions = jest.fn(
      async (id: string): Promise<DelegationPendingAction[]> => {
        if (id === 's-2') {
          return [pendingAction({ id: 'pa-fresh', toolId: 'catalog:refresh' })];
        }
        if (phase === 'poll') {
          return [
            pendingAction({ id: 'pa-stale', toolId: 'github:stale-tool' }),
          ];
        }
        return [];
      },
    );
    const listDelegations = jest.fn(
      async (id: string): Promise<ChatDelegationSummary[]> => {
        if (id === 's-2') {
          return [
            chain({
              chainId: 'c-2',
              rootSessionId: 's-2',
              status: 'completed',
              goal: 'Second session',
            }),
          ];
        }
        if (phase === 'poll') {
          return new Promise(resolve => {
            releaseOldPoll = () =>
              resolve([
                chain({ status: 'active', goal: 'STALE SESSION DATA' }),
              ]);
          });
        }
        return [chain({ status: 'active', goal: 'First session' })];
      },
    );
    const api = mockApi({
      listDelegationDrafts,
      listDelegationPendingActions,
      listDelegations,
    });

    const rendered = await renderSession(api, 's-1');
    expect(await screen.findByText('First session')).toBeInTheDocument();
    const oldCalls = callsFor(listDelegations, 's-1');

    phase = 'poll';
    await act(async () => {
      jest.advanceTimersByTime(DELEGATION_LIVE_REFRESH_MS);
    });
    expect(callsFor(listDelegations, 's-1')).toBe(oldCalls + 1);

    const removeSpy = jest.spyOn(document, 'removeEventListener');
    await act(async () => {
      rendered.rerender(
        <SessionView
          api={api}
          detail={detail({ session: { ...session, id: 's-2' } })}
          toolsets={[]}
          inputConfig={inputConfig}
        />,
      );
    });

    expect(await screen.findByText('catalog:refresh')).toBeInTheDocument();
    expect(removeSpy).toHaveBeenCalledWith(
      'visibilitychange',
      expect.any(Function),
    );

    await act(async () => {
      releaseOldPoll();
    });
    expect(screen.queryByText('github:stale-tool')).not.toBeInTheDocument();
    expect(screen.queryByText('STALE SESSION DATA')).not.toBeInTheDocument();
    expect(screen.getByText('catalog:refresh')).toBeInTheDocument();

    const oldAfterSwitch = callsFor(listDelegations, 's-1');
    const oldActions = callsFor(listDelegationPendingActions, 's-1');
    const oldDrafts = callsFor(listDelegationDrafts, 's-1');
    await act(async () => {
      jest.advanceTimersByTime(DELEGATION_LIVE_REFRESH_MS * 5);
    });
    expect(callsFor(listDelegations, 's-1')).toBe(oldAfterSwitch);
    expect(callsFor(listDelegationPendingActions, 's-1')).toBe(oldActions);
    expect(callsFor(listDelegationDrafts, 's-1')).toBe(oldDrafts);
    removeSpy.mockRestore();
  });

  it('starts polling after confirm returns an in-progress chain', async () => {
    const plan = draft().plan;
    const lists = delegationApi({ drafts: [draft()] });
    const confirmDelegationDraft = jest.fn(async () => {
      lists.listDelegationDrafts.mockResolvedValue([]);
      lists.listDelegations.mockResolvedValue([
        chain({ status: 'queued', goal: 'Started goal', queuedAheadCount: 1 }),
      ]);
      return {
        draft: { ...draft(), status: 'confirmed' as const },
        chainId: 'chain-1',
        delegationId: 'del-1',
        plan,
        status: 'queued' as const,
        queuedAheadCount: 1,
      };
    });
    lists.api.confirmDelegationDraft = confirmDelegationDraft;

    await renderSession(lists.api);
    expect(await screen.findByText('Draft a rollout plan')).toBeInTheDocument();
    const beforeConfirm = lists.listDelegations.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Confirm & start' }));
    expect(await screen.findByText('Started goal')).toBeInTheDocument();
    expect(lists.listDelegations.mock.calls.length).toBeGreaterThan(
      beforeConfirm,
    );
    const afterConfirm = {
      drafts: lists.listDelegationDrafts.mock.calls.length,
      actions: lists.listDelegationPendingActions.mock.calls.length,
      chains: lists.listDelegations.mock.calls.length,
    };

    await act(async () => {
      jest.advanceTimersByTime(DELEGATION_LIVE_REFRESH_MS);
    });
    await waitFor(() =>
      expect(lists.listDelegations).toHaveBeenCalledTimes(
        afterConfirm.chains + 1,
      ),
    );
    expect(lists.listDelegationDrafts).toHaveBeenCalledTimes(
      afterConfirm.drafts + 1,
    );
    expect(lists.listDelegationPendingActions).toHaveBeenCalledTimes(
      afterConfirm.actions + 1,
    );
  });
});
