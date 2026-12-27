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
 * Frontend plugin of the AI chat for Backstage (legacy frontend system). The
 * new frontend system entry point is `/alpha`.
 *
 * @packageDocumentation
 */

export { aiChatPlugin, AiChatPage, EntityAiChatContent } from './plugin';
export { AiChatPanel } from './ui/AiChatPanel';
export { aiChatApiRef, aiChatIdpTokenApiRef } from './api';
export { createAiChatToolResultsApi } from './application/toolResultsApi';
export { createAiChatReferenceSourcesApi } from './application/referenceSourcesApi';
export type {
  A2AOAuthTarget,
  A2AOAuthTargetStatus,
  AiChatApi,
  AiChatIdpTokenApi,
  ApplyChatMemoryOrganizationRequest,
  ApplyChatMemoryOrganizationResult,
  ChatMemory,
  ChatMemoryKind,
  ChatMemoryListResponse,
  ChatMemoryOrganizeApplyChange,
  ChatMemoryOrganizeApplySource,
  ChatMemoryOrganizePreview,
  ChatMemoryOrganizePreviewChange,
  ChatMemoryOrganizeSource,
  ChatMemorySource,
  CreateChatMemoryRequest,
  McpOAuthServer,
  McpOAuthServerStatus,
  StartA2AOAuthRequest,
  StartA2AOAuthResponse,
  StartMcpOAuthRequest,
  StartMcpOAuthResponse,
  UpdateChatMemoryRequest,
} from './api';
