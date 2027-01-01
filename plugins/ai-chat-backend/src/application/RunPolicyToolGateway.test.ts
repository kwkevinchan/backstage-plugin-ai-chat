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
  ToolDescriptor,
  ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import type { RunPolicy } from '../domain';
import { RunPolicyToolGateway } from './RunPolicyToolGateway';

const tool = (
  id: string,
  extra: Partial<ToolDescriptor> = {},
): ToolDescriptor => ({
  id,
  title: id,
  description: id,
  inputSchema: {},
  schemaHash: id,
  readOnly: true,
  ...extra,
});

const tools = [
  tool('demo:read'),
  tool('demo:asks'),
  tool('demo:send-out', { egress: true }),
  tool('demo:write', { readOnly: false }),
  tool('demo:dispatch', { readOnly: false }),
  tool('demo:dispatch-build', { readOnly: false }),
  tool('propose_delegation'),
  tool('list_delegation_workspaces'),
  tool('ai-chat:memory.list'),
];

const inner: ToolGateway = {
  list: async () => tools,
  validate: async () => ({ valid: true }),
  execute: async () => ({ status: 'ok' }),
};

const gateway = new RunPolicyToolGateway({
  inner,
  policy: async () => ({ byTool: { 'demo:asks': 'ask' } }),
  longTaskToolPatterns: [
    'demo:dispatch*',
    'propose_delegation',
    'list_delegation_workspaces',
  ],
});

const ctx = (runPolicy?: RunPolicy): CallContext => ({
  sessionId: 's',
  runId: 'r',
  principal: { userRef: 'user:default/jane', runPolicy },
});

const ids = async (runPolicy?: RunPolicy) =>
  (await gateway.list(ctx(runPolicy))).map(t => t.id);

describe('RunPolicyToolGateway', () => {
  it('leaves a run without a policy as it is', async () => {
    expect(await ids()).toEqual(tools.map(t => t.id));
    expect(await ids({})).toEqual(tools.map(t => t.id));
  });

  it('keeps a read-only run to tools that read, stay inside and do not ask', async () => {
    expect(await ids({ readOnly: true })).toEqual([
      'demo:read',
      'propose_delegation',
      'list_delegation_workspaces',
      'ai-chat:memory.list',
    ]);
  });

  it('leaves out long tasks and delegations', async () => {
    const left = await ids({ longTasks: 'deny' });
    expect(left).not.toContain('demo:dispatch');
    expect(left).not.toContain('demo:dispatch-build');
    expect(left).not.toContain('propose_delegation');
    expect(left).not.toContain('list_delegation_workspaces');
    expect(left).toContain('demo:write');
  });

  it('leaves out the memory tools', async () => {
    expect(await ids({ personalMemory: 'deny' })).not.toContain(
      'ai-chat:memory.list',
    );
  });

  it('refuses to check or run a tool that is left out', async () => {
    const readOnly = ctx({ readOnly: true });
    expect(await gateway.validate('demo:write', {}, readOnly)).toMatchObject({
      valid: false,
    });
    expect(
      await gateway.execute({ toolId: 'demo:send-out' } as never, readOnly, {
        signal: new AbortController().signal,
      }),
    ).toMatchObject({ status: 'error' });
    expect(await gateway.validate('demo:read', {}, readOnly)).toEqual({
      valid: true,
    });
  });
});
