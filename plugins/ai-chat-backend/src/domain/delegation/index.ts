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

export {
  evaluateAutoApproveEligibility,
  FORBIDDEN_AUTO_APPROVE_TOOL_CATEGORIES,
  type DelegationPlanOrigin,
  type PlanAutoApproveTemplate,
} from './autoApprove';
export type {
  DraftAvailableTool,
  DraftConversation,
  DraftWorkflow,
  ExecutionPlanDraftInput,
  PlanUpperBoundTemplate,
  RawExecutionPlanDraft,
} from './draft';
export { lowerLimit } from './limits';
export { matchesEntityDenyList, matchesToolPattern } from './matching';
export {
  planHasWorkflowSteps,
  planRequiresWriteScope,
  sanitizeAndClampPlan,
} from './plan';
export type {
  DelegationGrantConfig,
  DelegationOfflineAuthConfig,
  DelegationOfflineDegradedReason,
} from './settings';
export {
  DEFAULT_REUSABLE_WORKSPACES,
  DEFAULT_WORKSPACE_IDLE_TTL_DAYS,
  DEFAULT_WORKSPACE_MAX_LIFETIME_DAYS,
  MAX_REUSABLE_WORKSPACES,
  TERMINAL_WORKSPACE_ERRORS,
  WORKSPACE_ID_RE,
  type ReusableWorkspace,
} from './workspace';
export {
  ACTIVE_DELEGATION_STATUSES,
  ENDED_DELEGATION_STATUSES,
  hasDelegationEnded,
} from './status';
