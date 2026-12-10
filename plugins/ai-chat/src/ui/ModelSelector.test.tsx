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

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderInTestApp } from '@backstage/test-utils';
import type { ChatInputConfig } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { detail, mockApi, streamResponse } from '../testData';
import { SessionView } from './SessionView';

function configWithModels(
  overrides: Partial<ChatInputConfig> = {},
): ChatInputConfig {
  return {
    images: {
      enabled: false,
      mediaTypes: ['image/png', 'image/jpeg'],
      maxPerMessage: 4,
      maxBytes: 5_242_880,
      maxBytesPerInput: 20_971_520,
      maxPendingPerSession: 12,
    },
    insertMaxPerRun: 5,
    queueMaxMessages: 5,
    references: { maxPerMessage: 5, maxTextLength: 4000 },
    context: { tokenBudget: 100_000 },
    defaultAgentId: 'default',
    models: [
      {
        id: 'default',
        title: 'Fast Default',
        images: false,
        reasoning: false,
        contextWindow: 64_000,
      },
      {
        id: 'reasoner',
        title: 'Deep Reasoner',
        images: true,
        reasoning: true,
        contextWindow: 200_000,
      },
    ],
    agentModels: {
      default: {
        defaultModelId: 'default',
        allowedModelIds: ['default', 'reasoner'],
      },
      single: {
        defaultModelId: 'default',
        allowedModelIds: ['default'],
      },
      remote: {
        defaultModelId: 'default',
        allowedModelIds: [],
        externalRuntime: true,
      },
    },
    ...overrides,
  };
}

describe('SessionView model and reasoning selector', () => {
  it('shows model selector for multi-model agents, toggles image attach and reasoning selector on switch, and sends selected parameters', async () => {
    const user = userEvent.setup();
    const api = mockApi();
    api.getInputConfig.mockResolvedValue(configWithModels());
    api.updateSession.mockImplementation(async (_id, patch) => ({
      ...detail().session,
      modelId: patch.modelId ?? undefined,
      reasoningEffort: patch.reasoningEffort ?? undefined,
    }));
    api.sendMessage.mockResolvedValue(
      streamResponse([
        { type: 'text-start', id: 't1' },
        { type: 'text-delta', id: 't1', delta: 'Done.' },
        { type: 'text-end', id: 't1' },
      ]),
    );

    await renderInTestApp(
      <SessionView api={api} detail={detail()} toolsets={[]} />,
      { routeEntries: ['/ai-chat/s-1'] },
    );

    const modelSelect = await screen.findByLabelText('Model');
    expect(modelSelect).toHaveValue('default');
    // Default model has reasoning: false and images: false
    expect(screen.queryByLabelText('Reasoning effort')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Attach' }),
    ).not.toBeInTheDocument();

    // Switch to the vision + reasoning model
    await user.selectOptions(modelSelect, 'reasoner');

    await waitFor(() =>
      expect(api.updateSession).toHaveBeenCalledWith('s-1', {
        modelId: 'reasoner',
      }),
    );

    // Reasoning selector and image attach button appear dynamically
    const reasoningSelect = await screen.findByLabelText('Reasoning effort');
    expect(reasoningSelect).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Attach' })).toBeInTheDocument();

    // Pick High reasoning effort and send a message
    await user.selectOptions(reasoningSelect, 'high');
    await waitFor(() =>
      expect(api.updateSession).toHaveBeenCalledWith('s-1', {
        reasoningEffort: 'high',
      }),
    );

    await user.type(
      screen.getByLabelText('Message'),
      'Explain this architecture',
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalled());
    expect(api.sendMessage.mock.calls[0][1]).toMatchObject({
      text: 'Explain this architecture',
      modelId: 'reasoner',
      reasoningEffort: 'high',
    });
  });

  it('hides both model and reasoning selectors when only one non-reasoning model is allowed', async () => {
    const api = mockApi();
    api.getInputConfig.mockResolvedValue(configWithModels());
    const d = detail();
    d.session.agentId = 'single';

    await renderInTestApp(<SessionView api={api} detail={d} toolsets={[]} />, {
      routeEntries: ['/ai-chat/s-1'],
    });

    await waitFor(() => expect(api.getInputConfig).toHaveBeenCalled());
    expect(screen.queryByLabelText('Model')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Reasoning effort')).not.toBeInTheDocument();
  });

  it('hides both selectors for external runtime agents', async () => {
    const api = mockApi();
    api.getInputConfig.mockResolvedValue(configWithModels());
    const d = detail();
    d.session.agentId = 'remote';

    await renderInTestApp(<SessionView api={api} detail={d} toolsets={[]} />, {
      routeEntries: ['/ai-chat/s-1'],
    });

    await waitFor(() => expect(api.getInputConfig).toHaveBeenCalled());
    expect(screen.queryByLabelText('Model')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Reasoning effort')).not.toBeInTheDocument();
  });
});
