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

import { MAX_TOOL_SUMMARY_LENGTH, summarizeTool } from './toolSummary';

describe('summarizeTool', () => {
  it.each([
    ['Lists entities. Use a filter.', 'T: Lists entities.'],
    ['Lists entities', 'T: Lists entities'],
    [
      'Reads catalog-info.yaml files. More.',
      'T: Reads catalog-info.yaml files.',
    ],
    ['Finds owners, e.g. a team. More.', 'T: Finds owners, e.g. a team.'],
    ['Lists\n  entities of\na kind. More.', 'T: Lists entities of a kind.'],
    ['Lists entities\n\n- one\n- two.', 'T: Lists entities'],
    ['列出實體。可以加條件。', 'T: 列出實體。'],
    ['  ', 'T'],
  ])('takes the first sentence of %j', (description, expected) => {
    expect(summarizeTool('T', description)).toBe(expected);
  });

  it('cuts a long sentence and keeps the limit', () => {
    const summary = summarizeTool('Title', `${'😀 word '.repeat(100)}.`);
    expect([...summary].length).toBeLessThanOrEqual(MAX_TOOL_SUMMARY_LENGTH);
    expect(summary).toMatch(/^Title: .*…$/u);
  });
});
