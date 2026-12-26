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

import {
  publicAsyncTask,
  type AsyncTaskSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  decidePolicy,
  type CallContext,
  type Clock,
  type PolicySettings,
  type ToolCallItem,
  type ToolDescriptor,
  type ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import type { Logger } from '../../application/ports';
import type { AsyncTaskSourceConfig } from '../../config/asyncTaskSource';
import { mapStatusOutput, statusInputOf } from './mapTask';
import {
  collectSecrets,
  containsCredential,
  redactCredentials,
} from './tokenGuard';

type RefreshDeps = {
  inner: ToolGateway;
  sources: readonly AsyncTaskSourceConfig[];
  clock: Clock;
  logger: Logger;
  policy: () => Promise<PolicySettings>;
};

/**
 * Reads the status action once, and once more when the task continued as
 * new. A missing, slow or failing source returns `undefined`. The call does
 * not throw.
 */
export async function refreshTask(
  deps: RefreshDeps,
  args: {
    snapshot: AsyncTaskSnapshot;
    ctx: CallContext;
    signal: AbortSignal;
  },
): Promise<AsyncTaskSnapshot | undefined> {
  const source = deps.sources.find(item => item.id === args.snapshot.sourceId);
  if (!source) return undefined;
  try {
    const listed = await deps.inner.list(args.ctx);
    const tool = listed.find(item => item.id === source.statusAction);
    if (!tool || tool.readOnly !== true) {
      deps.logger.warn('async task status was skipped', {
        reason: 'not-readable',
      });
      return undefined;
    }
    const policy = decidePolicy(tool, await deps.policy());
    if (policy !== 'allow') {
      deps.logger.warn('async task status was skipped', {
        reason: 'not-allowed',
      });
      return undefined;
    }
    const secrets = collectSecrets(args.ctx.principal);
    const first = await readStatus(deps, source, args.snapshot, tool, args);
    if (!first) return undefined;
    const raw = first.followRunId
      ? (await readStatus(deps, source, first.snapshot, tool, args))
          ?.snapshot ?? first.snapshot
      : first.snapshot;
    return publicAsyncTask(redactCredentials(raw, secrets));
  } catch (error) {
    if (args.signal.aborted) {
      deps.logger.warn('async task status was skipped', {
        reason: 'timeout',
      });
      return undefined;
    }
    deps.logger.warn('async task status was skipped', {
      reason: error instanceof Error ? error.name : 'failed',
    });
    return undefined;
  }
}

async function readStatus(
  deps: RefreshDeps,
  source: AsyncTaskSourceConfig,
  snapshot: AsyncTaskSnapshot,
  tool: ToolDescriptor,
  args: { ctx: CallContext; signal: AbortSignal },
): Promise<{ snapshot: AsyncTaskSnapshot; followRunId?: string } | undefined> {
  const input = statusInputOf(snapshot, source);
  if (containsCredential(input, collectSecrets(args.ctx.principal))) {
    deps.logger.warn('async task status was skipped', {
      reason: 'credential',
    });
    return undefined;
  }
  const call: ToolCallItem = {
    kind: 'tool_call',
    sessionId: args.ctx.sessionId,
    runId: args.ctx.runId,
    seq: 0,
    createdAt: deps.clock.now().toISOString(),
    callId: `async-status-${snapshot.taskId}`,
    toolId: source.statusAction,
    input,
    schemaHash: tool.schemaHash,
    policy: 'allow',
    readOnly: true,
    step: 0,
    position: 0,
  };
  const output = await deps.inner.execute(call, args.ctx, {
    signal: args.signal,
  });
  if (output.status !== 'ok') {
    deps.logger.warn('async task status was skipped', {
      reason: output.status,
    });
    return undefined;
  }
  return mapStatusOutput({
    current: snapshot,
    output: output.output,
    source,
    now: deps.clock.now().toISOString(),
  });
}
