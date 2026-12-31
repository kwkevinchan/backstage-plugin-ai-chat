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

import { createExtensionPoint } from '@backstage/backend-plugin-api';

/**
 * Versioned JSON Schema contract frozen from a target workflow catalog entity.
 *
 * @public
 */
export interface DelegationWorkflowContract {
  version: string;
  operations: Array<{
    name: string;
    description?: string;
    inputSchema?: Record<string, unknown>;
    outputSchema?: Record<string, unknown>;
  }>;
}

/**
 * Resolved workflow target frozen into a confirmed delegation plan step.
 *
 * @public
 */
export interface DelegationTargetSpec {
  entityRef: string;
  workflowType: string;
  taskQueue: string;
  operation?: string;
  contractVersion?: string;
  contract?: DelegationWorkflowContract;
  passWorkspaceLease?: boolean;
}

/**
 * Brief carried from the initiating conversation into a delegation workflow.
 *
 * @public
 */
export interface DelegationWorkflowBrief {
  instructions: string;
  userMessage?: string;
  memorySnippets?: string[];
  skills?: string[];
  attachments?: Array<{
    name: string;
    content?: string;
    url?: string;
  }>;
}

/**
 * Step definition sent to the external delegation workflow orchestrator.
 *
 * @public
 */
export type DelegationWorkflowStepSpec =
  | {
      kind: 'agent';
      id: string;
      title: string;
      entityRef?: string;
      dod?: string;
      requiresApproval?: boolean;
      instructions: string;
      role?: 'researcher' | 'coder';
      repo?: string;
      baseBranch?: string;
      verifyCommands?: string[];
      verifyCwd?: string;
      publishPr?: boolean;
      prTitle?: string;
    }
  | {
      kind: 'workflow';
      id: string;
      title: string;
      entityRef: string;
      dod?: string;
      requiresApproval?: boolean;
      target: DelegationTargetSpec;
      input: Record<string, unknown>;
    };

/**
 * Frozen limits and deny list passed when starting a delegation workflow.
 *
 * @public
 */
export interface DelegationWorkflowLimits {
  maxSteps: number | 'unlimited';
  maxToolCalls: number | 'unlimited';
  maxTokens: number | 'unlimited';
  maxExecutionMs: number | 'unlimited';
  approvalTimeoutMs: number;
  circuitBreakerThreshold: number;
  denyEntities: string[];
}

/**
 * Input payload used to start an external delegation workflow.
 *
 * @public
 */
export interface DelegationWorkflowStartInput {
  delegationId: string;
  owner: string;
  workspaceKey: string;
  brief: DelegationWorkflowBrief;
  workspace?: {
    workspaceId?: string;
    scratch?: boolean;
  };
  steps: DelegationWorkflowStepSpec[];
  limits: DelegationWorkflowLimits;
  planExpiresAt: number;
  createdAt: number;
  delegation?: {
    requestedBy?: string;
    approvedBy?: string;
    grant?: string;
    /** JWE compact ciphertext holding the offline refresh token (never plaintext). */
    ticket?: string;
  };
  quota?: {
    workflowId?: string;
    maxConcurrent?: number;
    exempt?: boolean;
  };
  resultDelivery?: {
    pluginId?: string;
    actionId?: string;
    conversationId: string;
  };
}

/**
 * Pending approval state reported by a running delegation workflow.
 *
 * @public
 */
export interface DelegationPendingApprovalSnapshot {
  stepId: string;
  title: string;
  entityRef?: string;
  dod?: string;
  input?: unknown;
  inputHash?: string;
  selfAdded?: boolean;
  repo?: string;
  baseBranch?: string;
  publishPr?: boolean;
  prTitle?: string;
  requestedAt: number;
  expiresAt: number;
}

/**
 * Child workflow of a delegation that waits for an approval of its own.
 *
 * @public
 */
export interface DelegationChildApprovalSnapshot {
  workflowId: string;
  runId?: string;
  workflowType?: string;
  namespace?: string;
}

/**
 * Step execution outcome reported by a delegation workflow.
 *
 * @public
 */
export interface DelegationStepOutcomeSnapshot {
  stepId: string;
  title: string;
  kind: 'agent' | 'workflow';
  entityRef?: string;
  status: 'completed' | 'failed' | 'rejected' | 'skipped';
  summary?: string;
  output?: unknown;
  error?: string;
  usedTokens: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
  toolCalls: number;
  durationMs: number;
}

/**
 * Finalized result payload reported by a delegation workflow.
 *
 * @public
 */
export interface DelegationWorkflowFinalResult {
  delegationId: string;
  owner: string;
  status:
    | 'completed'
    | 'failed'
    | 'stopped'
    | 'cancelled'
    | 'timed_out'
    | 'expired';
  reason?: string;
  summary: string;
  workspaceId?: string;
  sessionId?: string;
  steps: DelegationStepOutcomeSnapshot[];
  usedTokens: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
  toolCalls: number;
  executionMs: number;
  circuitBreakerTripped: boolean;
  circuitBreakerTrippedAt?: number;
  lostWorktreeStepId?: string;
  resultDelivered?: boolean;
  deliveryError?: string;
}

/**
 * Live status snapshot queried from a delegation workflow.
 *
 * @public
 */
export interface DelegationWorkflowStatusSnapshot {
  delegationId: string;
  owner: string;
  status:
    | 'queued'
    | 'running'
    | 'waiting_approval'
    | 'completed'
    | 'failed'
    | 'stopped'
    | 'cancelled'
    | 'timed_out'
    | 'expired';
  workspaceId?: string;
  sessionId?: string;
  queuedForQuota: boolean;
  waitingForApproval?: DelegationPendingApprovalSnapshot;
  waitingForChildApproval?: DelegationChildApprovalSnapshot;
  currentStepIndex: number;
  totalSteps: number;
  completedSteps: number;
  failedSteps: number;
  consecutiveFailures: number;
  circuitBreakerTripped: boolean;
  circuitBreakerTrippedAt?: number;
  usedTokens: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
  toolCalls: number;
  executionMs: number;
  planExpiresAt: number;
  appendedMessages: Array<{
    message: string;
    from?: string;
    sentAt: string;
  }>;
  resultFinalized: boolean;
  finalResult?: DelegationWorkflowFinalResult;
}

/**
 * Result of starting a delegation workflow.
 *
 * @public
 */
export interface DelegationWorkflowStartResult {
  workflowId: string;
  runId: string;
  taskQueue: string;
  namespace: string;
}

/**
 * Backend client interface implemented by an optional delegation orchestrator
 * module (such as `@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation`)
 * so the core AI chat backend plugin does not depend on Temporal directly.
 *
 * @public
 */
export interface DelegationWorkflowClient {
  startDelegation(params: {
    workflowId: string;
    taskQueue?: string;
    input: DelegationWorkflowStartInput;
  }): Promise<DelegationWorkflowStartResult>;

  getStatus(params: {
    workflowId: string;
  }): Promise<DelegationWorkflowStatusSnapshot | undefined>;

  approveStep(params: {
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
  }>;

  appendMessage(params: {
    workflowId: string;
    message: string;
    from?: string;
    sentAt?: string;
  }): Promise<{
    accepted: true;
    totalMessages: number;
  }>;

  stopDelegation(params: {
    workflowId: string;
    reason?: string;
    stoppedBy?: string;
  }): Promise<{
    accepted: true;
  }>;
}

/**
 * Extension point through which an optional backend module registers a
 * {@link DelegationWorkflowClient} (for example backed by Temporal) for the
 * AI chat backend plugin.
 *
 * @public
 */
export interface AiChatDelegationExtensionPoint {
  setWorkflowClient(client: DelegationWorkflowClient): void;
}

/**
 * Extension point for registering the external delegation workflow client.
 *
 * @public
 */
export const aiChatDelegationExtensionPoint =
  createExtensionPoint<AiChatDelegationExtensionPoint>({
    id: 'ai-chat.delegation',
  });
