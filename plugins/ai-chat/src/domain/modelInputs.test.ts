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

import { messageIdOfRun } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { t } from '../__testUtils__/translation';
import { readableJson, runIdOfMessage, stepNotes } from './modelInputs';

describe('the model input of a step on the screen', () => {
  it('finds the run of an assistant message by its id', () => {
    expect(runIdOfMessage(messageIdOfRun('r-1'))).toBe('r-1');
    expect(runIdOfMessage('turn_3')).toBeUndefined();
    expect(runIdOfMessage(messageIdOfRun(''))).toBeUndefined();
  });

  it('says only the system prompt is hidden when the budget did nothing', () => {
    expect(
      stepNotes(t, {
        step: 1,
        createdAt: '2026-01-01T10:00:00.000Z',
        systemPromptChars: 1,
        instructions: [],
        tools: [],
        messages: [],
        summarized: false,
        trimmed: { earlier: false, steps: true },
        shortenedOutputs: 1,
        imagesLeftOut: 0,
        images: false,
      }),
    ).toEqual([
      'The system prompt of the agent (1 character) is not shown.',
      'Some earlier steps of this answer were left out.',
      '1 tool output was shortened to one line.',
      'The model does not read images.',
    ]);
  });

  it('indents JSON and keeps other text as it is', () => {
    expect(readableJson('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(readableJson('not json')).toBe('not json');
  });
});
