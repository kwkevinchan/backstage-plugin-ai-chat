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

import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import type {
  BackgroundTaskItem,
  BackgroundTaskList,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { aiChatPanelApiRef } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { aiChatApiRef } from '../api';
import { ACTIVE_SESSION_STORAGE_KEY } from '../application/panelStore';
import { createAiChatPanelStore } from '../application/panelStore';
import { mockApi } from '../testData';
import { AiChatPanel } from './AiChatPanel';
import { renderPage, where } from './__testUtils__/chatPage';

const at = '2026-01-01T00:00:00.000Z';

const base = {
  sessionId: 's-9',
  sessionTitle: 'Outage follow-up',
  createdAt: at,
  updatedAt: at,
  elapsedMs: 125_000,
};

const delegation = {
  id: 'del-1',
  sessionId: 's-9',
  workflowId: 'wf-1',
  goal: 'Inspect cluster',
  status: 'running' as const,
  approvalMode: 'manual' as const,
  queuedForQuota: false,
  currentStep: { id: 'b', title: 'Read logs' },
  steps: [
    { id: 'a', title: 'Plan', status: 'completed' as const },
    { id: 'b', title: 'Read logs', status: 'running' as const },
  ],
  currentStepIndex: 1,
  totalSteps: 2,
  completedSteps: 1,
  failedSteps: 0,
  consecutiveFailures: 0,
  circuitBreakerTripped: false,
  usedTokens: 0,
  maxTotalTokens: 1000,
  toolCalls: 0,
  maxToolCalls: 5,
  executionMs: 0,
  createdAt: at,
  updatedAt: at,
};

const items: BackgroundTaskItem[] = [
  {
    ...base,
    kind: 'delegation',
    id: 'del-wait',
    title: 'Restart service',
    status: 'waiting_approval',
    delegation: {
      ...delegation,
      id: 'del-wait',
      status: 'waiting_approval',
      waitingForApproval: {
        stepId: 'b',
        title: 'Restart the pod',
        dod: 'Pod is ready',
        input: { pod: 'web-1' },
        inputHash: 'hash-1',
        selfAdded: true,
        repo: 'acme/app',
        baseBranch: 'main',
        requestedAt: at,
        expiresAt: at,
      },
    },
  },
  {
    ...base,
    kind: 'delegation_draft',
    id: 'draft-1',
    title: 'Audit access',
    status: 'pending_confirm',
    draft: {
      id: 'draft-1',
      rootSessionId: 's-9',
      status: 'awaiting_confirm',
      plan: {
        goal: 'Audit access',
        steps: [{ id: 'a', title: 'Audit', dod: 'Done', kind: 'agent' }],
        allowedTools: [],
        directWriteTools: [],
        budget: {
          maxTotalTokens: 1,
          maxToolCalls: 1,
          maxSteps: 1,
          maxWallClockSeconds: 1,
        },
        ttlSeconds: 60,
      },
      planHash: 'h',
      expiresAt: at,
      createdAt: at,
      updatedAt: at,
    },
  },
  {
    ...base,
    kind: 'delegation',
    id: 'del-1',
    title: 'Inspect cluster',
    status: 'running',
    delegation,
  },
  {
    ...base,
    kind: 'async_task',
    id: 'task-1',
    title: 'Investigation',
    status: 'running',
    asyncTask: {
      version: 1,
      kind: 'ai-chat.async-task',
      sourceId: 'demo',
      sessionId: 's-9',
      taskId: 'task-1',
      status: 'working',
      summary: 'Halfway there',
      detailUrl: 'https://tasks.example/task-1',
      reauthRequired: true,
    },
  },
];

const list: BackgroundTaskList = {
  counts: {
    pendingConfirm: 1,
    running: 2,
    waitingApproval: 1,
    totalAttention: 4,
  },
  items,
};

function taskApi() {
  return mockApi({
    getInputConfig: jest.fn().mockResolvedValue({
      images: { enabled: false, types: [], maxBytes: 0, maxPerMessage: 0 },
      insertMaxPerRun: 5,
      queueMaxMessages: 5,
      references: { maxPerMessage: 5 },
      tokenExchange: { enabled: true },
      delegation: {
        enabled: true,
        workflowUiBaseUrl: 'https://temporal.example/namespaces/default',
      },
    }),
    listBackgroundTasks: jest.fn().mockResolvedValue(list),
    authorizeDelegationDraft: jest.fn().mockResolvedValue({
      authorizationUrl: 'https://kc.example/auth',
      state: 's',
    }),
    rejectDelegationDraft: jest.fn().mockResolvedValue(undefined),
    approveDelegationStep: jest.fn().mockResolvedValue({}),
    stopDelegation: jest.fn().mockResolvedValue({}),
    getAsyncTask: jest.fn().mockResolvedValue({}),
    reauthAsyncTask: jest.fn().mockResolvedValue(undefined),
  });
}

/** Opens the view from the sidebar. */
async function openView() {
  await userEvent.click(
    await screen.findByRole('button', { name: /Background tasks/ }),
  );
  return screen.findByRole('dialog', { name: 'Background tasks' });
}

const row = (id: string) => within(screen.getByTestId(`background-task-${id}`));

beforeEach(() => {
  window.sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
});

describe('BackgroundTasksDialog', () => {
  it('shows the badge, filters by status, links the workflow and goes to the conversation', async () => {
    const api = taskApi();
    await renderPage(api, '/ai-chat');
    const badge = await screen.findByTestId('background-tasks-badge');
    expect(badge).toHaveTextContent('4');
    expect(badge).toHaveAttribute('data-attention', 'true');

    await openView();
    expect(await screen.findByText('Restart service')).toBeInTheDocument();
    expect(row('del-1').getByText(/Step 2\/2 · Read logs/)).toBeInTheDocument();
    expect(row('del-1').getByText('2m 5s')).toBeInTheDocument();
    expect(
      row('del-1').getByRole('link', { name: 'View in Temporal UI' }),
    ).toHaveAttribute(
      'href',
      'https://temporal.example/namespaces/default/workflows/wf-1',
    );
    expect(row('task-1').getByText('Halfway there')).toBeInTheDocument();
    expect(
      row('task-1').getByRole('link', { name: 'Open details' }),
    ).toHaveAttribute('href', 'https://tasks.example/task-1');

    await userEvent.click(screen.getByRole('tab', { name: 'Failed' }));
    await waitFor(() =>
      expect(api.listBackgroundTasks).toHaveBeenCalledWith({
        status: 'failed',
        limit: 100,
      }),
    );

    // The selected tab again keeps the list.
    expect(await screen.findByText('Restart service')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Failed' }));
    expect(screen.getByText('Restart service')).toBeInTheDocument();

    await userEvent.click(
      (
        await screen.findAllByRole('button', { name: 'Outage follow-up' })
      )[0],
    );
    expect(where()).toBe('/ai-chat/s-9');
    expect(
      screen.queryByRole('dialog', { name: 'Background tasks' }),
    ).toBeNull();
  });

  it('acts on a task through the routes of its conversation', async () => {
    const api = taskApi();
    const popup = { closed: false } as Window;
    const open = jest.spyOn(window, 'open').mockReturnValue(popup);
    await renderPage(api, '/ai-chat');
    await openView();
    await screen.findByText('Restart service');

    await userEvent.click(
      row('del-wait').getByRole('button', { name: 'Approve step' }),
    );
    expect(api.approveDelegationStep).toHaveBeenCalledWith('s-9', 'del-wait', {
      stepId: 'b',
      decision: 'approve',
      inputHash: 'hash-1',
    });
    expect(row('del-wait').getByRole('note')).toHaveTextContent(
      'Added by the agent after you confirmed the plan',
    );
    expect(row('del-wait').getByText(/"pod": "web-1"/)).toBeInTheDocument();
    expect(
      row('del-wait').getByLabelText('Agent step target'),
    ).toHaveTextContent('repoacme/appbaseBranchmain');
    await userEvent.click(row('del-1').getByRole('button', { name: 'Stop' }));
    expect(api.stopDelegation).toHaveBeenCalledWith('s-9', 'del-1');
    await userEvent.click(
      row('task-1').getByRole('button', { name: 'Refresh' }),
    );
    expect(api.getAsyncTask).toHaveBeenCalledWith('s-9', 'task-1');
    await userEvent.click(
      row('task-1').getByRole('button', { name: 'Re-authenticate' }),
    );
    expect(api.reauthAsyncTask).toHaveBeenCalledWith('s-9', 'task-1');
    await userEvent.click(
      row('draft-1').getByRole('button', { name: 'Discard' }),
    );
    expect(api.rejectDelegationDraft).toHaveBeenCalledWith('s-9', 'draft-1');

    await userEvent.click(
      row('draft-1').getByRole('button', { name: 'Authorize & start' }),
    );
    expect(open).toHaveBeenCalledWith(
      'https://kc.example/auth',
      'ai-chat-delegation-oauth',
      expect.any(String),
    );
    // The popup tells the page when the sign-in ended: the list is read again.
    const reads = jest.mocked(api.listBackgroundTasks!).mock.calls.length;
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: window.location.origin,
          data: { type: 'ai-chat-delegation-oauth-complete', status: 'ok' },
        }),
      );
    });
    await waitFor(() =>
      expect(
        jest.mocked(api.listBackgroundTasks!).mock.calls.length,
      ).toBeGreaterThan(reads),
    );
    open.mockRestore();
  });

  it('links to the child workflow that waits for approval and can stop', async () => {
    const api = taskApi();
    (api.listBackgroundTasks as jest.Mock).mockResolvedValue({
      ...list,
      items: [
        {
          ...base,
          kind: 'delegation',
          id: 'del-child',
          title: 'Fix the bug',
          status: 'waiting_approval',
          delegation: {
            ...delegation,
            id: 'del-child',
            status: 'waiting_approval',
            waitingForChildApproval: {
              workflowId: 'child-wf',
              runId: 'child-run',
              workflowType: 'codeAgentWorkflow',
            },
          },
        },
      ],
    });
    await renderPage(api, '/ai-chat');
    await openView();
    await screen.findByText('Fix the bug');

    expect(
      row('del-child').getByRole('link', { name: 'Review & approve' }),
    ).toHaveAttribute(
      'href',
      'https://temporal.example/namespaces/default/workflows/child-wf/child-run',
    );
    expect(
      row('del-child').queryByRole('button', { name: 'Approve step' }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      row('del-child').getByRole('button', { name: 'Stop' }),
    );
    expect(api.stopDelegation).toHaveBeenCalledWith('s-9', 'del-child');
  });

  it('closes on Escape without leaving fullscreen', async () => {
    await renderPage(taskApi(), '/ai-chat');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Enter fullscreen' }),
    );
    await openView();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(
      screen.queryByRole('dialog', { name: 'Background tasks' }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Exit fullscreen' }),
    ).toBeInTheDocument();
  });

  it('has no entry without delegations, async tasks or records', async () => {
    const api = mockApi({
      listBackgroundTasks: jest.fn().mockResolvedValue({
        counts: {
          pendingConfirm: 0,
          running: 0,
          waitingApproval: 0,
          totalAttention: 0,
        },
        items: [],
      }),
    });
    await renderPage(api, '/ai-chat');
    await waitFor(() => expect(api.listBackgroundTasks).toHaveBeenCalled());
    expect(
      screen.queryByRole('button', { name: /Background tasks/ }),
    ).toBeNull();
  });

  it('opens from the side panel and keeps the panel on Escape', async () => {
    const panelApi = createAiChatPanelStore();
    await renderInTestApp(
      <TestApiProvider
        apis={[
          [aiChatApiRef, taskApi()],
          [aiChatPanelApiRef, panelApi],
        ]}
      >
        <AiChatPanel />
      </TestApiProvider>,
      { routeEntries: ['/catalog'] },
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /AI chat/ }),
    );
    const dialog = await openView();
    fireEvent.keyDown(within(dialog).getByRole('tab', { name: 'All' }), {
      key: 'Escape',
    });
    expect(
      screen.queryByRole('dialog', { name: 'Background tasks' }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Close AI chat' }),
    ).toBeInTheDocument();
  });
});
