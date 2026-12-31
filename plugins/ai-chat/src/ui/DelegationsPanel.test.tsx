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
import { buildWorkflowUiUrl, DelegationsPanel } from './DelegationsPanel';
import { TranslationProvider } from '../__testUtils__/translation';

function delegation(
  overrides: Partial<ChatDelegationSummary>,
): ChatDelegationSummary {
  return {
    id: 'del-1',
    sessionId: 'session-1',
    workflowId: 'delegation-del-1',
    runId: 'run-1',
    goal: 'Inspect service',
    status: 'running',
    approvalMode: 'manual',
    queuedForQuota: false,
    currentStepIndex: 0,
    totalSteps: 3,
    completedSteps: 1,
    failedSteps: 0,
    consecutiveFailures: 0,
    circuitBreakerTripped: false,
    usedTokens: 500,
    maxTotalTokens: 10000,
    toolCalls: 2,
    maxToolCalls: 20,
    executionMs: 1200,
    createdAt: '2026-06-15T10:00:00.000Z',
    updatedAt: '2026-06-15T10:01:00.000Z',
    ...overrides,
  };
}

describe('DelegationsPanel', () => {
  it('renders nothing when there are only completed or stopped delegations', () => {
    const { container } = render(
      <DelegationsPanel
        delegations={[
          delegation({ id: 'd1', status: 'completed' }),
          delegation({ id: 'd2', status: 'stopped' }),
          delegation({ id: 'd3', status: 'cancelled' }),
        ]}
        onStop={jest.fn()}
      />,
      { wrapper: TranslationProvider },
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders Temporal statuses, workflow UI link, step approval controls, follow-up message form, and Stop button', () => {
    const onApproveStep = jest.fn();
    const onAppendMessage = jest.fn();
    const onStop = jest.fn();

    render(
      <DelegationsPanel
        workflowUiBaseUrl="https://temporal.example/namespaces/default"
        delegations={[
          delegation({
            id: 'd-waiting',
            workflowId: 'delegation-d-waiting',
            runId: 'run-w1',
            goal: 'Deploy patch to staging',
            status: 'waiting_approval',
            workspaceId: 'ws-99',
            completedSteps: 1,
            totalSteps: 2,
            waitingForApproval: {
              stepId: 'step-2',
              title: 'Run canary workflow',
              entityRef: 'temporalworkflow:default/deploy-canary',
              dod: 'Canary healthy',
              input: { repo: 'octo/demo' },
              inputHash: 'hash-1',
              selfAdded: true,
              repo: 'acme/app',
              baseBranch: 'main',
              publishPr: true,
              prTitle: 'fix: config',
              requestedAt: '2026-06-15T10:01:00.000Z',
              expiresAt: '2026-06-16T10:01:00.000Z',
            },
          }),
          delegation({
            id: 'd-tripped',
            workflowId: 'delegation-d-tripped',
            goal: 'Mutating task',
            status: 'failed',
            circuitBreakerTripped: true,
            endReason: 'Circuit breaker threshold reached',
          }),
        ]}
        onApproveStep={onApproveStep}
        onAppendMessage={onAppendMessage}
        onStop={onStop}
      />,
      { wrapper: TranslationProvider },
    );

    expect(screen.getByText('Background delegations (2)')).toBeInTheDocument();
    expect(screen.getByText('Deploy patch to staging')).toBeInTheDocument();
    expect(screen.getByText('Waiting for approval')).toBeInTheDocument();
    expect(screen.getByText('Steps 1/2')).toBeInTheDocument();
    expect(screen.getByText('Workspace: ws-99')).toBeInTheDocument();
    expect(screen.getByText('Circuit breaker tripped')).toBeInTheDocument();
    expect(
      screen.getByText('Circuit breaker threshold reached'),
    ).toBeInTheDocument();

    const links = screen.getAllByRole('link', { name: 'View in Temporal UI' });
    expect(links[0]).toHaveAttribute(
      'href',
      'https://temporal.example/namespaces/default/workflows/delegation-d-waiting/run-w1',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Approve step' }));
    expect(onApproveStep).toHaveBeenCalledWith(
      'd-waiting',
      'step-2',
      'approve',
      'hash-1',
    );
    expect(screen.getByText(/"repo": "octo\/demo"/)).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(
      'Added by the agent after you confirmed the plan',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Reject step' }));
    expect(onApproveStep).toHaveBeenCalledWith(
      'd-waiting',
      'step-2',
      'reject',
      'hash-1',
    );

    const input = screen.getByLabelText(
      'Send follow-up to delegation d-waiting',
    );
    fireEvent.change(input, { target: { value: 'Also check latency' } });
    expect(screen.getByLabelText('Agent step target')).toHaveTextContent(
      'repoacme/appbaseBranchmainpublishPrtrueprTitlefix: config',
    );
    fireEvent.submit(input.closest('form')!);
    expect(onAppendMessage).toHaveBeenCalledWith(
      'd-waiting',
      'Also check latency',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(onStop).toHaveBeenCalledWith('d-waiting');
  });

  it('shows an unlimited budget', () => {
    render(
      <DelegationsPanel
        delegations={[
          delegation({
            maxTotalTokens: 'unlimited',
            maxToolCalls: 'unlimited',
          }),
        ]}
        onStop={jest.fn()}
      />,
      { wrapper: TranslationProvider },
    );
    expect(screen.getByText('Tokens: 500/unlimited')).toBeInTheDocument();
    expect(screen.getByText('Tool calls: 2/unlimited')).toBeInTheDocument();
  });

  it('shows the usage without the maximums when the plan has workflow steps', () => {
    const { rerender } = render(
      <DelegationsPanel delegations={[delegation({})]} onStop={jest.fn()} />,
      { wrapper: TranslationProvider },
    );
    expect(screen.getByText('Tokens: 500/10,000')).toBeInTheDocument();
    expect(screen.getByText('Tool calls: 2/20')).toBeInTheDocument();

    rerender(
      <DelegationsPanel
        delegations={[delegation({ hasWorkflowSteps: true })]}
        onStop={jest.fn()}
      />,
    );
    expect(screen.getByText('Tokens: 500')).toBeInTheDocument();
    expect(screen.getByText('Tool calls: 2')).toBeInTheDocument();
  });

  it('names the running step and lists the progress of the steps', () => {
    render(
      <DelegationsPanel
        workflowUiBaseUrl="/temporal/namespaces/{namespace}/workflows/{workflowId}"
        delegations={[
          delegation({
            currentStepIndex: 1,
            totalSteps: 2,
            workspaceId: 'ws-1',
            currentStep: {
              id: 'step-2',
              title: 'Deploy',
              entityRef: 'component:default/api',
            },
            steps: [
              { id: 'step-1', title: 'Read', status: 'completed' },
              { id: 'step-2', title: 'Deploy', status: 'running' },
            ],
          }),
        ]}
        onStop={jest.fn()}
      />,
      { wrapper: TranslationProvider },
    );
    fireEvent.click(
      screen.getByRole('button', { name: /Background delegations/ }),
    );
    expect(screen.getByText(/Step 2\/2/)).toHaveTextContent(
      'Step 2/2 · Deploy component:default/api',
    );
    expect(screen.getByText('Read — Completed')).toBeInTheDocument();
    expect(screen.getByText('Deploy — In progress')).toBeInTheDocument();
    expect(
      screen.getByText('Workspace: ws-1').closest('details'),
    ).not.toHaveAttribute('open');
    expect(screen.getByRole('link', { name: 'View workflow' })).toHaveAttribute(
      'href',
      '/temporal/namespaces/default/workflows/delegation-del-1',
    );
  });

  const childWaiting = delegation({
    status: 'waiting_approval',
    namespace: 'team',
    waitingForChildApproval: {
      workflowId: 'child-wf',
      runId: 'child-run',
      workflowType: 'codeAgentWorkflow',
      namespace: 'team',
    },
  });

  it.each([
    [
      'https://temporal.example/namespaces/team',
      'https://temporal.example/namespaces/team/workflows/child-wf/child-run',
    ],
    [
      '/temporal/namespaces/{namespace}/workflows/{workflowId}/runs/{runId}',
      '/temporal/namespaces/team/workflows/child-wf/runs/child-run',
    ],
  ])(
    'links to the child workflow that waits for approval (%s)',
    (workflowUiBaseUrl, href) => {
      render(
        <DelegationsPanel
          workflowUiBaseUrl={workflowUiBaseUrl}
          delegations={[childWaiting]}
          onApproveStep={jest.fn()}
          onStop={jest.fn()}
        />,
        { wrapper: TranslationProvider },
      );
      expect(screen.getByText('Waiting for approval')).toBeInTheDocument();
      expect(
        screen.getByTestId('delegation-child-approval-del-1'),
      ).toHaveTextContent('codeAgentWorkflow');
      expect(
        screen.getByRole('link', { name: 'Review & approve' }),
      ).toHaveAttribute('href', href);
      expect(
        screen.queryByRole('button', { name: 'Approve step' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Reject step' }),
      ).not.toBeInTheDocument();
    },
  );

  it('shows the child workflow id when there is no workflow UI URL', () => {
    render(
      <DelegationsPanel delegations={[childWaiting]} onStop={jest.fn()} />,
      { wrapper: TranslationProvider },
    );
    expect(
      screen.getByTestId('delegation-child-approval-del-1'),
    ).toHaveTextContent('child-wf');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('says that a delegation is queued for quota', () => {
    render(
      <DelegationsPanel
        delegations={[delegation({ status: 'queued', queuedForQuota: true })]}
        onStop={jest.fn()}
      />,
      { wrapper: TranslationProvider },
    );
    expect(screen.getByText('Queued for quota')).toBeInTheDocument();
    expect(screen.queryByText('Steps 1/3')).not.toBeInTheDocument();
  });
});

describe('DelegationsPanel, collapse and dismiss', () => {
  const toggle = () =>
    screen.getByRole('button', { name: /Background delegations/ });
  const dismissButton = () =>
    screen.queryByRole('button', { name: /Dismiss delegation/ });

  function renderPanel(...items: ChatDelegationSummary[]) {
    const view = render(
      <DelegationsPanel delegations={items} onStop={jest.fn()} />,
      { wrapper: TranslationProvider },
    );
    return {
      ...view,
      refresh: (...next: ChatDelegationSummary[]) =>
        view.rerender(
          <DelegationsPanel delegations={next} onStop={jest.fn()} />,
        ),
    };
  }

  beforeEach(() => {
    window.localStorage.clear();
  });

  it.each(['queued', 'running'] as const)(
    'is one summary line with a spinner for a %s delegation',
    status => {
      const onAppendMessage = jest.fn();
      render(
        <DelegationsPanel
          delegations={[delegation({ status })]}
          onAppendMessage={onAppendMessage}
          onStop={jest.fn()}
        />,
        { wrapper: TranslationProvider },
      );
      expect(toggle()).toHaveAttribute('aria-expanded', 'false');
      expect(toggle()).toHaveTextContent(
        status === 'queued' ? '1 Queued' : '1 Running',
      );
      expect(screen.getByTestId('delegations-spinner')).toBeInTheDocument();
      expect(screen.getByText('Inspect service')).not.toBeVisible();

      fireEvent.click(toggle());
      expect(screen.getByText('Inspect service')).toBeVisible();
      const input = screen.getByRole('textbox', {
        name: /Send follow-up/,
      });
      fireEvent.change(input, { target: { value: 'more' } });
      fireEvent.submit(input.closest('form')!);
      expect(onAppendMessage).toHaveBeenCalledWith('del-1', 'more');

      fireEvent.click(toggle());
      expect(screen.getByText('Inspect service')).not.toBeVisible();
    },
  );

  it.each(['failed', 'timed_out', 'expired'] as const)(
    'starts closed when all delegations are over (%s)',
    status => {
      renderPanel(delegation({ status }));
      expect(toggle()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByText('Inspect service')).not.toBeVisible();
    },
  );

  it('opens only when a delegation starts to wait for the user', () => {
    const failed = delegation({ id: 'd1', status: 'failed' });
    const { refresh } = renderPanel(failed);

    refresh(failed, delegation({ id: 'd2' }));
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');

    refresh(failed, delegation({ id: 'd2', status: 'waiting_approval' }));
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(toggle());
    refresh(
      failed,
      delegation({
        id: 'd2',
        status: 'waiting_approval',
        waitingForChildApproval: { workflowId: 'child-wf' },
      }),
    );
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
  });

  it('keeps the choice when a refresh brings the same waiting delegation', () => {
    const waiting = delegation({ status: 'waiting_approval' });
    const { refresh } = renderPanel(waiting);
    fireEvent.click(toggle());
    refresh({ ...waiting, usedTokens: 900 });
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
  });

  it('dismisses a delegation that is over, then hides the panel', () => {
    const { container } = renderPanel(
      delegation({ id: 'd1', goal: 'First', status: 'failed' }),
      delegation({
        id: 'd2',
        goal: 'Second',
        status: 'completed',
        circuitBreakerTripped: true,
      }),
    );
    fireEvent.click(toggle());

    fireEvent.click(
      screen.getByRole('button', { name: 'Dismiss delegation: First' }),
    );
    expect(screen.queryByText('First')).not.toBeInTheDocument();
    expect(toggle()).toHaveTextContent('Background delegations (1)');

    fireEvent.click(
      screen.getByRole('button', { name: 'Dismiss delegation: Second' }),
    );
    expect(container).toBeEmptyDOMElement();
  });

  const dismiss = (goal: string) => {
    fireEvent.click(toggle());
    fireEvent.click(
      screen.getByRole('button', { name: `Dismiss delegation: ${goal}` }),
    );
  };

  it('keeps a dismissed delegation hidden after a remount', () => {
    const failed = delegation({ status: 'failed' });
    const { unmount } = renderPanel(failed);
    dismiss('Inspect service');
    unmount();

    const { container } = renderPanel(failed);
    expect(container).toBeEmptyDOMElement();
  });

  it('keeps the newest 200 dismissed delegations', () => {
    const stored = Array.from({ length: 200 }, (_, index) => `old-${index}`);
    window.localStorage.setItem(
      'ai-chat:dismissed-delegations',
      JSON.stringify(stored),
    );
    renderPanel(delegation({ status: 'failed' }));
    dismiss('Inspect service');

    expect(
      JSON.parse(window.localStorage.getItem('ai-chat:dismissed-delegations')!),
    ).toEqual([...stored.slice(1), 'del-1']);
  });

  it('still dismisses when the storage throws', () => {
    const fail = () => {
      throw new Error('denied');
    };
    const get = jest
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(fail);
    const set = jest
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(fail);
    try {
      const { container } = renderPanel(delegation({ status: 'failed' }));
      dismiss('Inspect service');
      expect(container).toBeEmptyDOMElement();
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });

  it.each(['queued', 'running', 'waiting_approval'] as const)(
    'has no dismiss button for a delegation that goes on (%s)',
    status => {
      renderPanel(delegation({ status }));
      expect(dismissButton()).not.toBeInTheDocument();
    },
  );
});

describe('buildWorkflowUiUrl', () => {
  const template =
    '/temporal/namespaces/{namespace}/workflows/{workflowId}/runs/{runId}';

  it('adds the Temporal Web UI path to a base URL', () => {
    expect(
      buildWorkflowUiUrl('https://temporal.example/namespaces/default/', {
        workflowId: 'wf 1',
        runId: 'run-1',
      }),
    ).toBe(
      'https://temporal.example/namespaces/default/workflows/wf%201/run-1',
    );
  });

  it('fills a template and cuts the run when there is none', () => {
    expect(
      buildWorkflowUiUrl(template, {
        workflowId: 'wf-1',
        runId: 'run-1',
        namespace: 'team',
      }),
    ).toBe('/temporal/namespaces/team/workflows/wf-1/runs/run-1');
    expect(buildWorkflowUiUrl(template, { workflowId: 'wf-1' })).toBe(
      '/temporal/namespaces/default/workflows/wf-1',
    );
  });

  it.each([
    '//evil.com',
    ['javascript', 'alert({workflowId})'].join(':'),
    'data:text/html,x',
  ])('gives no link for %s', value => {
    expect(buildWorkflowUiUrl(value, { workflowId: 'wf-1' })).toBeUndefined();
  });
});
