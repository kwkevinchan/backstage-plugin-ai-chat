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

// The tools of the tests of the loop. Not exported from the package.

import { tool } from '../../domain/__testUtils__/items';
import type { FakeTool } from '../../testing';

export const readTool: FakeTool = {
  descriptor: tool({ id: 'catalog:get-entity', readOnly: true }),
  execute: () => ({ status: 'ok', output: { name: 'service-a' } }),
};
export const writeTool: FakeTool = {
  descriptor: tool({ id: 'temporal:start-workflow', readOnly: false }),
  execute: () => ({ status: 'ok', output: { started: true } }),
};

export const toolMessages = (input: { messages: { role: string }[] }) =>
  input.messages.filter(m => m.role === 'tool') as {
    role: 'tool';
    callId: string;
    content: string;
  }[];
