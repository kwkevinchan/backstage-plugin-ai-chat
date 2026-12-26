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

// Helpers of the tests of the model input. Not exported from the package.

import type { Item, ItemBody } from '../item';
import {
  estimateTokens,
  modelInputOf,
  type ModelInput,
  type ModelMessage,
} from '../modelInput';
import {
  agent,
  agentSays,
  budget,
  call,
  log,
  result,
  tool,
  user,
} from './items';

/** The input alone of `modelInputOf`. */
export const buildModelInput = (
  ...args: Parameters<typeof modelInputOf>
): ModelInput => modelInputOf(...args).input;

/** What `modelInputOf` left out to stay within the budget. */
export const trimmedPartsOf = (...args: Parameters<typeof modelInputOf>) =>
  modelInputOf(...args).trimmed;

export function build(bodies: ItemBody[], context: string[] = []) {
  return buildModelInput(
    Object.freeze(log(...bodies)) as readonly Item[],
    agent,
    { context, tools: [tool()] },
    budget,
  );
}

export const roles = (messages: ModelMessage[]) => messages.map(m => m.role);

// What the model APIs enforce: every call of an assistant message is answered
// by one tool message right after it, in the order of the calls, and no tool
// message stands alone.
export function expectPaired(messages: ModelMessage[]) {
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (message.role === 'tool') {
      const before = messages.slice(0, i).reverse();
      const owner = before.find(m => m.role !== 'tool');
      expect(owner?.role).toBe('assistant');
    }
    if (message.role === 'assistant') {
      const ids = message.toolCalls.map(c => c.callId);
      const answers = messages
        .slice(i + 1, i + 1 + ids.length)
        .map(m => (m.role === 'tool' ? m.callId : undefined));
      expect(answers).toEqual(ids);
    }
  }
}

export const content = (message: ModelMessage | undefined) =>
  message && JSON.parse(message.content);

// A long conversation: one question, then `count` steps that each have a text,
// a call and a result of `size` characters, then the answer.
export function longLog(count: number, size = 400): ItemBody[] {
  const bodies: ItemBody[] = [user('first question')];
  for (let i = 1; i <= count; i++) {
    bodies.push(
      agentSays(`step ${i}`),
      call(`c${i}`, { step: i }),
      result(`c${i}`, 'ok', { output: { text: `${i}`.repeat(size) } }),
    );
  }
  bodies.push(agentSays('done'));
  return bodies;
}

export const toolMessages = (input: ModelInput) =>
  input.messages.filter(m => m.role === 'tool');

export const sizeOf = (input: ModelInput) =>
  estimateTokens(input.system) +
  estimateTokens(JSON.stringify(input.tools)) +
  input.messages.reduce(
    (sum, m) =>
      sum +
      estimateTokens(m.content) +
      (m.role === 'assistant'
        ? estimateTokens(JSON.stringify(m.toolCalls))
        : 0),
    0,
  );

export const buildWith = (
  bodies: ItemBody[],
  tokenBudget: number,
  keepRecentSteps = 2,
) =>
  buildModelInput(
    log(...bodies),
    agent,
    { context: [], tools: [tool()] },
    { tokenBudget, keepRecentSteps },
  );

export const callIds = (messages: ModelMessage[]) =>
  messages.flatMap(m =>
    m.role === 'assistant' ? m.toolCalls.map(c => c.callId) : [],
  );
