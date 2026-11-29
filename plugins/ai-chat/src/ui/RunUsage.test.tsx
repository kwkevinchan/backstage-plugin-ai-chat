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
import { assistantText, renderThread } from './__testUtils__/renderThread';

const usage = {
  steps: 2,
  toolCalls: 1,
  elapsedSeconds: 3.04,
  inputTokens: 1520,
  outputTokens: 48,
};

describe('the usage line of an answer', () => {
  it('shows one line of what the run used under its answer', () => {
    renderThread([assistantText('Hello', 'run_r-1')], {
      list: { runUsage: { 'run_r-1': usage } },
    });
    const line = screen.getByLabelText('Usage of this answer');
    expect(line).toHaveTextContent(
      '2 steps · 1 tool call · 3.0 s · 1,520 input tokens · 48 output tokens',
    );
    // It comes after the answer.
    expect(
      screen.getByText('Hello').compareDocumentPosition(line) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows the line only under the answer of its run, and no tokens the server did not report', () => {
    renderThread(
      [assistantText('First', 'run_r-1'), assistantText('Second', 'run_r-2')],
      {
        list: {
          runUsage: {
            'run_r-2': { steps: 1, toolCalls: 0, elapsedSeconds: 12.4 },
          },
        },
      },
    );
    const lines = screen.getAllByLabelText('Usage of this answer');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveTextContent(/^1 step · 0 tool calls · 12 s$/);
  });

  it('shows no line without usage, as for a sharee', () => {
    renderThread([assistantText('Hello', 'run_r-1')]);
    expect(
      screen.queryByLabelText('Usage of this answer'),
    ).not.toBeInTheDocument();
  });
});
