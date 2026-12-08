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

import type { LoggerService } from '@backstage/backend-plugin-api';
import type {
  CallContext,
  JsonObject,
  ToolCallItem,
  ToolDescriptor,
  ToolGateway,
  ToolOutput,
  ValidationResult,
} from '@kwkevinchan/ai-chat-harness';
import { toolError } from './toolGuard';

/**
 * One tool gateway in front of several. `list` concatenates them; the first
 * gateway that lists an id wins, and a later copy of that id is dropped.
 * `validate` and `execute` go to the gateway that listed the id.
 *
 * The first gateway is the actions registry: a failure there is reported.
 * A later gateway that fails to list contributes no tools.
 */
export class CompositeToolGateway implements ToolGateway {
  private readonly collisions = new Set<string>();

  constructor(
    private readonly gateways: readonly ToolGateway[],
    private readonly logger: LoggerService,
  ) {}

  async list(
    ctx: CallContext,
    opts?: { signal: AbortSignal },
  ): Promise<ToolDescriptor[]> {
    const results = await Promise.all(
      this.gateways.map(async (gateway, index) => {
        try {
          return { tools: await gateway.list(ctx, opts) };
        } catch (error) {
          return { index, error };
        }
      }),
    );
    const first = results[0];
    if (first && 'error' in first) throw first.error;

    const seen = new Set<string>();
    const tools: ToolDescriptor[] = [];
    for (const result of results) {
      if ('error' in result) {
        this.logger.warn(
          `A tool gateway failed to list tools: ${safeMessage(result.error)}`,
        );
        continue;
      }
      for (const tool of result.tools) {
        if (seen.has(tool.id)) {
          if (!this.collisions.has(tool.id)) {
            this.collisions.add(tool.id);
            this.logger.warn(
              `Tool ${tool.id} is provided more than once; the first one is used`,
            );
          }
          continue;
        }
        seen.add(tool.id);
        tools.push(tool);
      }
    }
    return tools;
  }

  async validate(
    toolId: string,
    input: JsonObject,
    ctx: CallContext,
    opts?: { signal: AbortSignal },
  ): Promise<ValidationResult> {
    const gateway = await this.owner(toolId, ctx, opts);
    if (!gateway) {
      return { valid: false, message: `The tool ${toolId} is not available.` };
    }
    return gateway.validate(toolId, input, ctx, opts);
  }

  async execute(
    call: ToolCallItem,
    ctx: CallContext,
    opts: { signal: AbortSignal },
  ): Promise<ToolOutput> {
    const gateway = await this.owner(call.toolId, ctx, opts);
    if (!gateway) return toolError(`The tool ${call.toolId} is not available.`);
    return gateway.execute(call, ctx, opts);
  }

  private async owner(
    toolId: string,
    ctx: CallContext,
    opts?: { signal: AbortSignal },
  ): Promise<ToolGateway | undefined> {
    for (let index = 0; index < this.gateways.length; index++) {
      const gateway = this.gateways[index];
      let tools: readonly ToolDescriptor[];
      try {
        tools = await gateway.list(ctx, opts);
      } catch (error) {
        if (index === 0) throw error;
        this.logger.warn(
          `A tool gateway failed to list tools: ${safeMessage(error)}`,
        );
        continue;
      }
      if (tools.some(tool => tool.id === toolId)) return gateway;
    }
    return undefined;
  }
}

function safeMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : 'unknown error';
  return text.replace(/[\r\n]+/g, ' ').slice(0, 300);
}
