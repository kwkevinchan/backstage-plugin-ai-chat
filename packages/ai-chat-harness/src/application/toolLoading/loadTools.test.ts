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

import type { JsonObject, ToolCallItem } from '../../domain';
import {
  budget,
  call,
  log,
  result,
  tool,
} from '../../domain/__testUtils__/items';
import { LOAD_TOOLS_TOOL_ID } from '../builtInToolIds';
import { executeLoadTools } from './loadTools';

describe('executeLoadTools', () => {
  it('does not mark a tool it just evicted as alreadyAvailable in matches', () => {
    const items = log(
      call('lt-1', {
        toolId: LOAD_TOOLS_TOOL_ID,
        input: { ids: ['src:a', 'src:b'] },
      }),
      result('lt-1', 'ok', { output: { activated: ['src:a', 'src:b'] } }),
      call('lt-2', {
        toolId: LOAD_TOOLS_TOOL_ID,
        input: { ids: ['src:c'], query: 'src' },
      }),
    );

    const outcome = executeLoadTools(items[2] as ToolCallItem, {
      offered: ['src:a', 'src:b', 'src:c'].map(id => tool({ id })),
      activeSkills: [],
      policy: {},
      budget,
      toolLoading: {
        isAlwaysLoaded: () => false,
        matchToolPattern: () => false,
        maxLoadedTools: 2,
      },
      items,
    });

    const output = outcome.output as JsonObject;
    expect(output.activated).toEqual(['src:c']);
    const available = Object.fromEntries(
      (output.matches as JsonObject[]).map(match => [
        match.id,
        match.alreadyAvailable === true,
      ]),
    );
    expect(available).toEqual({
      'src:a': false,
      'src:b': true,
      'src:c': true,
    });
  });
});
