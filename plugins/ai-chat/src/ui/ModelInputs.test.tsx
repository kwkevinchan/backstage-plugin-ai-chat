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
import type { ChatStepModelInput } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { assistantText, renderThread } from './__testUtils__/renderThread';

const usage = { steps: 2, toolCalls: 1, elapsedSeconds: 1 };

const step = (
  n: number,
  partial: Partial<ChatStepModelInput> = {},
): ChatStepModelInput => ({
  step: n,
  createdAt: '2026-01-01T10:00:00.000Z',
  systemPromptChars: 1234,
  instructions: [],
  tools: [
    {
      id: 'catalog:read',
      description: 'Reads',
      inputSchema: { type: 'object' },
    },
  ],
  messages: [{ role: 'user', content: 'Which service?' }],
  summarized: false,
  trimmed: { earlier: false, steps: false },
  shortenedOutputs: 0,
  imagesLeftOut: 0,
  images: true,
  ...partial,
});

describe('what the model saw', () => {
  it('is closed under the usage line, and reads the steps of its run when first opened', async () => {
    const load = jest.fn().mockResolvedValue([
      step(1),
      step(2, {
        context: 'Context from "user":\n> jane',
        instructions: ['Write the plan first.'],
        messages: [
          { role: 'user', content: 'Which service?' },
          {
            role: 'assistant',
            content: 'Checking',
            toolCalls: [
              { callId: 'c1', toolId: 'catalog:read', input: { name: 'a' } },
            ],
          },
          { role: 'tool', callId: 'c1', content: '{"status":"ok","output":1}' },
        ],
        summarized: true,
        trimmed: { earlier: true, steps: false },
        shortenedOutputs: 2,
        imagesLeftOut: 1,
      }),
    ]);
    renderThread([assistantText('Hello', 'run_r-1')], {
      list: { runUsage: { 'run_r-1': usage }, loadModelInputs: load },
    });

    const toggle = screen.getByText('What the model saw');
    const block = toggle.closest('details')!;
    expect(block).not.toHaveAttribute('open');
    expect(load).not.toHaveBeenCalled();
    expect(
      screen
        .getByLabelText('Usage of this answer')
        .compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await userEvent.click(toggle);

    expect(block).toHaveAttribute('open');
    expect(load).toHaveBeenCalledWith('r-1');
    const second = await screen.findByText('Step 2 · 3 messages · 1 tool');
    expect(screen.getByText('Step 1 · 1 message · 1 tool')).toBeInTheDocument();
    expect(second.closest('details')).not.toHaveAttribute('open');

    await userEvent.click(second);

    const body = second.closest('details')!;
    expect(body).toHaveTextContent(
      'The system prompt of the agent (1,234 characters) is not shown.',
    );
    expect(body).toHaveTextContent(
      'A summary stands for the earlier part of the conversation.',
    );
    expect(body).toHaveTextContent(
      'Earlier parts of the conversation were left out.',
    );
    expect(body).toHaveTextContent(
      '2 tool outputs were shortened to one line.',
    );
    expect(body).toHaveTextContent('The images of 1 message were left out.');
    expect(body).toHaveTextContent('Write the plan first.');
    expect(body).toHaveTextContent('> jane');
    expect(body).toHaveTextContent('Calls catalog:read (c1) with {"name":"a"}');
    expect(body).toHaveTextContent('Result of c1');
    expect(body.textContent).toContain('"output": 1');

    // Closed and opened again, it is not read again.
    await userEvent.click(toggle);
    await userEvent.click(toggle);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('says so when nothing was recorded, and when the steps cannot be read', async () => {
    const load = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([]);
    renderThread([assistantText('Hello', 'run_r-1')], {
      list: { runUsage: { 'run_r-1': usage }, loadModelInputs: load },
    });
    const toggle = screen.getByText('What the model saw');

    await userEvent.click(toggle);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'What the model saw could not be read.',
    );

    await userEvent.click(toggle);
    await userEvent.click(toggle);
    expect(
      await screen.findByText('Nothing was recorded for this answer.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it('is not shown without the loader, as for a sharee, or before the run has ended', () => {
    const { unmount } = renderThread([assistantText('Hello', 'run_r-1')], {
      list: { runUsage: { 'run_r-1': usage } },
    });
    expect(screen.queryByText('What the model saw')).not.toBeInTheDocument();
    unmount();

    renderThread([assistantText('Hello', 'run_r-1')], {
      list: { loadModelInputs: jest.fn() },
    });
    expect(screen.queryByText('What the model saw')).not.toBeInTheDocument();
  });
});
