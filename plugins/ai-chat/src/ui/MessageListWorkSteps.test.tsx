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
import type {
  AiChatToolResultProps,
  AiChatToolResultsApi,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { createAiChatToolResultsApi } from '../application/toolResultsApi';
import type { ChatUiMessage } from '../domain/types';
import { renderThread, ThreadHarness } from './__testUtils__/renderThread';

jest.mock('@excalidraw/excalidraw', () => ({
  __esModule: true,
  exportToSvg: async () =>
    document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
}));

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

  it('keeps pinned visual results visible outside collapsed work steps without duplicating when expanded or streaming', async () => {
    function VisualDiagram(props: AiChatToolResultProps) {
      return (
        <div data-testid="pinned-diagram">
          Diagram ({props.status}):{' '}
          {String((props.output as { title?: string })?.title ?? '')}
        </div>
      );
    }
    function InlineTable(props: AiChatToolResultProps) {
      return <div data-testid="inline-table">Table ({props.status})</div>;
    }

    const toolResults = createAiChatToolResultsApi([
      {
        actionId: 'diagram:custom',
        component: VisualDiagram,
        pinResultOutsideSteps: true,
      },
      {
        actionId: 'catalog:query',
        component: InlineTable,
      },
    ]);

    const messageWithPinnedResult: ChatUiMessage = {
      id: 'run_4',
      role: 'assistant',
      parts: [
        {
          type: 'text',
          text: 'Let me inspect the cluster and draw the diagram.',
        },
        toolPart('c1', 'catalog:query', {
          state: 'output-available',
          output: { items: ['payments'] },
        }),
        toolPart('c2', 'diagram:custom', {
          state: 'output-available',
          output: { title: 'Deployment Topology' },
        }),
        { type: 'text', text: 'Here is the deployment architecture:' },
      ],
    };

    const { rerender } = renderThread([messageWithPinnedResult], {
      list: { toolResults, busy: true },
    });

    // While streaming (steps expanded), pinned diagram renders once, not twice.
    expect(
      screen.getByRole('button', { name: 'Working (2 tool calls)' }),
    ).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByTestId('pinned-diagram')).toHaveLength(1);
    expect(screen.getByTestId('inline-table')).toBeInTheDocument();

    // Once finished, steps auto-collapse, non-pinned result collapses inside,
    // and the pinned visual result stays visible outside next to final prose.
    rerender(
      <ThreadHarness
        messages={[messageWithPinnedResult]}
        options={{ list: { toolResults, busy: false } }}
      />,
    );

    const toggle = screen.getByRole('button', {
      name: 'Worked for 2 tool calls',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.getByText('Here is the deployment architecture:'),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId('pinned-diagram')).toHaveLength(1);
    expect(screen.getByTestId('pinned-diagram')).toHaveTextContent(
      'Diagram (complete): Deployment Topology',
    );
    expect(screen.queryByTestId('inline-table')).not.toBeInTheDocument();

    // Expanding the collapsed steps reveals status rows and non-pinned results
    // without rendering a duplicate copy of the pinned diagram.
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('diagram:custom')).toBeInTheDocument();
    expect(screen.getByTestId('inline-table')).toBeInTheDocument();
    expect(screen.getAllByTestId('pinned-diagram')).toHaveLength(1);
  });

  it('pins built-in Excalidraw results outside collapsed steps and tolerates getComponent-only toolResults APIs', async () => {
    const legacyApi: AiChatToolResultsApi = {
      getComponent: () => undefined,
    };

    const excalidrawMessage: ChatUiMessage = {
      id: 'run_5',
      role: 'assistant',
      parts: [
        { type: 'text', text: 'Drawing the deployment diagram now...' },
        toolPart('c1', 'ai-chat:diagram:render-excalidraw', {
          state: 'output-available',
          output: {
            title: 'Deploy Topology',
            direction: 'LR',
            nodes: [{ id: 'a', text: 'API' }],
          },
        }),
        { type: 'text', text: 'Here is your deployment diagram:' },
      ],
    };

    renderThread([excalidrawMessage], {
      list: { toolResults: legacyApi },
    });

    const toggle = screen.getByRole('button', {
      name: 'Worked for 1 tool call',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.getByText('Here is your deployment diagram:'),
    ).toBeInTheDocument();
    // Built-in Excalidraw card stays visible outside the collapsed steps.
    expect(screen.getAllByText('Deploy Topology')).toHaveLength(1);

    // Expanding shows the tool call row inside without duplicating the card.
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(
      screen.getByText('ai-chat:diagram:render-excalidraw'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Deploy Topology')).toHaveLength(1);
  });
});
