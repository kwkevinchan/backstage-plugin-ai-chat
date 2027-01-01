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
  JsonObject,
  PolicySettings,
  ToolCallItem,
  ToolDescriptor,
  ToolGateway,
  ToolOutput,
  ValidationResult,
} from '@kwkevinchan/ai-chat-harness';
import { decidePolicy } from '@kwkevinchan/ai-chat-harness';
import type { Principal, RunPolicy } from '../domain';
import { matchesActionPattern } from '../domain/toolset';

/** The tools that read or write the personal memory of the memory module. */
const MEMORY_TOOL_PREFIX = 'ai-chat:memory.';

/**
 * Keeps the tools of a run within its policy (`Run.policy`). A run without
 * one sees the inner gateway as it is.
 */
export class RunPolicyToolGateway implements ToolGateway {
  constructor(
    private readonly deps: {
      inner: ToolGateway;
      /** The policy of the administrator. */
      policy: () => Promise<PolicySettings>;
      /**
       * The tools that start a long task or a delegation: ids or `*` patterns,
       * as in `dispatchActions`.
       */
      longTaskToolPatterns: readonly string[];
    },
  ) {}

  async list(
    ctx: CallContext,
    opts?: { signal: AbortSignal },
  ): Promise<ToolDescriptor[]> {
    const tools = await this.deps.inner.list(ctx, opts);
    const run = runPolicyOf(ctx.principal);
    if (!run) return tools;
    const admin = run.readOnly ? await this.deps.policy() : undefined;
    return tools.filter(
      tool =>
        !this.isBlockedId(tool.id, run) &&
        (admin === undefined ||
          (tool.readOnly === true &&
            tool.egress !== true &&
            decidePolicy(tool, admin) === 'allow')),
    );
  }

  async validate(
    toolId: string,
    input: JsonObject,
    ctx: CallContext,
    opts?: { signal: AbortSignal },
  ): Promise<ValidationResult> {
    if (!(await this.allows(toolId, ctx, opts))) {
      return { valid: false, message: `The tool ${toolId} is not available.` };
    }
    return this.deps.inner.validate(toolId, input, ctx, opts);
  }

  async execute(
    call: ToolCallItem,
    ctx: CallContext,
    opts: { signal: AbortSignal },
  ): Promise<ToolOutput> {
    if (!(await this.allows(call.toolId, ctx, opts))) {
      return {
        status: 'error',
        message: `The tool ${call.toolId} is not available.`,
      };
    }
    return this.deps.inner.execute(call, ctx, opts);
  }

  private async allows(
    toolId: string,
    ctx: CallContext,
    opts?: { signal: AbortSignal },
  ): Promise<boolean> {
    const run = runPolicyOf(ctx.principal);
    if (!run) return true;
    if (this.isBlockedId(toolId, run)) return false;
    if (!run.readOnly) return true;
    return (await this.list(ctx, opts)).some(tool => tool.id === toolId);
  }

  private isBlockedId(toolId: string, run: RunPolicy): boolean {
    return (
      (run.longTasks === 'deny' &&
        this.deps.longTaskToolPatterns.some(pattern =>
          matchesActionPattern(pattern, toolId),
        )) ||
      (run.personalMemory === 'deny' && toolId.startsWith(MEMORY_TOOL_PREFIX))
    );
  }
}

function runPolicyOf(principal: unknown): RunPolicy | undefined {
  return (principal as Partial<Principal> | undefined)?.runPolicy;
}
