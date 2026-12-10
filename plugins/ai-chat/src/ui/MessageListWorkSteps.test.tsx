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

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChatUiMessage } from '../domain/types';
import { renderThread, ThreadHarness } from './__testUtils__/renderThread';

function toolPart(
  toolCallId: string,
  toolId: string,
  extra: Record<string, unknown>,
) {
  return {
    type: `tool-${toolId}`,
    toolCallId,
    input: { query: toolCallId },
    ...extra,
  } as never;
}

const multiStepDone: ChatUiMessage = {
  id: 'run_1',
  role: 'assistant',
  parts: [
    { type: 'reasoning', text: 'First check catalog, then check workflows.' },
    { type: 'text', text: 'Let me check the catalog first...' },
    toolPart('c1', 'catalog:query', {
      state: 'output-available',
      output: { items: ['payments'] },
    }),
    { type: 'text', text: 'Got it, now checking Temporal...' },
    toolPart('c2', 'temporal:list', {
      state: 'output-available',
      output: { workflows: 2 },
    }),
    { type: 'text', text: 'Final summary: payments has 2 healthy workflows.' },
  ],
};

describe('MessageList collapsible work steps', () => {
  it('auto-collapses completed multi-step work and lets the user expand and collapse it', async () => {
    renderThread([multiStepDone]);

    // Final answer stays visible in the main conversation.
    expect(
      screen.getByText('Final summary: payments has 2 healthy workflows.'),
    ).toBeInTheDocument();

    const toggle = screen.getByRole('button', {
      name: 'Worked for 2 tool calls',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByText('Let me check the catalog first...'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Got it, now checking Temporal...'),
    ).not.toBeInTheDocument();

    // Expanding reveals reasoning, transitional prose, and tool call cards.
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(
      screen.getByText('Let me check the catalog first...'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Got it, now checking Temporal...'),
    ).toBeInTheDocument();
    expect(screen.getByText('Reasoning')).toBeInTheDocument();
    expect(screen.getByText('catalog:query')).toBeInTheDocument();
    expect(screen.getByText('temporal:list')).toBeInTheDocument();

    // Clicking again collapses it.
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByText('Let me check the catalog first...'),
    ).not.toBeInTheDocument();
  });

  it('stays expanded while streaming and collapses automatically once finished', () => {
    const { rerender } = renderThread([multiStepDone], {
      list: { busy: true },
    });

    const runningToggle = screen.getByRole('button', {
      name: 'Working (2 tool calls)',
    });
    expect(runningToggle).toHaveAttribute('aria-expanded', 'true');
    expect(
      screen.getByText('Let me check the catalog first...'),
    ).toBeInTheDocument();

    rerender(
      <ThreadHarness
        messages={[multiStepDone]}
        options={{ list: { busy: false } }}
      />,
    );

    const doneToggle = screen.getByRole('button', {
      name: 'Worked for 2 tool calls',
    });
    expect(doneToggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByText('Let me check the catalog first...'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('Final summary: payments has 2 healthy workflows.'),
    ).toBeInTheDocument();
  });

  it('forces the block open when a write tool is waiting for approval', () => {
    const waitingMessage: ChatUiMessage = {
      id: 'run_2',
      role: 'assistant',
      parts: [
        { type: 'text', text: 'I need your approval to restart payments.' },
        toolPart('c1', 'example:restart-service', {
          state: 'approval-requested',
          approval: { id: 'c1' },
        }),
      ],
    };

    renderThread([waitingMessage]);

    const toggle = screen.getByRole('button', {
      name: 'Worked for 1 tool call',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toBeDisabled();
    expect(
      screen.getByText('I need your approval to restart payments.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Allow' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deny' })).toBeInTheDocument();
  });

  it('does not wrap a single bare tool call with no transitional prose', () => {
    const singleBare: ChatUiMessage = {
      id: 'run_3',
      role: 'assistant',
      parts: [
        toolPart('c1', 'catalog:query', {
          state: 'output-available',
          output: { items: [] },
        }),
        { type: 'text', text: 'No services found.' },
      ],
    };

    renderThread([singleBare]);

    expect(
      screen.queryByRole('button', { name: /Worked for/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('catalog:query')).toBeInTheDocument();
    expect(screen.getByText('No services found.')).toBeInTheDocument();
  });
});
