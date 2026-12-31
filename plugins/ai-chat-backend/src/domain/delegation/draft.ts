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

import type { JsonObject } from '@kwkevinchan/ai-chat-harness';
import type {
  DelegationBudget,
  DelegationBudgetLimit,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { ReusableWorkspace } from './workspace';

/**
 * Sanitized tool descriptor passed into plan drafting. The text of remote MCP
 * servers is deliberately omitted so untrusted text cannot influence drafting.
 */
export type DraftAvailableTool = {
  id: string;
  readOnly: boolean;
  category?: string;
  /**
   * The summary of a Backstage action, or the text that the administrator set
   * for the tool. Never the description of a remote MCP server.
   */
  summary?: string;
};

/** Administrator upper-bound template for plan clamping. */
export type PlanUpperBoundTemplate = {
  allowedTools: readonly string[];
  directWriteTools: readonly string[];
  maxPlanTtlSeconds: number;
  budget: DelegationBudget;
};

/**
 * Strictly typed inputs to the isolated plan drafting call.
 *
 * Deliberately excludes tool outputs, context provider text, attachments, and
 * page snapshots at the type level. `conversation` holds the text of messages
 * only, and is set only when the draft may use more than the latest message.
 */
export type ExecutionPlanDraftInput = {
  userTurnText: string;
  upperBound: PlanUpperBoundTemplate;
  availableTools: readonly DraftAvailableTool[];
  maxStepsPerChain: DelegationBudgetLimit;
  defaultPlanTtlSeconds: number;
  denyEntities?: readonly string[];
  sessionEntityRef?: string;
  conversation?: DraftConversation;
  /** Workflows that the administrator listed and the user can read. */
  workflows?: readonly DraftWorkflow[];
  /** Workspaces of earlier delegations of the user that a plan may reuse. */
  availableWorkspaces?: readonly ReusableWorkspace[];
};

/** Recent messages of the user and the assistant, oldest first. */
export type DraftConversation = {
  messages: Array<{ from: 'user' | 'assistant'; text: string }>;
  /** True when older text was left out. */
  truncated: boolean;
};

/** A catalog workflow as the drafting model sees it. */
export type DraftWorkflow = {
  entityRef: string;
  title?: string;
  description?: string;
  /** Schema of the `input` of a step that starts it. */
  inputSchema?: JsonObject;
};

/** Raw unvalidated plan candidate returned by the drafting model. */
export type RawExecutionPlanDraft = {
  goal: string;
  workspaceId?: string;
  steps: Array<{
    id?: string;
    title: string;
    dod: string;
    kind?: 'agent' | 'workflow';
    entityRef?: string;
    requiresApproval?: boolean;
    instructions?: string;
    role?: 'researcher' | 'coder';
    repo?: string;
    baseBranch?: string;
    verifyCommands?: string[];
    verifyCwd?: string;
    publishPr?: boolean;
    prTitle?: string;
    input?: JsonObject;
  }>;
  allowedTools: string[];
  directWriteTools: string[];
  budget?: Partial<DelegationBudget>;
  ttlSeconds?: number;
};
