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

import type {
  CallContext,
  Item,
  ItemLog,
  JsonObject,
  ToolCallItem,
  ToolDescriptor,
  ToolGateway,
  ToolOutput,
} from '@kwkevinchan/ai-chat-harness';
import {
  ASYNC_TASK_KIND,
  type AsyncTaskSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { a2aAsyncTaskPreset } from '../../config/asyncTaskPresets';
import { AsyncTaskToolGateway } from './AsyncTaskToolGateway';

const NOW = '2026-01-01T00:00:00.000Z';

describe('AsyncTaskToolGateway with preset: a2a', () => {
  it('dispatches ai-chat:a2a:send-message, stores snapshot, and refreshes via ai-chat:a2a:get-task to completion', async () => {
    const dispatchedInputs: JsonObject[] = [];
    const polledInputs: JsonObject[] = [];

    const inner: ToolGateway = {
      list: async (): Promise<ToolDescriptor[]> => [
        {
          id: 'ai-chat:a2a:send-message',
          description: 'Send to A2A',
          readOnly: false,
          inputSchema: {},
          schemaHash: 'h-send',
        },
        {
          id: 'ai-chat:a2a:get-task',
          description: 'Get A2A task',
          readOnly: true,
          inputSchema: {},
          schemaHash: 'h-get',
        },
      ],
      validate: async (_id, input) => ({ valid: true, input }),
      execute: async (call: ToolCallItem): Promise<ToolOutput> => {
        if (call.toolId === 'ai-chat:a2a:send-message') {
          dispatchedInputs.push(call.input);
          return {
            status: 'ok',
            output: {
              target: 'deploy-bot',
              taskId: 'task-99',
              contextId: 'ctx-99',
              status: 'working',
              summary: 'Started rollout',
              detailUrl: 'https://agent.example.com/tasks/task-99',
            },
          };
        }
        if (call.toolId === 'ai-chat:a2a:get-task') {
          polledInputs.push(call.input);
          return {
            status: 'ok',
            output: {
              target: 'deploy-bot',
              taskId: 'task-99',
              contextId: 'ctx-99',
              status: 'completed',
              summary: 'Rollout completed cleanly',
              detailUrl: 'https://agent.example.com/tasks/task-99',
              artifacts: [
                { name: 'report.txt', text: 'All 3 replicas healthy' },
              ],
            },
          };
        }
        return { status: 'error', message: `unexpected ${call.toolId}` };
      },
    };

    const items: Item[] = [
      {
        seq: 1,
        sessionId: 'sess-1',
        createdAt: NOW,
        kind: 'approval',
        callId: 'call-1',
        decision: 'allow',
        decidedBy: 'user:default/alice',
      },
    ];
    const itemLog = {
      read: async () => items,
      append: async () => [],
    } as unknown as ItemLog;

    const source = {
      id: 'a2a-agents',
      ...a2aAsyncTaskPreset(),
    };

    const gw = new AsyncTaskToolGateway({
      inner,
      sources: [source],
      items: itemLog,
      audit: {
        begin: async () => ({
          success: async () => {},
          fail: async () => {},
        }),
      },
      clock: { now: () => new Date(NOW) },
      logger: {
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      },
      policy: async () => ({}),
    });

    const ctx: CallContext = {
      sessionId: 'sess-1',
      runId: 'run-1',
      principal: { userRef: 'user:default/alice', credentials: {} },
    };

    const call: ToolCallItem = {
      seq: 0,
      sessionId: 'sess-1',
      createdAt: NOW,
      kind: 'tool_call',
      callId: 'call-1',
      toolId: 'ai-chat:a2a:send-message',
      input: { target: 'deploy-bot', message: 'Roll out v2.1' },
      schemaHash: 'h-send',
      readOnly: false,
      policy: 'ask',
      step: 1,
      position: 0,
    };

    const result = await gw.execute(call, ctx, {
      signal: new AbortController().signal,
    });
    expect(result.status).toBe('ok');
    expect(dispatchedInputs).toHaveLength(1);
    expect(dispatchedInputs[0].aiChat).toMatchObject({
      requestedBy: 'user:default/alice',
      approvedBy: 'user:default/alice',
      policy: 'approval',
    });

    const snapshot = result.output as AsyncTaskSnapshot;
    expect(snapshot).toMatchObject({
      kind: ASYNC_TASK_KIND,
      sourceId: 'a2a-agents',
      taskId: 'task-99',
      status: 'working',
      detailUrl: 'https://agent.example.com/tasks/task-99',
      ids: {
        namespace: 'deploy-bot',
        workflowId: 'ctx-99',
      },
    });

    const refreshed = await gw.refresh({
      snapshot,
      ctx,
      signal: new AbortController().signal,
    });
    expect(polledInputs).toEqual([{ target: 'deploy-bot', taskId: 'task-99' }]);
    expect(refreshed).toMatchObject({
      taskId: 'task-99',
      status: 'completed',
      summary: 'Rollout completed cleanly',
    });
  });

  it('polls a task that the a2a runtime handed off with its namespace', async () => {
    const execute = jest.fn(
      async (_call: ToolCallItem): Promise<ToolOutput> => ({
        status: 'ok',
        output: { target: 'deploy-bot', taskId: 'task-1', status: 'completed' },
      }),
    );
    const gw = new AsyncTaskToolGateway({
      inner: {
        list: async (): Promise<ToolDescriptor[]> => [
          {
            id: 'ai-chat:a2a:get-task',
            description: 'Get A2A task',
            readOnly: true,
            inputSchema: {},
            schemaHash: 'h-get',
          },
        ],
        validate: async (_id, input) => ({ valid: true, input }),
        execute,
      },
      sources: [{ id: 'deploy-bot', ...a2aAsyncTaskPreset() }],
      items: {
        read: async () => [],
        append: async () => [],
      } as unknown as ItemLog,
      audit: {
        begin: async () => ({
          success: async () => {},
          fail: async () => {},
        }),
      },
      clock: { now: () => new Date(NOW) },
      logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
      policy: async () => ({}),
    });

    const refreshed = await gw.refresh({
      snapshot: {
        version: 1,
        kind: ASYNC_TASK_KIND,
        sourceId: 'deploy-bot',
        sessionId: 'sess-1',
        taskId: 'task-1',
        status: 'working',
        ids: { namespace: 'deploy-bot', workflowId: 'ctx-1' },
        createdAt: NOW,
        updatedAt: NOW,
      } as AsyncTaskSnapshot,
      ctx: {
        sessionId: 'sess-1',
        runId: 'run-1',
        principal: { userRef: 'user:default/alice', credentials: {} },
      },
      signal: new AbortController().signal,
    });

    expect(execute.mock.calls[0][0].input).toEqual({
      target: 'deploy-bot',
      taskId: 'task-1',
    });
    expect(refreshed).toMatchObject({ status: 'completed' });
  });
});
