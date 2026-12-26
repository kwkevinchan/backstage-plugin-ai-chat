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

import type { Item } from './item';
import { buildSummaryInput } from './modelInput';
import { buildModelInput } from './__testUtils__/modelInput';
import {
  agent,
  agentSays,
  budget,
  call,
  inRun,
  inserted,
  log,
  result,
  tool,
  user,
} from './__testUtils__/items';

describe('buildModelInput: calls of two runs with the same step number', () => {
  it('does not put them in one assistant message', () => {
    const items = log(
      user('question'),
      ...inRun('run-1', call('c1', { step: 1 })),
      ...inRun('run-2', call('c2', { step: 1 })),
      ...inRun('run-1', result('c1')),
      ...inRun('run-2', result('c2')),
    );

    const { messages } = buildModelInput(
      items as readonly Item[],
      agent,
      { context: [], tools: [tool()] },
      budget,
    );

    const assistants = messages.flatMap(message =>
      message.role === 'assistant'
        ? [message.toolCalls.map(c => c.callId)]
        : [],
    );
    expect(assistants).toEqual([['c1'], ['c2']]);
  });

  it('still groups the calls of one step of one run', () => {
    const items = log(
      user('question'),
      call('c1', { step: 1, position: 0 }),
      call('c2', { step: 1, position: 1 }),
      result('c1'),
      result('c2'),
    );

    const { messages } = buildModelInput(
      items as readonly Item[],
      agent,
      { context: [], tools: [tool()] },
      budget,
    );

    const assistants = messages.flatMap(message =>
      message.role === 'assistant'
        ? [message.toolCalls.map(c => c.callId)]
        : [],
    );
    expect(assistants).toEqual([['c1', 'c2']]);
  });
});

describe('buildSummaryInput: the order of the log', () => {
  it('puts an inserted message before the answer that read it, as the model input does', () => {
    // seq 2 is an answer that read the inserted message (seq 3) even though
    // it was written first: causal order puts the message before it.
    const items = log(
      user('question'),
      agentSays('answer that read it', 3),
      inserted('late but read'),
    );

    const text = buildSummaryInput(
      { coversUpToSeq: 3, items },
      { tokenBudget: 24000, keepRecentSteps: 2 },
    ).messages[0].content;

    expect(text.indexOf('late but read')).toBeLessThan(
      text.indexOf('answer that read it'),
    );
  });
});
