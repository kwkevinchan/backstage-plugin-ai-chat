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
  DelegationWorkflowClient,
  DelegationWorkflowStartInput,
  DelegationWorkflowStartResult,
  DelegationWorkflowStatusSnapshot,
  DelegationWorkflowStepSpec,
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
    getHandle(workflowId: string): {
      query<T>(queryName: string): Promise<T>;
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
    try {
      return await client.workflow
        .getHandle(params.workflowId)
        .query<DelegationWorkflowStatusSnapshot>('delegationStatus');
    } catch (error) {
      if (isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async approveStep(params: {
    workflowId: string;
    stepId: string;
    decision: 'approve' | 'reject';
    reason?: string;
    decidedBy?: string;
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
          },
        ],
      });
  }

  async addStep(params: {
    workflowId: string;
    step: DelegationWorkflowStepSpec;
    addedBy?: string;
  }): Promise<{ accepted: true; stepId: string; totalSteps: number }> {
    const client = await this.#getClient();
    return client.workflow
      .getHandle(params.workflowId)
      .executeUpdate('addStep', {
        args: [
          {
            step: params.step,
            ...(params.addedBy ? { addedBy: params.addedBy } : {}),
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
