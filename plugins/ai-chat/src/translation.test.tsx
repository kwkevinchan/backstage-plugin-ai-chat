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

import { Suspense } from 'react';
import { renderInTestApp } from '@backstage/frontend-test-utils';
import type { ChatDelegationSummary } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { screen } from '@testing-library/react';
import { DelegationsPanel } from './ui/DelegationsPanel';

const delegation: ChatDelegationSummary = {
  id: 'del-1',
  sessionId: 's-1',
  workflowId: 'delegation-del-1',
  runId: 'run-1',
  goal: 'Inspect service',
  status: 'waiting_approval',
  approvalMode: 'manual',
  queuedForQuota: false,
  currentStepIndex: 1,
  totalSteps: 2,
  completedSteps: 1,
  failedSteps: 0,
  consecutiveFailures: 0,
  circuitBreakerTripped: false,
  usedTokens: 500,
  maxTotalTokens: 10_000,
  toolCalls: 2,
  maxToolCalls: 20,
  executionMs: 1200,
  createdAt: '2026-06-15T10:00:00.000Z',
  updatedAt: '2026-06-15T10:01:00.000Z',
};

function renderInChinese(shown: Partial<ChatDelegationSummary>) {
  return renderInTestApp(
    <Suspense fallback={null}>
      <DelegationsPanel
        delegations={[{ ...delegation, ...shown }]}
        onStop={jest.fn()}
      />
    </Suspense>,
    {
      config: {
        app: {
          baseUrl: 'http://localhost:3000',
          extensions: [
            {
              'api:app/app-language': {
                config: {
                  availableLanguages: ['en', 'zh-TW'],
                  defaultLanguage: 'zh-TW',
                },
              },
            },
          ],
        },
        backend: { baseUrl: 'http://localhost:7007' },
      },
    },
  );
}

describe('in an app in zh-TW', () => {
  it('shows a sentence of the chat in Chinese', async () => {
    renderInChinese({
      waitingForApproval: {
        stepId: 'step-2',
        title: 'Run canary workflow',
        requestedAt: '2026-06-15T10:01:00.000Z',
        expiresAt: '2026-06-16T10:01:00.000Z',
      },
    });

    expect(
      await screen.findByText('等待核准的步驟：Run canary workflow'),
    ).toBeInTheDocument();
  });

  it('shows why a delegation ended in Chinese', async () => {
    renderInChinese({ status: 'failed', endReason: 'token_budget_exceeded' });

    expect(
      await screen.findByText('委派已用完 token 額度。'),
    ).toBeInTheDocument();
  });
});
