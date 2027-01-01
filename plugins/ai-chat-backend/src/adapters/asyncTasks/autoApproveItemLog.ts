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
  DuplicateItem,
  LeaseLost,
  READ_CURRENT_PAGE_TOOL_ID,
  decidePolicy,
  type Item,
  type ItemDraft,
  type ItemLog,
  type PlanUpdateItem,
  type PolicySettings,
  type RunFence,
  type ToolCallItem,
} from '@kwkevinchan/ai-chat-harness';
import type { AsyncTaskSourceConfig } from '../../config/asyncTaskSource';
import type { Logger, SessionRepository } from '../../application/ports';
import { callsAwaitingDecision } from '../../domain';
import { matchesActionPattern } from '../../domain/toolset';
import { dispatchAuth } from '../tokenExchange/context';

/**
 * Item log used only by the run loop. When the session has auto approval on,
 * a pending dispatch of a source that allows it is approved in the same read
 * that the loop uses to decide the next step, under the run's lease. Other
 * tools are left waiting. A policy of deny is not approved. A second read
 * after the approval lets the same iteration run the call.
 *
 * A step that also has a tool that still needs a person is not run until that
 * tool is decided. The auto approval is already stored, and the request that
 * later carries the run on supplies the token for the exchange.
 */
export class AutoApproveItemLog implements ItemLog {
  constructor(
    private readonly deps: {
      inner: ItemLog;
      sessions: SessionRepository;
      sources: readonly AsyncTaskSourceConfig[];
      policy: () => Promise<PolicySettings>;
      logger: Logger;
    },
  ) {}

  async read(
    sessionId: string,
    opts?: { afterSeq?: number; fromLatestSummary?: boolean },
  ): Promise<Item[]> {
    const items = await this.deps.inner.read(sessionId, opts);
    if (!this.deps.sources.some(source => source.allowAutoApprove === true)) {
      return items;
    }
    const auth = dispatchAuth.current();
    if (!auth?.leaseOwner || !auth.runId || !auth.userRef) return items;
    if (auth.sessionId && auth.sessionId !== sessionId) return items;
    if (auth.manualApproval) return items;
    const pending = callsAwaitingDecision(items, auth.runId).filter(call =>
      this.eligibleSource(call),
    );
    if (pending.length === 0) return items;
    let session;
    try {
      session = await this.deps.sessions.get(sessionId);
    } catch {
      return items;
    }
    if (!session.autoApproveTasks) return items;
    const policy = await this.deps.policy();
    const approved = pending.filter(
      call =>
        decidePolicy(
          {
            id: call.toolId,
            description: '',
            inputSchema: { type: 'object' },
            schemaHash: call.schemaHash,
            readOnly: call.readOnly,
          },
          policy,
        ) !== 'deny',
    );
    if (approved.length === 0) return items;
    const decidedBy = `auto:${auth.userRef}`;
    try {
      await this.deps.inner.append(
        sessionId,
        approved.map(call => ({
          kind: 'approval' as const,
          callId: call.callId,
          decision: 'allow' as const,
          decidedBy,
        })),
        { runId: auth.runId, leaseOwner: auth.leaseOwner },
      );
    } catch (error) {
      if (!(error instanceof DuplicateItem) && !(error instanceof LeaseLost)) {
        throw error;
      }
      this.deps.logger.warn('auto approval was not stored', {
        reason: error instanceof DuplicateItem ? 'duplicate' : 'lease',
      });
    }
    return this.deps.inner.read(sessionId, opts);
  }

  latestPlanUpdate(sessionId: string): Promise<PlanUpdateItem | undefined> {
    return this.deps.inner.latestPlanUpdate(sessionId);
  }

  append(
    sessionId: string,
    drafts: ItemDraft[],
    fence: RunFence,
  ): Promise<Item[]> {
    return this.deps.inner.append(sessionId, drafts, fence);
  }

  private eligibleSource(call: ToolCallItem): boolean {
    if (call.toolId === READ_CURRENT_PAGE_TOOL_ID) return false;
    return this.deps.sources.some(
      source =>
        source.allowAutoApprove === true &&
        source.dispatchActions.some(pattern =>
          matchesActionPattern(pattern, call.toolId),
        ),
    );
  }
}
