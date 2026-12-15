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

/**
 * Extension point for backend modules of the AI chat. The types are defined
 * in the harness and re-exported here, so a module does not import the
 * harness or the backend plugin.
 *
 * This version exposes `addAgent`, `addAgentRuntime`, `addContextProvider`,
 * `addHook`, `addModelClient`, `addModelProvider`, `addSkill` and
 * `addSkillProvider`.
 *
 * @packageDocumentation
 */

export { aiChatHarnessExtensionPoint } from './extensionPoint';
export {
  aiChatRunItemsExtensionPoint,
  type AiChatRunItems,
  type AiChatRunItemsExtensionPoint,
  type AiChatRunItemsReader,
} from './runItems';
export type { Item } from '@kwkevinchan/ai-chat-harness';
export type { AiChatBackendExtensionPoint } from './extensionPoint';
export {
  DEFAULT_AGENT_RUNTIME,
  type AgentRuntime,
  type AgentRuntimeCapabilities,
  type AgentRuntimeTurnInput,
  type AiChatAgentRuntimes,
  type ExternalRuntimeAsyncTaskStatus,
  type ExternalRuntimeEvent,
} from './agentRuntime';
export {
  DEFAULT_MODEL_PROVIDER,
  type AiChatModelProviders,
  type ModelProviderFactory,
  type ModelProviderSettings,
} from './modelProvider';
export {
  assertSafeExternalUrl,
  createSafeExternalFetch,
  isBlockedIpAddress,
  safeExternalFetch,
  sanitizeErrorForLog,
  urlForLog,
  type DnsLookupFn,
  type SafeExternalFetchOptions,
  type SafeExternalUrlOptions,
} from './safeExternalUrl';

export type {
  AgentDefinition,
  AiChatHarnessExtensionPoint,
  BeforeToolCallDecision,
  ContextProvider,
  HookName,
  Hooks,
  ModelChunk,
  ModelClient,
  ModelImage,
  ModelImageData,
  ModelInput,
  ModelMessage,
  ModelStreamOptions,
  ModelToolCall,
  PlanningMode,
  RunSummary,
  Skill,
  SkillProvider,
  StepContext,
  ToolCall,
  ToolDescriptor,
  ToolResult,
} from '@kwkevinchan/ai-chat-harness';
