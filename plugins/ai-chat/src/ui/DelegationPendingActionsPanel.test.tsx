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

import { render, screen, fireEvent } from '@testing-library/react';
import type { DelegationPendingAction } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { DelegationPendingActionsPanel } from './DelegationPendingActionsPanel';

const actions: DelegationPendingAction[] = [
  {
    id: 'pa-1',
    chainId: 'chain-1',
    delegationId: 'del-1',
    rootSessionId: 'session-1',
    sourceSessionId: 'session-1',
    sourceRunId: 'run-1',
    callId: 'call-1',
    toolId: 'github:create-pr',
    input: { title: 'Fix typo' },
    reason: 'out_of_plan',
    status: 'pending',
    expiresAt: '2026-06-16T10:00:00.000Z',
    createdAt: '2026-06-15T10:00:00.000Z',
    updatedAt: '2026-06-15T10:00:00.000Z',
  },
  {
    id: 'pa-2',
    chainId: 'chain-1',
    delegationId: 'del-1',
    rootSessionId: 'session-1',
    sourceSessionId: 'sub-1',
    sourceRunId: 'run-2',
    callId: 'call-2',
    toolId: 'jira:add-comment',
    input: { ticket: 'PROJ-1', body: 'Done' },
    reason: 'circuit_breaker_tripped',
    status: 'executed',
    resultStatus: 'ok',
    resultSummary: { id: 'comment-9' },
    expiresAt: '2026-06-16T10:00:00.000Z',
    createdAt: '2026-06-15T10:00:00.000Z',
    updatedAt: '2026-06-15T10:05:00.000Z',
  },
];

describe('DelegationPendingActionsPanel', () => {
  it('renders nothing when there are no actions', () => {
    const { container } = render(
      <DelegationPendingActionsPanel
        actions={[]}
        onApprove={jest.fn()}
        onReject={jest.fn()}
        onApproveAll={jest.fn()}
        onRejectAll={jest.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows pending count, reason labels, tool input JSON, and triggers single & bulk actions', () => {
    const onApprove = jest.fn();
    const onReject = jest.fn();
    const onApproveAll = jest.fn();
    const onRejectAll = jest.fn();

    render(
      <DelegationPendingActionsPanel
        actions={actions}
        onApprove={onApprove}
        onReject={onReject}
        onApproveAll={onApproveAll}
        onRejectAll={onRejectAll}
      />,
    );

    expect(screen.getByText('Pending actions (1 waiting)')).toBeInTheDocument();
    expect(screen.getByText('github:create-pr')).toBeInTheDocument();
    expect(screen.getByText('Outside approved plan')).toBeInTheDocument();
    expect(
      screen.getByText('Queued when circuit breaker tripped'),
    ).toBeInTheDocument();
    expect(screen.getByText('executed (ok)')).toBeInTheDocument();
    expect(screen.getByText(/"Fix typo"/)).toBeInTheDocument();
    expect(screen.getByText(/"comment-9"/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Approve & run' }));
    expect(onApprove).toHaveBeenCalledWith('pa-1');

    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(onReject).toHaveBeenCalledWith('pa-1');

    fireEvent.click(screen.getByRole('button', { name: 'Approve all' }));
    expect(onApproveAll).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Reject all' }));
    expect(onRejectAll).toHaveBeenCalledTimes(1);
  });
});
