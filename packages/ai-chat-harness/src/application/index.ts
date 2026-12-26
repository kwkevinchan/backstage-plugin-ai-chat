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

export { AdvanceRun } from './AdvanceRun';
export type {
  AdvanceRunDeps,
  AdvanceRunRequest,
  ToolLoadingOptions,
} from './types';
export type { HarnessEvent, RunOutcome } from './events';
export type { ModelFailureReason } from './modelFailure';
export type { Clock } from './ports/Clock';
export {
  emptyExtensions,
  type AiChatHarnessExtensionPoint,
  type BeforeToolCallDecision,
  type ContextProvider,
  type Extensions,
  type HookName,
  type HookRegistry,
  type Hooks,
  type RunSummary,
  type Skill,
  type SkillProvider,
  type StepContext,
  type ToolCall,
  type ToolResult,
} from './ports/extensions';
export { CONTEXT_PROVIDER_TIMEOUT_MS } from './steps/contextProviders';
export {
  DESCRIBE_PORTAL_TOOL_ID,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
} from './builtInToolIds';
export { planContextProvider, updatePlanDescriptor } from './steps/plan';
export { describePortalDescriptor } from './steps/portal';
export { readCurrentPageDescriptor } from './steps/readCurrentPage';
export {
  SKILL_PROVIDER_TIMEOUT_MS,
  loadSkillDescriptor,
  resolveAgentSkills,
  resolveStepSkills,
} from './steps/skills';
export { loadToolsDescriptor } from './toolLoading/loadTools';
export {
  partitionToolsForLoading,
  resolveRevealedTools,
  type RevealedToolsResult,
  type ToolLoadingPartition,
} from './toolLoading/revealedTools';
export type { IdGenerator } from './ports/IdGenerator';
export type { ItemDraft, ItemLog, RunFence } from './ports/ItemLog';
export type {
  ModelChunk,
  ModelClient,
  ModelFinishReason,
  ModelImageData,
  ModelStreamOptions,
  ReasoningEffort,
} from './ports/ModelClient';
export type { ModelInputLog, StepModelInput } from './ports/ModelInputLog';
export type { RunControl } from './ports/RunControl';
export type {
  ContextProviderRecord,
  ContextProviderStatus,
  ModelCallOutcome,
  ModelCallRecord,
  RunObserver,
  ToolCallRecord,
  ToolDeniedReason,
  ToolLoadingRecord,
} from './ports/RunObserver';
export type {
  CallContext,
  ToolGateway,
  ToolOutput,
  ValidationResult,
} from './ports/ToolGateway';
