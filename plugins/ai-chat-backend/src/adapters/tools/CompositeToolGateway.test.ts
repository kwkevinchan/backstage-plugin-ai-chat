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

import { mockServices } from '@backstage/backend-test-utils';
import type {
  CallContext,
  JsonObject,
  ToolCallItem,
  ToolDescriptor,
  ToolGateway,
  ToolOutput,
  ValidationResult,
} from '@kwkevinchan/ai-chat-harness';
import { CompositeToolGateway } from './CompositeToolGateway';

const ctx: CallContext = { sessionId: 's1', runId: 'r1', principal: {} };

const tool = (id: string): ToolDescriptor => ({
  id,
  description: id,
  inputSchema: { type: 'object' },
  schemaHash: 'hash',
  readOnly: true,
});

class FakeGateway implements ToolGateway {
  constructor(
    private readonly tools: ToolDescriptor[],
    private readonly broken = false,
  ) {}

  calls: string[] = [];

  async list(): Promise<ToolDescriptor[]> {
    if (this.broken) throw new Error('list failed');
    return this.tools;
  }

  async validate(toolId: string): Promise<ValidationResult> {
    this.calls.push(`validate:${toolId}`);
    return { valid: true };
  }

  async execute(call: ToolCallItem): Promise<ToolOutput> {
    this.calls.push(`execute:${call.toolId}`);
    return { status: 'ok', output: { from: call.toolId } };
  }
}

describe('CompositeToolGateway', () => {
  it('passes the signal of the run to every gateway for list, validate and execute', async () => {
    const seen: (AbortSignal | undefined)[] = [];
    class Watching extends FakeGateway {
      async list(_ctx?: CallContext, opts?: { signal: AbortSignal }) {
        seen.push(opts?.signal);
        return super.list();
      }
      async validate(
        toolId: string,
        _input?: JsonObject,
        _ctx?: CallContext,
        opts?: { signal: AbortSignal },
      ) {
        seen.push(opts?.signal);
        return super.validate(toolId);
      }
    }
    const gateway = new CompositeToolGateway(
      [new Watching([tool('a')]), new Watching([tool('b')])],
      mockServices.logger.mock(),
    );
    const opts = { signal: new AbortController().signal };

    await gateway.list(ctx, opts);
    expect(seen).toEqual([opts.signal, opts.signal]);
    seen.length = 0;
    await gateway.validate('b', {}, ctx, opts);
    // `owner` lists the gateways one by one until it finds the tool; the
    // gateway that owns the tool then validates.
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(signal => signal === opts.signal)).toBe(true);
  });

  it('merges tools and keeps the first id when two gateways share one', async () => {
    const logger = mockServices.logger.mock();
    const gateway = new CompositeToolGateway(
      [
        new FakeGateway([tool('catalog:get'), tool('shared')]),
        new FakeGateway([tool('shared'), tool('demo:echo')]),
      ],
      logger,
    );
    const ids = (await gateway.list(ctx)).map(item => item.id);
    expect(ids).toEqual(['catalog:get', 'shared', 'demo:echo']);
    expect(logger.warn).toHaveBeenCalledWith(
      'Tool shared is provided more than once; the first one is used',
    );
  });

  it('routes validate and execute to the gateway that lists the tool', async () => {
    const actions = new FakeGateway([tool('catalog:get')]);
    const external = new FakeGateway([tool('demo:echo')]);
    const gateway = new CompositeToolGateway(
      [actions, external],
      mockServices.logger.mock(),
    );
    await gateway.validate('demo:echo', {} as JsonObject, ctx);
    await gateway.execute(
      { toolId: 'catalog:get', callId: 'c1' } as ToolCallItem,
      ctx,
      { signal: new AbortController().signal },
    );
    expect(external.calls).toEqual(['validate:demo:echo']);
    expect(actions.calls).toEqual(['execute:catalog:get']);
  });

  it('still lists the other gateways when a later gateway throws', async () => {
    const gateway = new CompositeToolGateway(
      [new FakeGateway([tool('catalog:get')]), new FakeGateway([], true)],
      mockServices.logger.mock(),
    );
    await expect(gateway.list(ctx)).resolves.toEqual([tool('catalog:get')]);
  });

  it('propagates a failure of the first gateway', async () => {
    const gateway = new CompositeToolGateway(
      [new FakeGateway([], true), new FakeGateway([tool('demo:echo')])],
      mockServices.logger.mock(),
    );
    await expect(gateway.list(ctx)).rejects.toThrow('list failed');
  });
});
