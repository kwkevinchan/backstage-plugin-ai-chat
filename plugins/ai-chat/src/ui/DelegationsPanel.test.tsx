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
import type { ChatDelegationSummary } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { DelegationsPanel } from './DelegationsPanel';

function chain(
  overrides: Partial<ChatDelegationSummary>,
): ChatDelegationSummary {
  return {
    chainId: 'chain-1',
    rootSessionId: 'session-1',
    status: 'active',
    useCase: 'subagent',
    approvalMode: 'manual',
    usedTotalTokens: 100,
    maxTotalTokens: 5000,
    usedToolCalls: 2,
    maxToolCalls: 20,
    usedSteps: 1,
    maxSteps: 5,
    blockedCallsCount: 0,
    circuitBreakerLimit: 3,
    expiresAt: '2026-06-15T12:00:00.000Z',
    createdAt: '2026-06-15T10:00:00.000Z',
    updatedAt: '2026-06-15T10:01:00.000Z',
    ...overrides,
  };
}

describe('DelegationsPanel', () => {
  it('renders nothing when there are only completed or cancelled chains', () => {
    const { container } = render(
      <DelegationsPanel
        chains={[
          chain({ chainId: 'c1', status: 'completed' }),
          chain({ chainId: 'c2', status: 'cancelled' }),
        ]}
        onStop={jest.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders active, queued, queued_expired, auth-expired, and tripped chains with actions', () => {
    const onStop = jest.fn();
    const onOpenSubSession = jest.fn();

    render(
      <DelegationsPanel
        chains={[
          chain({
            chainId: 'c-active',
            goal: 'Inspect deploy logs',
            childSessionId: 'sub-1',
            usedSteps: 2,
            maxSteps: 6,
          }),
          chain({
            chainId: 'c-queued',
            goal: 'Draft PR',
            status: 'queued',
            queuedAheadCount: 2,
          }),
          chain({
            chainId: 'c-qexp',
            goal: 'Old queued task',
            status: 'expired',
            endReason: 'queued_expired',
          }),
          chain({
            chainId: 'c-auth',
            goal: 'Renewal check',
            status: 'expired',
            endReason: 'renewal_failed',
          }),
          chain({
            chainId: 'c-tripped',
            goal: 'Mutating task',
            status: 'tripped',
            unexecutedSteps: [
              { id: 's2', title: 'Update chart', dod: 'Chart updated' },
            ],
          }),
        ]}
        onStop={onStop}
        onOpenSubSession={onOpenSubSession}
      />,
    );

    expect(screen.getByText('Background delegations (5)')).toBeInTheDocument();
    expect(screen.getByText('Inspect deploy logs')).toBeInTheDocument();
    expect(screen.getByText('Step 2/6')).toBeInTheDocument();
    expect(screen.getByText('Queued (2 ahead)')).toBeInTheDocument();
    expect(
      screen.getByText('Queued delegation expired before starting.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Delegation stopped because authorization expired (renewal_failed).',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Circuit breaker tripped')).toBeInTheDocument();
    expect(
      screen.getByText('Update chart (DoD: Chart updated)'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'View sub-session' }));
    expect(onOpenSubSession).toHaveBeenCalledWith('sub-1');

    const stopButtons = screen.getAllByRole('button', { name: 'Stop' });
    expect(stopButtons).toHaveLength(2);
    fireEvent.click(stopButtons[0]);
    expect(onStop).toHaveBeenCalledWith('c-active');
    fireEvent.click(stopButtons[1]);
    expect(onStop).toHaveBeenCalledWith('c-queued');
  });
});
