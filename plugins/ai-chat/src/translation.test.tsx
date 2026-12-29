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
import { ResponseError } from '@backstage/errors';
import { renderInTestApp } from '@backstage/frontend-test-utils';
import type { ChatDelegationSummary } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toToolCall } from './adapters/assistantUi/toThreadMessage';
import type { ToolPart } from './domain/types';
import { jsonResponse } from './testData';
import { DelegationsPanel } from './ui/DelegationsPanel';
import { DirectStart } from './ui/DirectStart';
import { QuickPrompts } from './ui/QuickPrompts';
import { ToolCallDetails, type ToolCallProps } from './ui/ToolCallDetails';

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

function renderInChinese(element: JSX.Element) {
  return renderInTestApp(<Suspense fallback={null}>{element}</Suspense>, {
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
  });
}

const panelOf = (shown: Partial<ChatDelegationSummary>) => (
  <DelegationsPanel
    delegations={[{ ...delegation, ...shown }]}
    onStop={jest.fn()}
  />
);

/** Starts a task that the backend refuses with this error. */
async function startRefused(error: {
  message: string;
  code: string;
  params?: object;
}) {
  const refused = await ResponseError.fromResponse(
    jsonResponse(
      { error: { name: 'Refused', ...error }, response: { statusCode: 429 } },
      429,
    ),
  );
  renderInChinese(
    <DirectStart
      sources={[
        { sourceId: 'coding', title: 'Start coding task', inputSchema: {} },
      ]}
      onStart={jest.fn().mockRejectedValue(refused)}
    />,
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Start coding task' }),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Start' }));
}

const failedCall = (toolMetadata: { code: string; params?: object }) => (
  <ToolCallDetails
    call={
      toToolCall({
        type: 'tool-demo:read',
        toolCallId: 'c1',
        input: {},
        state: 'output-error',
        errorText: 'The tool did not answer within 30 seconds.',
        toolMetadata,
      } as unknown as ToolPart) as unknown as ToolCallProps
    }
  />
);

describe('in an app in zh-TW', () => {
  it('shows a sentence of the chat in Chinese', async () => {
    renderInChinese(
      panelOf({
        waitingForApproval: {
          stepId: 'step-2',
          title: 'Run canary workflow',
          requestedAt: '2026-06-15T10:01:00.000Z',
          expiresAt: '2026-06-16T10:01:00.000Z',
        },
      }),
    );

    expect(
      await screen.findByText('等待核准的步驟：Run canary workflow'),
    ).toBeInTheDocument();
  });

  it('shows why a delegation ended in Chinese', async () => {
    renderInChinese(
      panelOf({ status: 'failed', endReason: 'token_budget_exceeded' }),
    );

    expect(
      await screen.findByText('委派已用完 token 額度。'),
    ).toBeInTheDocument();
  });

  it('shows an error of the backend in Chinese', async () => {
    await startRefused({
      message: 'You have 3 runs going on. Wait for one to end, or stop one.',
      code: 'TOO_MANY_ACTIVE_RUNS',
      params: { limit: 3 },
    });

    expect(
      await screen.findByText(
        '你有 3 個執行正在進行。請等其中一個結束，或停止一個。',
      ),
    ).toBeInTheDocument();
  });

  it('shows the message of an error whose code it does not know', async () => {
    await startRefused({
      message: 'Something new is refused',
      code: 'FROM_A_NEWER_BACKEND',
    });

    expect(
      await screen.findByText('Something new is refused'),
    ).toBeInTheDocument();
  });

  it('shows the result of a failed tool call in Chinese', async () => {
    renderInChinese(
      failedCall({ code: 'tool_timeout', params: { seconds: 30 } }),
    );

    expect(
      await screen.findByText('工具沒有在 30 秒內回應。'),
    ).toBeInTheDocument();
  });

  it('shows the text of a failed tool call whose code it does not know', async () => {
    renderInChinese(failedCall({ code: 'from_a_newer_backend' }));

    expect(
      await screen.findByText('The tool did not answer within 30 seconds.'),
    ).toBeInTheDocument();
  });

  it('shows a starter card in Chinese and sends its Chinese prompt', async () => {
    const onSelect = jest.fn();
    renderInChinese(
      <QuickPrompts
        prompts={[
          {
            title: 'Check service health',
            description: 'Look at alerts and recent deploys',
            prompt: 'Check the health of my services',
            translations: {
              'zh-TW': {
                title: '檢查服務狀態',
                description: '看告警和最近的部署',
                prompt: '檢查我的服務狀態',
              },
            },
          },
          {
            title: 'Find an owner',
            description: 'Ask who owns a component',
            prompt: 'Who owns it?',
          },
        ]}
        onSelect={onSelect}
      />,
    );

    await userEvent.click(
      await screen.findByRole('button', { name: /檢查服務狀態/ }),
    );

    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: '檢查我的服務狀態' }),
    );
    expect(
      screen.getByRole('button', { name: /Find an owner/ }),
    ).toBeInTheDocument();
  });
});
