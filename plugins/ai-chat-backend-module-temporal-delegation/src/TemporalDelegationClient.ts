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

import type { Config } from '@backstage/config';
import type { LoggerService } from '@backstage/backend-plugin-api';
import type {
  DelegationChildApprovalSnapshot,
  DelegationWorkflowClient,
  DelegationWorkflowStartInput,
  DelegationWorkflowStartResult,
  DelegationWorkflowStatusSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { Client, Connection } from '@temporalio/client';

/**
 * Resolved Temporal settings for {@link TemporalDelegationClient}.
 *
 * @public
 */
export interface TemporalDelegationConfig {
  address: string;
  namespace: string;
  taskQueue: string;
  workflowType: string;
  tls: boolean;
  apiKey?: string;
}

/**
 * Reads `aiChat.delegation.temporal` configuration with defaults.
 *
 * @public
 */
export function readTemporalDelegationConfig(
  config: Config,
): TemporalDelegationConfig {
  const base = 'aiChat.delegation.temporal';
  const address =
    config.getOptionalString(`${base}.address`)?.trim() || 'localhost:7233';
  const namespace =
    config.getOptionalString(`${base}.namespace`)?.trim() || 'default';
  const taskQueue =
    config.getOptionalString(`${base}.taskQueue`)?.trim() || 'code-agent';
  const workflowType =
    config.getOptionalString(`${base}.workflowType`)?.trim() ||
    'delegationWorkflow';
  const tls = config.getOptionalBoolean(`${base}.tls`) ?? false;
  const apiKey =
    config.getOptionalString(`${base}.apiKey`)?.trim() || undefined;
  return {
    address,
    namespace,
    taskQueue,
    workflowType,
    tls,
    ...(apiKey ? { apiKey } : {}),
  };
}

/**
 * Minimal Temporal client interface used by {@link TemporalDelegationClient}
 * (injectable in tests).
 *
 * @public
 */
export interface TemporalClientLike {
  workflow: {
    start(
      workflowType: string,
      options: {
        taskQueue: string;
        workflowId: string;
        args: unknown[];
      },
    ): Promise<{ workflowId: string; firstExecutionRunId: string }>;
    getHandle(
      workflowId: string,
      runId?: string,
    ): {
      query<T>(queryName: string): Promise<T>;
      describe?(): Promise<{
        status?: { name?: string };
        raw?: {
          pendingChildren?: Array<{
            workflowId?: string | null;
            runId?: string | null;
            workflowTypeName?: string | null;
          }> | null;
        };
        searchAttributes?: Record<string, unknown>;
        typedSearchAttributes?: {
          getAll(): Array<{ key: { name: string }; value: unknown }>;
        };
      }>;
      executeUpdate<T>(
        updateName: string,
        options: { args: unknown[] },
      ): Promise<T>;
    };
  };
}

/**
 * Options for {@link TemporalDelegationClient}.
 *
 * @public
 */
export interface TemporalDelegationClientOptions {
  config: TemporalDelegationConfig;
  logger: LoggerService;
  /** Optional custom factory used in tests instead of opening a real gRPC connection. */
  connect?: () => Promise<{
    client: TemporalClientLike;
    close: () => Promise<void>;
  }>;
}

const ACTIVE_SNAPSHOT_STATUSES = new Set([
  'queued',
  'running',
  'waiting_approval',
]);

/** How many pending child workflows one status read looks at. */
const MAX_CHILD_APPROVAL_CHECKS = 5;

type WorkflowDescription = Awaited<
  ReturnType<
    NonNullable<
      ReturnType<TemporalClientLike['workflow']['getHandle']>['describe']
    >
  >
>;

/** Whether the search attribute `ApprovalPending` of a workflow is true. */
function isApprovalPending(desc: WorkflowDescription): boolean {
  const value = desc.searchAttributes?.ApprovalPending;
  if (value === true || (Array.isArray(value) && value[0] === true)) {
    return true;
  }
  return Boolean(
    desc.typedSearchAttributes
      ?.getAll()
      .some(pair => pair.key.name === 'ApprovalPending' && pair.value === true),
  );
}

function mapClosedExecutionStatus(
  statusName: string | undefined,
): 'cancelled' | 'timed_out' | 'failed' | undefined {
  switch (statusName) {
    case 'CANCELED':
      return 'cancelled';
    case 'TIMED_OUT':
      return 'timed_out';
    case 'TERMINATED':
    case 'FAILED':
    case 'COMPLETED':
      return 'failed';
    default:
      return undefined;
  }
}

function isNotFoundError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === 'WorkflowNotFoundError' || /not found/i.test(error.message)
  );
}

/**
 * `DelegationWorkflowClient` implementation backed by `@temporalio/client`.
 * Connects lazily on first use and closes cleanly on Backstage shutdown.
 *
 * @public
 */
export class TemporalDelegationClient implements DelegationWorkflowClient {
  readonly #config: TemporalDelegationConfig;
  readonly #logger: LoggerService;
  readonly #connectFn: () => Promise<{
    client: TemporalClientLike;
    close: () => Promise<void>;
  }>;
  #pending?: Promise<{
    client: TemporalClientLike;
    close: () => Promise<void>;
  }>;

  constructor(options: TemporalDelegationClientOptions) {
    this.#config = options.config;
    this.#logger = options.logger;
    this.#connectFn =
      options.connect ??
      (async () => {
        const connection = await Connection.connect({
          address: this.#config.address,
          ...(this.#config.tls ? { tls: true } : {}),
          ...(this.#config.apiKey
            ? {
                metadata: {
                  authorization: `Bearer ${this.#config.apiKey}`,
                },
              }
            : {}),
        });
        const client = new Client({
          connection,
          namespace: this.#config.namespace,
        });
        return {
          client: client as unknown as TemporalClientLike,
          close: () => connection.close(),
        };
      });
  }

  async #getClient(): Promise<TemporalClientLike> {
    if (!this.#pending) {
      this.#pending = this.#connectFn().catch(err => {
        this.#pending = undefined;
        throw err;
      });
    }
    return (await this.#pending).client;
  }

  async startDelegation(params: {
    workflowId: string;
    taskQueue?: string;
    input: DelegationWorkflowStartInput;
  }): Promise<DelegationWorkflowStartResult> {
    const client = await this.#getClient();
    const taskQueue = params.taskQueue?.trim() || this.#config.taskQueue;
    const handle = await client.workflow.start(this.#config.workflowType, {
      taskQueue,
      workflowId: params.workflowId,
      args: [params.input],
    });
    return {
      workflowId: handle.workflowId,
      runId: handle.firstExecutionRunId,
      taskQueue,
      namespace: this.#config.namespace,
    };
  }

  async getStatus(params: {
    workflowId: string;
  }): Promise<DelegationWorkflowStatusSnapshot | undefined> {
    const client = await this.#getClient();
    const handle = client.workflow.getHandle(params.workflowId);
    try {
      const snapshot = await handle.query<DelegationWorkflowStatusSnapshot>(
        'delegationStatus',
      );
      if (
        snapshot &&
        ACTIVE_SNAPSHOT_STATUSES.has(snapshot.status) &&
        handle.describe
      ) {
        try {
          const desc = await handle.describe();
          const closedStatus = mapClosedExecutionStatus(desc?.status?.name);
          if (closedStatus) {
            return {
              ...snapshot,
              status: closedStatus,
              resultFinalized: false,
            };
          }
          if (snapshot.status === 'running' && !snapshot.waitingForApproval) {
            const child = await this.#findChildAwaitingApproval(
              client,
              desc?.raw?.pendingChildren,
            );
            if (child) {
              return {
                ...snapshot,
                status: 'waiting_approval',
                waitingForChildApproval: child,
              };
            }
          }
        } catch {
          // Keep the query snapshot if describe is transiently unavailable.
        }
      }
      return snapshot;
    } catch (error) {
      if (isNotFoundError(error)) {
        return undefined;
      }
      if (handle.describe) {
        try {
          const desc = await handle.describe();
          const closedStatus = mapClosedExecutionStatus(desc?.status?.name);
          if (closedStatus) {
            return {
              delegationId: '',
              owner: '',
              status: closedStatus,
              queuedForQuota: false,
              currentStepIndex: 0,
              totalSteps: 0,
              completedSteps: 0,
              failedSteps: 0,
              consecutiveFailures: 0,
              circuitBreakerTripped: false,
              usedTokens: 0,
              toolCalls: 0,
              executionMs: 0,
              planExpiresAt: 0,
              appendedMessages: [],
              resultFinalized: false,
            };
          }
        } catch (describeErr) {
          if (isNotFoundError(describeErr)) {
            return undefined;
          }
        }
      }
      throw error;
    }
  }

  /**
   * The first pending child workflow that waits for an approval. A child that
   * cannot be described is skipped.
   */
  async #findChildAwaitingApproval(
    client: TemporalClientLike,
    pendingChildren: NonNullable<WorkflowDescription['raw']>['pendingChildren'],
  ): Promise<DelegationChildApprovalSnapshot | undefined> {
    const found = await Promise.all(
      (pendingChildren ?? [])
        .slice(0, MAX_CHILD_APPROVAL_CHECKS)
        .map(async child => {
          const { workflowId, runId, workflowTypeName } = child;
          if (!workflowId) return undefined;
          try {
            const desc = await client.workflow
              .getHandle(workflowId, runId || undefined)
              .describe?.();
            if (!desc || !isApprovalPending(desc)) return undefined;
          } catch {
            return undefined;
          }
          return {
            workflowId,
            ...(runId ? { runId } : {}),
            ...(workflowTypeName ? { workflowType: workflowTypeName } : {}),
            namespace: this.#config.namespace,
          };
        }),
    );
    return found.find(child => child !== undefined);
  }

  async approveStep(params: {
    workflowId: string;
    stepId: string;
    decision: 'approve' | 'reject';
    reason?: string;
    decidedBy?: string;
    inputHash?: string;
  }): Promise<{
    accepted: true;
    stepId: string;
    decision: 'approve' | 'reject';
  }> {
    const client = await this.#getClient();
    return client.workflow
      .getHandle(params.workflowId)
      .executeUpdate('approveStep', {
        args: [
          {
            stepId: params.stepId,
            decision: params.decision,
            ...(params.reason ? { reason: params.reason } : {}),
            ...(params.decidedBy ? { decidedBy: params.decidedBy } : {}),
            ...(params.inputHash ? { inputHash: params.inputHash } : {}),
          },
        ],
      });
  }

  async appendMessage(params: {
    workflowId: string;
    message: string;
    from?: string;
    sentAt?: string;
  }): Promise<{ accepted: true; totalMessages: number }> {
    const client = await this.#getClient();
    return client.workflow
      .getHandle(params.workflowId)
      .executeUpdate('appendMessage', {
        args: [
          {
            message: params.message,
            ...(params.from ? { from: params.from } : {}),
            ...(params.sentAt ? { sentAt: params.sentAt } : {}),
          },
        ],
      });
  }

  async stopDelegation(params: {
    workflowId: string;
    reason?: string;
    stoppedBy?: string;
  }): Promise<{ accepted: true }> {
    const client = await this.#getClient();
    return client.workflow
      .getHandle(params.workflowId)
      .executeUpdate('stopDelegation', {
        args: [
          {
            ...(params.reason ? { reason: params.reason } : {}),
            ...(params.stoppedBy ? { stoppedBy: params.stoppedBy } : {}),
          },
        ],
      });
  }

  async close(): Promise<void> {
    if (!this.#pending) return;
    try {
      const conn = await this.#pending;
      await conn.close();
    } catch (error) {
      this.#logger.warn('Failed to close Temporal delegation connection', {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      this.#pending = undefined;
    }
  }
}
