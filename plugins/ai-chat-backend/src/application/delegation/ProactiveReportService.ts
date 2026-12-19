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

import type { Clock } from '@kwkevinchan/ai-chat-harness';
import { buildProactiveReportPlan } from '../../domain';
import type {
  DelegationAsyncTaskBinding,
  DelegationRepository,
  Logger,
} from '../ports';
import type { DelegationGrantService } from './DelegationGrantService';

export type ProactiveReportServiceOptions = {
  delegations: Pick<
    DelegationRepository,
    | 'findProactiveChainByTask'
    | 'markDelegationReporting'
    | 'updateAsyncTaskBinding'
  >;
  grants: Pick<DelegationGrantService, 'issueGrant' | 'revokeChain'>;
  /** Starts the report run of a session when its main conversation is free. */
  dispatchReports: (sessionId: string) => Promise<unknown>;
  /**
   * Rebuilds the status-action input of a task from its current ids. The
   * ids change when a Temporal workflow continues as new.
   */
  rebuildStatusInput?: (
    sourceId: string,
    taskId: string,
    ids: Readonly<Record<string, string>>,
  ) => DelegationAsyncTaskBinding['input'] | undefined;
  clock: Clock;
  logger: Logger;
  circuitBreakerLimit: number;
  /** The identity provider's SSO Session Max for signed-in users. */
  ssoSessionMaxSeconds: number;
  /** The longest the watchdog keeps watching a task. */
  watchMaxAgeSeconds: number;
};

export type IssueProactiveReportInput = {
  sessionId: string;
  ownerRef: string;
  /** The identity-provider token of the request that dispatched the task. */
  subjectToken: string;
  binding: DelegationAsyncTaskBinding;
  signal?: AbortSignal;
};

/**
 * Issues and triggers the proactive report of an asynchronous task.
 *
 * A task dispatched from a user-present request gets a fixed one-step
 * delegation. It waits, without running anything, until the watchdog sees the
 * task end. Then it moves to `reporting` and the scheduler opens a report run
 * in the main conversation.
 */
export class ProactiveReportService {
  constructor(private readonly options: ProactiveReportServiceOptions) {}

  /** Issues the waiting chain. Returns false when one already exists. */
  async issue(input: IssueProactiveReportInput): Promise<boolean> {
    const existing = await this.options.delegations.findProactiveChainByTask?.({
      rootSessionId: input.sessionId,
      taskId: input.binding.taskId,
    });
    if (existing) return false;

    const now = this.options.clock.now();
    const ttlSeconds = Math.max(
      60,
      Math.min(
        this.options.ssoSessionMaxSeconds,
        this.options.watchMaxAgeSeconds,
      ),
    );
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
    const plan = buildProactiveReportPlan({
      statusToolId: input.binding.toolId,
      taskId: input.binding.taskId,
      ttlSeconds,
      expiresAt,
    });
    await this.options.grants.issueGrant({
      rootSessionId: input.sessionId,
      ownerRef: input.ownerRef,
      subjectToken: input.subjectToken,
      useCase: 'proactive_report',
      approvalMode: 'fixed_template',
      planJson: JSON.stringify(plan),
      budget: plan.budget,
      circuitBreakerLimit: this.options.circuitBreakerLimit,
      expiresAt,
      asyncTask: input.binding,
      signal: input.signal,
    });
    return true;
  }

  /**
   * Called when the watchdog sees the task end. Moves the waiting chain to
   * `reporting` and asks the scheduler to open the report run. Returns true
   * when a report was triggered.
   */
  async onTaskTerminal(input: {
    sessionId: string;
    taskId: string;
    ids?: Readonly<Record<string, string>>;
  }): Promise<boolean> {
    const found = await this.options.delegations.findProactiveChainByTask?.({
      rootSessionId: input.sessionId,
      taskId: input.taskId,
    });
    if (!found) return false;
    const nowIso = this.options.clock.now().toISOString();

    const binding = found.chain.asyncTask;
    if (binding && input.ids) {
      const rebuilt = this.options.rebuildStatusInput?.(
        binding.sourceId,
        binding.taskId,
        input.ids,
      );
      if (rebuilt && Object.keys(rebuilt).length > 0) {
        await this.options.delegations.updateAsyncTaskBinding?.({
          chainId: found.chain.id,
          binding: { ...binding, input: rebuilt },
          nowIso,
        });
      }
    }

    const transitioned =
      await this.options.delegations.markDelegationReporting?.({
        chainId: found.chain.id,
        delegationId: found.delegation.id,
        nowIso,
      });
    if (!transitioned) return false;
    await this.options.dispatchReports(input.sessionId);
    return true;
  }

  /**
   * Drops a waiting chain whose report is no longer wanted: the user already
   * saw the result, or the task is no longer watched.
   */
  async discard(input: {
    sessionId: string;
    taskId: string;
    reason: string;
  }): Promise<boolean> {
    const found = await this.options.delegations.findProactiveChainByTask?.({
      rootSessionId: input.sessionId,
      taskId: input.taskId,
    });
    if (!found) return false;
    await this.options.grants.revokeChain({
      chainId: found.chain.id,
      status: 'cancelled',
      endReason: input.reason,
    });
    return true;
  }
}
