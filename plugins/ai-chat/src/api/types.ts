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

import { createApiRef } from '@backstage/core-plugin-api';
import type {
  ChatExpiredSession,
  ChatExpiredSessionList,
  ChatInputConfig,
  ChatItem,
  ChatModelInputList,
  ChatQueue,
  ChatQueuedMessage,
  ChatSession,
  ChatSessionDetail,
  ChatSessionList,
  ChatShare,
  ChatShareRecipientList,
  ChatTool,
  ChatToolset,
  AppendDelegationMessageRequest,
  AppendDelegationMessageResponse,
  ApproveDelegationStepRequest,
  ApproveDelegationStepResponse,
  AuthorizeDelegationDraftRequest,
  AuthorizeDelegationDraftResponse,
  ChatAttachment,
  ChatDelegationSummary,
  CreateChatSessionRequest,
  CreateChatShareRequest,
  DecideToolCallRequest,
  DelegationDraft,
  InsertChatMessageRequest,
  InsertQueuedMessageRequest,
  ProposeDelegationPlanResponse,
  QueueChatMessageRequest,
  ReorderQueueRequest,
  ResumeChatRunRequest,
  SendChatMessageRequest,
  AsyncTaskSnapshot,
  BackgroundTaskList,
  BackgroundTaskStatus,
  StartAsyncTaskRequest,
  StartAsyncTaskResponse,
  StopDelegationRequest,
  StopDelegationResponse,
  UpdateChatSessionRequest,
  UpdateChatShareRequest,
  UpdateQueuedMessageRequest,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

/**
 * The API of the chat backend. A method that answers with a stream of a run
 * returns the response as it is, so the caller reads the body while it
 * arrives; a failed request throws.
 *
 * @public
 */
export interface AiChatApi {
  /**
   * The first page of the sessions (the backend sends 50 unless `limit` says
   * less). `entityRef` keeps the sessions bound to that entity. Use
   * {@link AiChatApi.listSessionPage} to read the pages after it.
   */
  listSessions(options?: {
    query?: string;
    includeArchived?: boolean;
    entityRef?: string;
    limit?: number;
  }): Promise<ChatSession[]>;
  /**
   * One page of the sessions, and the `nextCursor` to read the one after it.
   * Pass the cursor as `cursor`, with the same other options. A page can have
   * fewer sessions than `limit` and still have a `nextCursor`; go on until it
   * is absent.
   */
  listSessionPage(options?: {
    query?: string;
    includeArchived?: boolean;
    entityRef?: string;
    limit?: number;
    cursor?: string;
  }): Promise<ChatSessionList>;
  createSession(request?: CreateChatSessionRequest): Promise<ChatSession>;
  getSession(id: string): Promise<ChatSessionDetail>;
  updateSession(
    id: string,
    request: UpdateChatSessionRequest,
  ): Promise<ChatSession>;
  deleteSession(id: string): Promise<void>;
  /** The shares of a session that are not cancelled; only its owner lists them. */
  listShares(id: string): Promise<ChatShare[]>;
  /**
   * The users and groups the caller may share a session with, from the
   * catalog, matching `q`. An empty `q` lists the first candidates.
   */
  searchShareRecipients(q: string): Promise<ChatShareRecipientList>;
  /** Shares a session, read-only, with a user or a group. */
  createShare(id: string, request: CreateChatShareRequest): Promise<ChatShare>;
  /** Changes a share; 404 when it is cancelled. */
  updateShare(
    id: string,
    shareId: string,
    request: UpdateChatShareRequest,
  ): Promise<ChatShare>;
  /** Cancels a share; 404 when it is cancelled already. */
  revokeShare(id: string, shareId: string): Promise<void>;
  /**
   * Copies a readable session into a new session owned by the caller (SH-04).
   * When `options.upToSeq` is given, only visible items with `seq <= upToSeq`
   * are copied.
   */
  forkSession(id: string, options?: { upToSeq?: number }): Promise<ChatSession>;
  /**
   * The sessions of the user that the retention removed and the backend kept
   * (SE-07), and whether it keeps any.
   */
  /**
   * One page of the expired sessions (50 unless `limit` says less). Read the
   * next page with the `nextCursor` of the answer, as `cursor`.
   */
  listExpiredSessions(options?: {
    limit?: number;
    cursor?: string;
  }): Promise<ChatExpiredSessionList>;
  /** One expired session of the user, read-only; 404 for any other. */
  getExpiredSession(id: string): Promise<ChatExpiredSession>;
  /** Copies an expired session of the user into a new session, without its images. */
  forkExpiredSession(id: string): Promise<ChatSession>;
  listToolsets(): Promise<ChatToolset[]>;
  /** The tools the session offers now, to show a call with its title and what it does. */
  listSessionTools(id: string): Promise<ChatTool[]>;
  /**
   * What the model got in each step of a run of the session, made again by
   * the backend (D-34). Only the owner can read it.
   */
  listModelInputs(id: string, runId: string): Promise<ChatModelInputList>;
  /** Starts a run: the response is its stream. */
  sendMessage(
    id: string,
    request: SendChatMessageRequest,
    signal?: AbortSignal,
  ): Promise<Response>;
  /**
   * Stores a decision. The response is JSON while other calls wait for a
   * decision, and the stream of the run when this was the last one.
   */
  decide(
    id: string,
    callId: string,
    request: DecideToolCallRequest,
    signal?: AbortSignal,
  ): Promise<Response>;
  /** Carries on a run whose decisions are all stored; `undefined` when there is nothing to carry on. */
  resume(
    id: string,
    request: ResumeChatRunRequest,
    signal?: AbortSignal,
  ): Promise<Response | undefined>;
  /** Follows the run that goes on; `undefined` when none does. */
  follow(id: string, signal?: AbortSignal): Promise<Response | undefined>;
  /** Retries the last run of the session: the response is the new run's stream. */
  retryRun(id: string, runId: string, signal?: AbortSignal): Promise<Response>;
  /** Asks the run to stop. A run that has ended is not an error. */
  cancelRun(id: string, runId: string): Promise<void>;
  /**
   * Adds a message to a run that goes on. Resolves with the stored item.
   * A run that is not `running` (any more) answers 409.
   */
  insertMessage(
    id: string,
    runId: string,
    request: InsertChatMessageRequest,
  ): Promise<ChatItem>;
  /** The messages that wait for the run to end. */
  getQueue(id: string): Promise<ChatQueue>;
  /** Queues a message while a run goes on; 409 when no run goes on or the queue is full. */
  queueMessage(
    id: string,
    request: QueueChatMessageRequest,
  ): Promise<ChatQueuedMessage>;
  updateQueuedMessage(
    id: string,
    queuedId: string,
    request: UpdateQueuedMessageRequest,
  ): Promise<ChatQueuedMessage>;
  deleteQueuedMessage(id: string, queuedId: string): Promise<void>;
  /**
   * Moves a queued message into a running run as an inserted message.
   * Resolves with the stored item; 409 when the run is not `running` or the
   * insert limit is reached, 404 when the queued message no longer exists.
   */
  insertQueuedMessage(
    id: string,
    queuedId: string,
    request: InsertQueuedMessageRequest,
  ): Promise<ChatItem>;
  /** Puts the queue in the order of `ids`, which must be every id of the queue (409 otherwise). */
  reorderQueue(id: string, request: ReorderQueueRequest): Promise<ChatQueue>;
  /**
   * Sends the first queued message as a new run: the response is its stream.
   * `undefined` when the queue is empty or a run goes on.
   */
  resumeQueue(id: string, signal?: AbortSignal): Promise<Response | undefined>;
  /**
   * Stops the run that goes on and sends this queued message as a new run: the
   * response is its stream. The message stays queued when this fails.
   */
  sendQueuedNow(
    id: string,
    queuedId: string,
    signal?: AbortSignal,
  ): Promise<Response>;
  /** What a message may carry, including whether the model reads images. */
  getInputConfig(): Promise<ChatInputConfig>;
  /**
   * Starts one async task from the direct-start form. The response is the
   * stored call, and the task snapshot when the dispatch returned one.
   */
  startAsyncTask(
    id: string,
    request: StartAsyncTaskRequest,
  ): Promise<StartAsyncTaskResponse>;
  /**
   * Sends a fresh authorization ticket to a task that is waiting for the
   * user to sign in again.
   */
  reauthAsyncTask(id: string, taskId: string): Promise<void>;
  /** Reads the latest status of one async task of a session. */
  getAsyncTask?(id: string, taskId: string): Promise<AsyncTaskSnapshot>;
  /** The background tasks of the user across all their conversations. */
  listBackgroundTasks?(options?: {
    status?: BackgroundTaskStatus | 'all';
    limit?: number;
  }): Promise<BackgroundTaskList>;
  /**
   * Uploads one image to the session. `onProgress` is called with 0 at the
   * start and with the size when the upload has finished.
   */
  uploadAttachment(
    sessionId: string,
    body: Blob,
    name: string,
    onProgress?: (loaded: number, total: number) => void,
  ): Promise<ChatAttachment>;
  /** The bytes of one image of the session. */
  readAttachment(sessionId: string, attachmentId: string): Promise<Blob>;
  /** Deletes a pending (unused, unreserved) image of the session. */
  deleteAttachment(sessionId: string, attachmentId: string): Promise<void>;
  /**
   * Lists the signed-in user's personal memories from `/api/ai-chat/memories`.
   * Returns `undefined` when the backend does not have the optional memory
   * module installed (HTTP 404).
   */
  listMemories?(): Promise<ChatMemory[] | undefined>;
  /**
   * Lists the signed-in user's personal memories along with optional usage and
   * capability metadata (`limit`, `longTermCount`, `longTermInjectedCount`,
   * `organizeEnabled`). Returns `undefined` when the optional memory module is
   * not installed (HTTP 404).
   */
  listMemoriesWithUsage?(): Promise<ChatMemoryListResponse | undefined>;
  /** Creates a stated personal memory for the signed-in user. */
  createMemory?(request: CreateChatMemoryRequest): Promise<ChatMemory>;
  /** Updates `content` and/or `kind` on one of the signed-in user's memories. */
  updateMemory?(
    id: string,
    request: UpdateChatMemoryRequest,
  ): Promise<ChatMemory>;
  /** Deletes one of the signed-in user's personal memories. */
  deleteMemory?(id: string): Promise<void>;
  /**
   * Requests a non-mutating organization preview from
   * `POST /api/ai-chat/memories/organize/preview`.
   */
  previewMemoryOrganization?(
    signal?: AbortSignal,
  ): Promise<ChatMemoryOrganizePreview>;
  /**
   * Applies user-approved memory organization changes via
   * `POST /api/ai-chat/memories/organize/apply`. Returns `{ status: 'conflict' }`
   * on HTTP 409 with the affected indices in `request.changes`.
   */
  applyMemoryOrganization?(
    request: ApplyChatMemoryOrganizationRequest,
  ): Promise<ApplyChatMemoryOrganizationResult>;
  /** Drafts an isolated delegated execution plan from the session's latest user message. */
  proposeDelegationPlan?(id: string): Promise<ProposeDelegationPlanResponse>;
  /** Lists awaiting-confirmation delegation drafts of this session. */
  listDelegationDrafts?(id: string): Promise<DelegationDraft[]>;
  /** Begins the OAuth 2.0 Authorization Code + PKCE flow for an awaiting delegation draft. */
  authorizeDelegationDraft?(
    id: string,
    draftId: string,
    request?: AuthorizeDelegationDraftRequest,
  ): Promise<AuthorizeDelegationDraftResponse>;
  /** Rejects an awaiting delegation draft without starting a workflow. */
  rejectDelegationDraft?(id: string, draftId: string): Promise<void>;
  /** Lists external delegations belonging to a session. */
  listDelegations?(id: string): Promise<ChatDelegationSummary[]>;
  /** Approves or rejects a step currently awaiting approval in a delegation workflow. */
  approveDelegationStep?(
    id: string,
    delegationId: string,
    request: ApproveDelegationStepRequest,
  ): Promise<ApproveDelegationStepResponse>;
  /** Appends an owner follow-up message to a running delegation workflow. */
  appendDelegationMessage?(
    id: string,
    delegationId: string,
    request: AppendDelegationMessageRequest,
  ): Promise<AppendDelegationMessageResponse>;
  /** Stops a running or queued delegation workflow. */
  stopDelegation?(
    id: string,
    delegationId: string,
    request?: StopDelegationRequest,
  ): Promise<StopDelegationResponse>;
  /**
   * Lists OAuth-enabled MCP servers and the signed-in user's personal
   * connection status (`GET /api/ai-chat/mcp/servers`). Returns an empty list
   * when no OAuth MCP servers are configured or the backend predates MCP OAuth.
   */
  listMcpServers?(): Promise<McpOAuthServer[]>;
  /**
   * Starts an OAuth 2.1 Authorization Code + PKCE flow for an MCP server
   * (`POST /api/ai-chat/mcp/servers/:serverId/oauth/start`).
   */
  startMcpOAuth?(
    serverId: string,
    request?: StartMcpOAuthRequest,
  ): Promise<StartMcpOAuthResponse>;
  /**
   * Disconnects an OAuth-enabled MCP server for the signed-in user, deleting
   * stored tokens and closing per-user connections
   * (`DELETE /api/ai-chat/mcp/servers/:serverId/oauth`).
   */
  disconnectMcpOAuth?(serverId: string): Promise<void>;
  /**
   * Lists OAuth-enabled A2A targets and the signed-in user's personal
   * connection state (`GET /api/ai-chat/a2a/targets`). Returns an empty array
   * when no `oauth2-user` A2A targets are configured or `module-a2a` is absent.
   */
  listA2ATargets?(): Promise<A2AOAuthTarget[]>;
  /**
   * Starts an OAuth 2.1 Authorization Code + PKCE flow for an A2A target
   * (`POST /api/ai-chat/a2a/targets/:targetId/oauth/start`).
   */
  startA2AOAuth?(
    targetId: string,
    request?: StartA2AOAuthRequest,
  ): Promise<StartA2AOAuthResponse>;
  /**
   * Disconnects an `oauth2-user` A2A target for the signed-in user
   * (`DELETE /api/ai-chat/a2a/targets/:targetId/oauth`).
   */
  disconnectA2AOAuth?(targetId: string): Promise<void>;
}

/**
 * Retention tier of a personal memory.
 *
 * @public
 */
export type ChatMemoryKind = 'short_term' | 'long_term';

/**
 * Origin of a personal memory (`stated` from explicit user input or
 * `inferred` from background extraction).
 *
 * @public
 */
export type ChatMemorySource = 'stated' | 'inferred';

/**
 * One personal memory record returned by `/api/ai-chat/memories`.
 *
 * @public
 */
export interface ChatMemory {
  id: string;
  content: string;
  source: ChatMemorySource;
  kind: ChatMemoryKind;
  pinned?: boolean;
  createdAt: string;
  lastUsedAt: string;
  expiresAt?: string;
  useCount: number;
  sourceSessionId?: string;
  sourceRunId?: string;
}

/**
 * Request body for `POST /api/ai-chat/memories`.
 *
 * @public
 */
export interface CreateChatMemoryRequest {
  content: string;
  kind?: ChatMemoryKind;
  pinned?: boolean;
}

/**
 * Request body for `PATCH /api/ai-chat/memories/:id`.
 *
 * @public
 */
export interface UpdateChatMemoryRequest {
  content?: string;
  kind?: ChatMemoryKind;
  pinned?: boolean;
}

/**
 * Response payload from `GET /api/ai-chat/memories` and successful
 * `POST /api/ai-chat/memories/organize/apply` calls. Usage and capability
 * fields are optional so older backends that return only `{ memories }` remain
 * compatible.
 *
 * @public
 */
export interface ChatMemoryListResponse {
  memories: ChatMemory[];
  limit?: number;
  longTermCount?: number;
  longTermInjectedCount?: number;
  pinnedCount?: number;
  coreUsedChars?: number;
  coreMaxChars?: number;
  organizeEnabled?: boolean;
}

/**
 * Source memory snapshot returned in a memory organization preview item.
 *
 * @public
 */
export interface ChatMemoryOrganizeSource {
  id: string;
  revision: string;
  content: string;
  source: ChatMemorySource;
  kind: ChatMemoryKind;
  pinned?: boolean;
}

/**
 * Single proposed change returned by
 * `POST /api/ai-chat/memories/organize/preview`.
 *
 * @public
 */
export type ChatMemoryOrganizePreviewChange =
  | {
      type: 'merge';
      content: string;
      reason: string;
      result: {
        source: ChatMemorySource;
        kind: ChatMemoryKind;
        pinned?: boolean;
      };
      sources: ChatMemoryOrganizeSource[];
    }
  | {
      type: 'rewrite';
      content: string;
      reason: string;
      result: {
        source: ChatMemorySource;
        kind: ChatMemoryKind;
        pinned?: boolean;
      };
      sources: ChatMemoryOrganizeSource[];
    }
  | {
      type: 'delete';
      reason: string;
      sources: ChatMemoryOrganizeSource[];
    };

/**
 * Preview result returned by `POST /api/ai-chat/memories/organize/preview`.
 *
 * @public
 */
export interface ChatMemoryOrganizePreview {
  considered: number;
  total: number;
  changes: ChatMemoryOrganizePreviewChange[];
}

/**
 * Source reference submitted in `POST /api/ai-chat/memories/organize/apply`.
 *
 * @public
 */
export interface ChatMemoryOrganizeApplySource {
  id: string;
  revision: string;
}

/**
 * Single user-approved change submitted to
 * `POST /api/ai-chat/memories/organize/apply`.
 *
 * @public
 */
export type ChatMemoryOrganizeApplyChange =
  | {
      type: 'merge';
      content: string;
      sources: ChatMemoryOrganizeApplySource[];
    }
  | {
      type: 'rewrite';
      content: string;
      sources: ChatMemoryOrganizeApplySource[];
    }
  | {
      type: 'delete';
      sources: ChatMemoryOrganizeApplySource[];
    };

/**
 * Request body for `POST /api/ai-chat/memories/organize/apply`.
 *
 * @public
 */
export interface ApplyChatMemoryOrganizationRequest {
  changes: ChatMemoryOrganizeApplyChange[];
}

/**
 * Result of {@link AiChatApi.applyMemoryOrganization}.
 *
 * @public
 */
export type ApplyChatMemoryOrganizationResult =
  | ({ status: 'applied' } & ChatMemoryListResponse)
  | {
      status: 'conflict';
      conflictIndices: number[];
      message?: string;
    };

/**
 * The API reference of the chat backend client.
 *
 * @public
 */
export const aiChatApiRef = createApiRef<AiChatApi>({
  id: 'plugin.ai-chat.service',
});

/**
 * Supplies the signed-in user's identity-provider access token. The app binds
 * this to its own sign-in API. The chat plugin does not name a provider.
 *
 * @public
 */
export interface AiChatIdpTokenApi {
  /** The current access token, or `undefined` when the user has none. */
  getAccessToken(): Promise<string | undefined>;
}

/**
 * Optional API reference for {@link AiChatIdpTokenApi}. The chat reads it
 * only when token exchange is enabled, and only on the requests that may
 * dispatch or continue a task. An app that does not bind it still starts.
 *
 * @public
 */
export const aiChatIdpTokenApiRef = createApiRef<AiChatIdpTokenApi>({
  id: 'plugin.ai-chat.idp-token',
});

/**
 * Per-user OAuth connection status for an MCP server.
 *
 * @public
 */
export type McpOAuthServerStatus =
  | 'connected'
  | 'disconnected'
  | 'reauth_required';

/**
 * OAuth-enabled MCP server entry returned by `GET /api/ai-chat/mcp/servers`.
 *
 * @public
 */
export interface McpOAuthServer {
  id: string;
  prefix: string;
  status: McpOAuthServerStatus;
  expiresAt?: string;
}

/**
 * Request body for `POST /api/ai-chat/mcp/servers/:serverId/oauth/start`.
 *
 * @public
 */
export interface StartMcpOAuthRequest {
  redirectAfter?: string;
}

/**
 * Response body for `POST /api/ai-chat/mcp/servers/:serverId/oauth/start`.
 *
 * @public
 */
export interface StartMcpOAuthResponse {
  authorizationUrl: string;
}

/**
 * Per-user OAuth connection status for an A2A target.
 *
 * @public
 */
export type A2AOAuthTargetStatus =
  | 'connected'
  | 'disconnected'
  | 'reauth_required';

/**
 * OAuth-enabled A2A target entry returned by `GET /api/ai-chat/a2a/targets`.
 *
 * @public
 */
export interface A2AOAuthTarget {
  id: string;
  status: A2AOAuthTargetStatus;
  expiresAt?: string;
  updatedAt?: string;
}

/**
 * Request body for `POST /api/ai-chat/a2a/targets/:targetId/oauth/start`.
 *
 * @public
 */
export interface StartA2AOAuthRequest {
  redirectAfter?: string;
  externalTaskId?: string;
}

/**
 * Response body for `POST /api/ai-chat/a2a/targets/:targetId/oauth/start`.
 *
 * @public
 */
export interface StartA2AOAuthResponse {
  authorizationUrl: string;
}
