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
import type { AgentRuntime } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { AiChatHarnessRegistry } from '../adapters/backstage/AiChatHarnessRegistry';
import { ConfigAgentCatalog } from '../adapters/backstage/ConfigAgentCatalog';
import { toHttpError } from '../adapters/http/errorMapping';
import { InsertNotSupported } from '../domain';

describe('External runtime registry, fail-fast config, and HTTP error mapping', () => {
  const sampleRuntime: AgentRuntime = {
    id: 'a2a',
    async *runTurn() {
      yield { type: 'text.delta', text: 'ok' };
    },
  };

  it('validates addAgentRuntime in AiChatHarnessRegistry', () => {
    const registry = new AiChatHarnessRegistry();
    expect(() =>
      registry.addAgentRuntime({ ...sampleRuntime, id: 'harness' }),
    ).toThrow(/built-in default/);
    expect(() =>
      registry.addAgentRuntime({ ...sampleRuntime, id: 'bad id' }),
    ).toThrow(/id must start with a letter/);

    registry.addAgentRuntime(sampleRuntime);
    expect(registry.agentRuntimes().get('a2a')).toBe(sampleRuntime);
    expect(() => registry.addAgentRuntime(sampleRuntime)).toThrow(
      /already registered/,
    );
  });

  it('fails fast when external runtime agent sets harness-only fields or unknown runtime', () => {
    const logger = mockServices.logger.mock();
    const knownRuntimes = new Set(['a2a']);
    const make = (agent: Record<string, unknown>) =>
      new ConfigAgentCatalog(
        mockServices.rootConfig({
          data: { aiChat: { agents: { ext: agent } } } as never,
        }),
        logger,
        [],
        undefined,
        undefined,
        knownRuntimes,
      );

    expect(() =>
      make({ runtime: 'a2a', runtimeOptions: { timeoutSeconds: 30 } }),
    ).not.toThrow();
    expect(() => make({ runtime: 'missing' })).toThrow(/unknown runtime/);
    expect(() => make({ runtime: 'a2a', toolsets: ['default'] })).toThrow(
      /cannot be combined with toolsets/,
    );
    expect(() => make({ runtime: 'a2a', skills: [] })).toThrow(
      /cannot be combined with skills/,
    );
    expect(() => make({ runtime: 'a2a', model: 'default' })).toThrow(
      /cannot be combined with model/,
    );
    expect(() => make({ runtime: 'a2a', planning: 'required' })).toThrow(
      /cannot be combined with planning/,
    );
  });

  it('maps InsertNotSupported to HTTP 409', () => {
    const mapped = toHttpError(new InsertNotSupported()) as {
      statusCode?: number;
      name?: string;
    };
    expect(mapped.statusCode).toBe(409);
    expect(mapped.name).toBe('InsertNotSupported');
  });
});
