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
import type { DelegationDraft } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { DelegationPlanCard } from './DelegationPlanCard';
import { TranslationProvider } from '../__testUtils__/translation';

const sampleDraft: DelegationDraft = {
  id: 'draft-1',
  rootSessionId: 'session-1',
  status: 'awaiting_confirm',
  planHash: 'abc123',
  expiresAt: '2026-06-15T12:00:00.000Z',
  createdAt: '2026-06-15T10:00:00.000Z',
  updatedAt: '2026-06-15T10:00:00.000Z',
  plan: {
    goal: 'Check failing service and comment on Jira ticket',
    brief: {
      instructions: 'Inspect dev-api health and leave a concise comment',
      skills: ['triage'],
    },
    steps: [
      {
        id: 'step-1',
        title: 'Inspect catalog entity',
        dod: 'Owner and annotations retrieved',
        kind: 'agent',
        role: 'researcher',
        entityRef: 'component:default/dev-api',
      },
      {
        id: 'step-2',
        title: 'Post status update',
        dod: 'Comment visible on ticket',
        kind: 'agent',
        role: 'coder',
        requiresApproval: true,
      },
    ],
    allowedTools: ['catalog:get-entity', 'jira:add-comment'],
    directWriteTools: ['jira:add-comment'],
    denyEntities: ['component:default/prod-*'],
    budget: {
      maxTotalTokens: 15000,
      maxToolCalls: 8,
      maxSteps: 4,
      maxWallClockSeconds: 1800,
    },
    ttlSeconds: 3600,
    expiresAt: '2026-06-15T11:00:00.000Z',
  },
};

describe('DelegationPlanCard', () => {
  it('displays goal, workspace, brief, step metadata, denyEntities, write warning, budget, and triggers confirm/cancel', () => {
    const onConfirm = jest.fn();
    const onReject = jest.fn();

    render(
      <DelegationPlanCard
        draft={sampleDraft}
        onConfirm={onConfirm}
        onReject={onReject}
      />,
      { wrapper: TranslationProvider },
    );

    expect(
      screen.getByText('Check failing service and comment on Jira ticket'),
    ).toBeInTheDocument();
    expect(screen.getByText('New workspace')).toBeInTheDocument();
    expect(
      screen.getByText('Inspect dev-api health and leave a concise comment'),
    ).toBeInTheDocument();
    expect(screen.getByText('Inspect catalog entity')).toBeInTheDocument();
    expect(screen.getByText('component:default/dev-api')).toBeInTheDocument();
    expect(screen.getByText('Requires approval')).toBeInTheDocument();
    expect(screen.getByText('component:default/prod-*')).toBeInTheDocument();
    expect(screen.getByText('catalog:get-entity')).toBeInTheDocument();

    const warning = screen.getByTestId('delegation-direct-writes-warning');
    expect(warning).toHaveAttribute('role', 'alert');
    expect(warning).toHaveTextContent('jira:add-comment');
    expect(warning).toHaveTextContent(/without asking again/i);

    expect(screen.getByText('30m')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Authorize & start' }));
    expect(onConfirm).toHaveBeenCalledWith('draft-1');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onReject).toHaveBeenCalledWith('draft-1');
  });

  it('omits the write warning for read-only researcher plans', () => {
    const readOnlyDraft: DelegationDraft = {
      ...sampleDraft,
      plan: {
        ...sampleDraft.plan,
        workspaceId: 'ws-42',
        steps: [
          {
            id: 'step-1',
            title: 'Inspect catalog entity',
            dod: 'Owner and annotations retrieved',
            kind: 'agent',
            role: 'researcher',
          },
        ],
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
      },
    };

    render(
      <DelegationPlanCard
        draft={readOnlyDraft}
        onConfirm={jest.fn()}
        onReject={jest.fn()}
      />,
      { wrapper: TranslationProvider },
    );

    expect(screen.getByText('ws-42')).toBeInTheDocument();
    expect(
      screen.queryByTestId('delegation-direct-writes-warning'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Authorize & start' }),
    ).toBeInTheDocument();
  });

  it('shows what each step runs with, with the full text of a long field', () => {
    const spec = `Add a retry button.\n${'Keep the current layout. '.repeat(
      40,
    )}The end.`;
    render(
      <DelegationPlanCard
        draft={{
          ...sampleDraft,
          plan: {
            ...sampleDraft.plan,
            steps: [
              {
                id: 'step-1',
                title: 'Look at the code',
                dod: 'Files listed',
                kind: 'agent',
                role: 'researcher',
                repo: 'example/web',
                baseBranch: 'develop',
                instructions: 'List the files of the retry flow.',
              },
              {
                id: 'step-3',
                title: 'Add the button',
                dod: 'Button added',
                kind: 'agent',
                role: 'coder',
                repo: 'example/web',
                baseBranch: 'develop',
                publishPr: true,
                prTitle: 'Add a retry button',
              },
              {
                id: 'step-2',
                title: 'Open a pull request',
                dod: 'Pull request open',
                kind: 'workflow',
                entityRef: 'temporalworkflow:default/code-change',
                // Not sent to a workflow, so not shown.
                instructions: 'Ignored text',
                input: {
                  repo: 'example/api',
                  baseBranch: 'main',
                  spec,
                  workspace: { scratch: false },
                },
              },
            ],
          },
        }}
        onConfirm={jest.fn()}
        onReject={jest.fn()}
      />,
      { wrapper: TranslationProvider },
    );

    const [agent, published] = screen.getAllByLabelText('Agent instructions');
    expect(published).toHaveTextContent('publishPrtrue');
    expect(published).toHaveTextContent('prTitleAdd a retry button');
    expect(agent).not.toHaveTextContent('publishPr');
    expect(agent).toHaveTextContent('List the files of the retry flow.');
    expect(agent).toHaveTextContent('example/web');
    expect(agent).toHaveTextContent('develop');
    const workflow = screen.getByLabelText('Workflow input');
    expect(workflow).toHaveTextContent('example/api');
    expect(workflow).toHaveTextContent('main');
    expect(workflow).toHaveTextContent('"scratch": false');
    expect(screen.getByLabelText('spec').textContent).toBe(spec);
    expect(screen.queryByText('Ignored text')).not.toBeInTheDocument();
    expect(
      screen.getByText(/limits apply to agent steps only/),
    ).toBeInTheDocument();
  });
});
