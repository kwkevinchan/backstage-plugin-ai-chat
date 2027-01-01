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

import { DiscoveryApi, FetchApi } from '@backstage/core-plugin-api';
import type { AppLanguageApi } from '@backstage/frontend-plugin-api';
import { ResponseError } from '@backstage/errors';
import {
  chatPaths,
  type ChatExpiredSession,
  type ChatExpiredSessionList,
  type ChatInputConfig,
  type ChatItem,
  type ChatModelInputList,
  type ChatQueue,
  type ChatQueuedMessage,
  type ChatSession,
  type ChatSessionDetail,
  type ChatSessionList,
  type ChatShare,
  type ChatShareRecipientList,
  type ChatTool,
  type ChatToolset,
  type AppendDelegationMessageRequest,
  type AppendDelegationMessageResponse,
  type ApproveDelegationStepRequest,
  type ApproveDelegationStepResponse,
  type AuthorizeDelegationDraftRequest,
  type AuthorizeDelegationDraftResponse,
  type ChatAttachment,
  type ChatDelegationList,
  type ChatDelegationSummary,
  type CreateChatSessionRequest,
  type CreateChatShareRequest,
  type DecideToolCallRequest,
  type DelegationDraft,
  type InsertChatMessageRequest,
  type InsertQueuedMessageRequest,
  type ProposeDelegationPlanResponse,
  type QueueChatMessageRequest,
  type ReorderQueueRequest,
  type ResumeChatRunRequest,
  type SendChatMessageRequest,
  type AsyncTaskSnapshot,
  type BackgroundTaskList,
  type BackgroundTaskStatus,
  type StartAsyncTaskRequest,
  type StartAsyncTaskResponse,
  type StopDelegationRequest,
  type StopDelegationResponse,
  type UpdateChatSessionRequest,
  type UpdateChatShareRequest,
  type UpdateQueuedMessageRequest,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  A2AOAuthTarget,
  AiChatApi,
  AiChatIdpTokenApi,
  ApplyChatMemoryOrganizationRequest,
  ApplyChatMemoryOrganizationResult,
  ChatMemory,
  ChatMemoryListResponse,
  ChatMemoryOrganizePreview,
  CreateChatMemoryRequest,
  McpOAuthServer,
  StartA2AOAuthRequest,
  StartA2AOAuthResponse,
  StartMcpOAuthRequest,
  StartMcpOAuthResponse,
  UpdateChatMemoryRequest,
} from '../api';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** Header carrying the user's identity-provider access token for one request. */
export const AI_CHAT_IDP_TOKEN_HEADER = 'AI-Chat-IdP-Token';

/** The client of the chat backend plugin, with the sign-in of the app. */
export class AiChatClient implements AiChatApi {
  private readonly discoveryApi: DiscoveryApi;
  private readonly fetchApi: FetchApi;
  private readonly tokenExchangeEnabled: boolean;
  private readonly appLanguageApi:
    | Pick<AppLanguageApi, 'getLanguage'>
    | undefined;
  private idpTokenApi: AiChatIdpTokenApi | undefined;

  constructor(options: {
    discoveryApi: DiscoveryApi;
    fetchApi: FetchApi;
    /** When false (the default), no identity-provider token is read or sent. */
    tokenExchangeEnabled?: boolean;
    /** Where the language that goes with a message comes from. */
    appLanguageApi?: Pick<AppLanguageApi, 'getLanguage'>;
  }) {
    this.discoveryApi = options.discoveryApi;
    this.fetchApi = options.fetchApi;
    this.tokenExchangeEnabled = options.tokenExchangeEnabled === true;
    this.appLanguageApi = options.appLanguageApi;
  }

  /**
   * Remembers the app's identity-provider token API. Call this from a parent
   * layout effect so later requests of this client can read a token. Passing
   * `undefined` clears it. A failure to read a token never blocks a request.
   */
  bindIdpToken(api: AiChatIdpTokenApi | undefined): void {
    this.idpTokenApi = api;
  }

  private async request(path: string, init?: RequestInit): Promise<Response> {
    const baseUrl = await this.discoveryApi.getBaseUrl('ai-chat');
    const response = await this.fetchApi.fetch(`${baseUrl}${path}`, init);
    if (!response.ok) throw await ResponseError.fromResponse(response);
    return response;
  }

  private async idpHeader(): Promise<Record<string, string>> {
    if (!this.tokenExchangeEnabled || !this.idpTokenApi) return {};
    try {
      const token = await this.idpTokenApi.getAccessToken();
      if (!token) return {};
      return { [AI_CHAT_IDP_TOKEN_HEADER]: token };
    } catch {
      // A missing token must not stop the chat. The dispatch runs without a ticket.
      return {};
    }
  }

  private async post(
    path: string,
    body: unknown,
    signal?: AbortSignal,
    withIdp = false,
  ) {
    const idp = withIdp ? await this.idpHeader() : {};
    return this.request(path, {
      method: 'POST',
      signal,
      headers: { ...JSON_HEADERS, ...idp },
      body: JSON.stringify(body ?? {}),
    });
  }

  /**
   * Starts a sign-in at an identity provider. The backend answers with a user
   * cookie that the redirect back needs, so the request must keep cookies also
   * when the app and the backend have different origins.
   */
  private startSignIn(path: string, body: unknown) {
    return this.request(path, {
      method: 'POST',
      credentials: 'include',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    });
  }

  async listSessions(options?: {
    query?: string;
    includeArchived?: boolean;
    entityRef?: string;
    limit?: number;
  }): Promise<ChatSession[]> {
    return (await this.listSessionPage(options)).items;
  }

  async listSessionPage(options?: {
    query?: string;
    includeArchived?: boolean;
    entityRef?: string;
    limit?: number;
    cursor?: string;
  }): Promise<ChatSessionList> {
    const params = new URLSearchParams();
    if (options?.query) params.set('q', options.query);
    if (options?.includeArchived) params.set('includeArchived', 'true');
    if (options?.entityRef) params.set('entityRef', options.entityRef);
    if (options?.limit !== undefined) {
      params.set('limit', String(options.limit));
    }
    if (options?.cursor) params.set('cursor', options.cursor);
    const search = params.toString();
    const response = await this.request(
      `${chatPaths.sessions()}${search ? `?${search}` : ''}`,
    );
    return (await response.json()) as ChatSessionList;
  }

  async createSession(request?: CreateChatSessionRequest) {
    const response = await this.post(chatPaths.sessions(), request);
    return (await response.json()) as ChatSession;
  }

  async getSession(id: string) {
    const response = await this.request(chatPaths.session(id));
    return (await response.json()) as ChatSessionDetail;
  }

  async updateSession(id: string, request: UpdateChatSessionRequest) {
    const response = await this.request(chatPaths.session(id), {
      method: 'PATCH',
      headers: JSON_HEADERS,
      body: JSON.stringify(request),
    });
    return (await response.json()) as ChatSession;
  }

  async deleteSession(id: string): Promise<void> {
    await this.request(chatPaths.session(id), { method: 'DELETE' });
  }

  async listShares(id: string): Promise<ChatShare[]> {
    const response = await this.request(chatPaths.shares(id));
    return (await response.json()).items;
  }

  async searchShareRecipients(q: string): Promise<ChatShareRecipientList> {
    const query = q ? `?${new URLSearchParams({ q })}` : '';
    const response = await this.request(
      `${chatPaths.shareRecipients()}${query}`,
    );
    return (await response.json()) as ChatShareRecipientList;
  }

  async createShare(
    id: string,
    request: CreateChatShareRequest,
  ): Promise<ChatShare> {
    const response = await this.post(chatPaths.shares(id), request);
    return (await response.json()) as ChatShare;
  }

  async updateShare(
    id: string,
    shareId: string,
    request: UpdateChatShareRequest,
  ): Promise<ChatShare> {
    const response = await this.request(chatPaths.share(id, shareId), {
      method: 'PATCH',
      headers: JSON_HEADERS,
      body: JSON.stringify(request),
    });
    return (await response.json()) as ChatShare;
  }

  async revokeShare(id: string, shareId: string): Promise<void> {
    await this.request(chatPaths.share(id, shareId), { method: 'DELETE' });
  }

  async forkSession(
    id: string,
    options?: { upToSeq?: number },
  ): Promise<ChatSession> {
    const body =
      options?.upToSeq !== undefined ? { upToSeq: options.upToSeq } : {};
    const response = await this.post(chatPaths.forkSession(id), body);
    return (await response.json()) as ChatSession;
  }

  async listExpiredSessions(options?: {
    limit?: number;
    cursor?: string;
  }): Promise<ChatExpiredSessionList> {
    const params = new URLSearchParams();
    if (options?.limit !== undefined) {
      params.set('limit', String(options.limit));
    }
    if (options?.cursor) params.set('cursor', options.cursor);
    const search = params.toString();
    const response = await this.request(
      `${chatPaths.expiredSessions()}${search ? `?${search}` : ''}`,
    );
    return (await response.json()) as ChatExpiredSessionList;
  }

  async getExpiredSession(id: string): Promise<ChatExpiredSession> {
    const response = await this.request(chatPaths.expiredSession(id));
    return (await response.json()) as ChatExpiredSession;
  }

  async forkExpiredSession(id: string): Promise<ChatSession> {
    const response = await this.post(chatPaths.forkExpiredSession(id), {});
    return (await response.json()) as ChatSession;
  }

  async listToolsets(): Promise<ChatToolset[]> {
    const response = await this.request(chatPaths.toolsets());
    return (await response.json()).items;
  }

  async listSessionTools(id: string): Promise<ChatTool[]> {
    const response = await this.request(chatPaths.tools(id));
    return (await response.json()).items;
  }

  async listModelInputs(id: string, runId: string) {
    const response = await this.request(chatPaths.modelInputs(id, runId));
    return (await response.json()) as ChatModelInputList;
  }

  sendMessage(
    id: string,
    request: SendChatMessageRequest,
    signal?: AbortSignal,
  ) {
    const language = this.appLanguageApi?.getLanguage().language;
    return this.post(
      chatPaths.runs(id),
      { ...request, ...(language !== undefined && { language }) },
      signal,
      true,
    );
  }

  decide(
    id: string,
    callId: string,
    request: DecideToolCallRequest,
    signal?: AbortSignal,
  ) {
    return this.post(chatPaths.decision(id, callId), request, signal, true);
  }

  async resume(
    id: string,
    request: ResumeChatRunRequest,
    signal?: AbortSignal,
  ) {
    const response = await this.post(
      chatPaths.resume(id),
      request,
      signal,
      true,
    );
    return response.status === 204 ? undefined : response;
  }

  async follow(id: string, signal?: AbortSignal) {
    const response = await this.request(chatPaths.stream(id), { signal });
    return response.status === 204 ? undefined : response;
  }

  async retryRun(
    id: string,
    runId: string,
    signal?: AbortSignal,
  ): Promise<Response> {
    const idp = await this.idpHeader();
    return this.request(chatPaths.retryRun(id, runId), {
      method: 'POST',
      signal,
      headers: idp,
    });
  }

  async cancelRun(id: string, runId: string): Promise<void> {
    try {
      await this.post(chatPaths.cancelRun(id, runId), {});
    } catch (error) {
      // The run ended before the request arrived.
      if (error instanceof ResponseError && error.response.status === 409) {
        return;
      }
      throw error;
    }
  }

  async insertMessage(
    id: string,
    runId: string,
    request: InsertChatMessageRequest,
  ) {
    const response = await this.post(
      chatPaths.insertMessage(id, runId),
      request,
    );
    return (await response.json()) as ChatItem;
  }

  async getQueue(id: string) {
    const response = await this.request(chatPaths.queue(id));
    return (await response.json()) as ChatQueue;
  }

  async queueMessage(id: string, request: QueueChatMessageRequest) {
    const response = await this.post(chatPaths.queue(id), request);
    return (await response.json()) as ChatQueuedMessage;
  }

  async updateQueuedMessage(
    id: string,
    queuedId: string,
    request: UpdateQueuedMessageRequest,
  ) {
    const response = await this.request(chatPaths.queuedMessage(id, queuedId), {
      method: 'PATCH',
      headers: JSON_HEADERS,
      body: JSON.stringify(request),
    });
    return (await response.json()) as ChatQueuedMessage;
  }

  async deleteQueuedMessage(id: string, queuedId: string): Promise<void> {
    await this.request(chatPaths.queuedMessage(id, queuedId), {
      method: 'DELETE',
    });
  }

  async insertQueuedMessage(
    id: string,
    queuedId: string,
    request: InsertQueuedMessageRequest,
  ) {
    const response = await this.post(
      chatPaths.insertQueuedMessage(id, queuedId),
      request,
    );
    return (await response.json()) as ChatItem;
  }

  async reorderQueue(id: string, request: ReorderQueueRequest) {
    const response = await this.request(chatPaths.queueOrder(id), {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify(request),
    });
    return (await response.json()) as ChatQueue;
  }

  async resumeQueue(id: string, signal?: AbortSignal) {
    const response = await this.post(
      chatPaths.queueResume(id),
      {},
      signal,
      true,
    );
    return response.status === 204 ? undefined : response;
  }

  sendQueuedNow(id: string, queuedId: string, signal?: AbortSignal) {
    return this.post(chatPaths.sendQueuedNow(id, queuedId), {}, signal, true);
  }

  async getInputConfig() {
    const response = await this.request(chatPaths.inputConfig());
    return (await response.json()) as ChatInputConfig;
  }

  async startAsyncTask(id: string, request: StartAsyncTaskRequest) {
    const response = await this.post(
      chatPaths.asyncTasks(id),
      request,
      undefined,
      true,
    );
    return (await response.json()) as StartAsyncTaskResponse;
  }

  async reauthAsyncTask(id: string, taskId: string): Promise<void> {
    await this.post(chatPaths.reauthAsyncTask(id, taskId), {}, undefined, true);
  }

  async getAsyncTask(id: string, taskId: string): Promise<AsyncTaskSnapshot> {
    const response = await this.request(chatPaths.asyncTask(id, taskId));
    return (await response.json()) as AsyncTaskSnapshot;
  }

  async listBackgroundTasks(options?: {
    status?: BackgroundTaskStatus | 'all';
    limit?: number;
  }): Promise<BackgroundTaskList> {
    const query = new URLSearchParams();
    if (options?.status !== undefined) query.set('status', options.status);
    if (options?.limit !== undefined) query.set('limit', String(options.limit));
    const suffix = query.toString();
    const response = await this.request(
      `${chatPaths.backgroundTasks()}${suffix ? `?${suffix}` : ''}`,
    );
    return (await response.json()) as BackgroundTaskList;
  }

  async uploadAttachment(
    sessionId: string,
    body: Blob,
    name: string,
    onProgress?: (loaded: number, total: number) => void,
  ) {
    const total = body.size;
    onProgress?.(0, total);
    const response = await this.request(
      `${chatPaths.attachments(sessionId)}?name=${encodeURIComponent(name)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': body.type || 'application/octet-stream' },
        body,
      },
    );
    onProgress?.(total, total);
    return (await response.json()) as ChatAttachment;
  }

  async readAttachment(sessionId: string, attachmentId: string) {
    const response = await this.request(
      chatPaths.attachment(sessionId, attachmentId),
    );
    return response.blob();
  }

  async deleteAttachment(
    sessionId: string,
    attachmentId: string,
  ): Promise<void> {
    await this.request(chatPaths.attachment(sessionId, attachmentId), {
      method: 'DELETE',
    });
  }

  private parseMemoryListPayload(body: unknown): ChatMemoryListResponse {
    const obj =
      body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const memories = Array.isArray(obj.memories)
      ? (obj.memories as ChatMemory[])
      : [];
    return {
      memories,
      ...(typeof obj.limit === 'number' ? { limit: obj.limit } : {}),
      ...(typeof obj.longTermCount === 'number'
        ? { longTermCount: obj.longTermCount }
        : {}),
      ...(typeof obj.longTermInjectedCount === 'number'
        ? { longTermInjectedCount: obj.longTermInjectedCount }
        : {}),
      ...(typeof obj.pinnedCount === 'number'
        ? { pinnedCount: obj.pinnedCount }
        : {}),
      ...(typeof obj.coreUsedChars === 'number'
        ? { coreUsedChars: obj.coreUsedChars }
        : {}),
      ...(typeof obj.coreMaxChars === 'number'
        ? { coreMaxChars: obj.coreMaxChars }
        : {}),
      ...(typeof obj.organizeEnabled === 'boolean'
        ? { organizeEnabled: obj.organizeEnabled }
        : {}),
    };
  }

  async listMemoriesWithUsage(): Promise<ChatMemoryListResponse | undefined> {
    const baseUrl = await this.discoveryApi.getBaseUrl('ai-chat');
    const response = await this.fetchApi.fetch(`${baseUrl}/memories`);
    if (response.status === 404) return undefined;
    if (!response.ok) throw await ResponseError.fromResponse(response);
    return this.parseMemoryListPayload(await response.json());
  }

  async listMemories(): Promise<ChatMemory[] | undefined> {
    const result = await this.listMemoriesWithUsage();
    return result?.memories;
  }

  async createMemory(request: CreateChatMemoryRequest): Promise<ChatMemory> {
    const response = await this.post('/memories', request);
    const body = (await response.json()) as { memory: ChatMemory };
    return body.memory;
  }

  async updateMemory(
    id: string,
    request: UpdateChatMemoryRequest,
  ): Promise<ChatMemory> {
    const response = await this.request(`/memories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: JSON_HEADERS,
      body: JSON.stringify(request),
    });
    const body = (await response.json()) as { memory: ChatMemory };
    return body.memory;
  }

  async deleteMemory(id: string): Promise<void> {
    await this.request(`/memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  async previewMemoryOrganization(
    signal?: AbortSignal,
  ): Promise<ChatMemoryOrganizePreview> {
    const response = await this.request('/memories/organize/preview', {
      method: 'POST',
      signal,
    });
    return (await response.json()) as ChatMemoryOrganizePreview;
  }

  async applyMemoryOrganization(
    request: ApplyChatMemoryOrganizationRequest,
  ): Promise<ApplyChatMemoryOrganizationResult> {
    const baseUrl = await this.discoveryApi.getBaseUrl('ai-chat');
    const response = await this.fetchApi.fetch(
      `${baseUrl}/memories/organize/apply`,
      {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(request),
      },
    );
    if (response.status === 409) {
      const body = (await response.json().catch(() => ({}))) as {
        error?: unknown;
        conflictIndices?: unknown;
      };
      const conflictIndices = Array.isArray(body?.conflictIndices)
        ? body.conflictIndices.filter(
            (idx): idx is number =>
              typeof idx === 'number' && Number.isInteger(idx) && idx >= 0,
          )
        : [];
      return {
        status: 'conflict',
        conflictIndices,
        ...(typeof body?.error === 'string' ? { message: body.error } : {}),
      };
    }
    if (!response.ok) throw await ResponseError.fromResponse(response);
    return {
      status: 'applied',
      ...this.parseMemoryListPayload(await response.json()),
    };
  }

  async proposeDelegationPlan(
    id: string,
  ): Promise<ProposeDelegationPlanResponse> {
    const response = await this.post(
      chatPaths.delegationDraft(id),
      {},
      undefined,
      true,
    );
    return (await response.json()) as ProposeDelegationPlanResponse;
  }

  async listDelegationDrafts(id: string): Promise<DelegationDraft[]> {
    const response = await this.request(chatPaths.delegationDrafts(id));
    return (await response.json()).items as DelegationDraft[];
  }

  async authorizeDelegationDraft(
    id: string,
    draftId: string,
    request: AuthorizeDelegationDraftRequest = {},
  ): Promise<AuthorizeDelegationDraftResponse> {
    const response = await this.post(
      chatPaths.authorizeDelegationDraft(id, draftId),
      request,
    );
    return (await response.json()) as AuthorizeDelegationDraftResponse;
  }

  async rejectDelegationDraft(id: string, draftId: string): Promise<void> {
    await this.post(chatPaths.rejectDelegationDraft(id, draftId), {});
  }

  async listDelegations(id: string): Promise<ChatDelegationSummary[]> {
    const response = await this.request(chatPaths.delegations(id));
    return ((await response.json()) as ChatDelegationList).items;
  }

  async approveDelegationStep(
    id: string,
    delegationId: string,
    request: ApproveDelegationStepRequest,
  ): Promise<ApproveDelegationStepResponse> {
    const response = await this.post(
      chatPaths.approveDelegationStep(id, delegationId),
      request,
    );
    return (await response.json()) as ApproveDelegationStepResponse;
  }

  async appendDelegationMessage(
    id: string,
    delegationId: string,
    request: AppendDelegationMessageRequest,
  ): Promise<AppendDelegationMessageResponse> {
    const response = await this.post(
      chatPaths.appendDelegationMessage(id, delegationId),
      request,
    );
    return (await response.json()) as AppendDelegationMessageResponse;
  }

  async stopDelegation(
    id: string,
    delegationId: string,
    request: StopDelegationRequest = {},
  ): Promise<StopDelegationResponse> {
    const response = await this.post(
      chatPaths.stopDelegation(id, delegationId),
      request,
    );
    return (await response.json()) as StopDelegationResponse;
  }

  async listMcpServers(): Promise<McpOAuthServer[]> {
    const baseUrl = await this.discoveryApi.getBaseUrl('ai-chat');
    const response = await this.fetchApi.fetch(`${baseUrl}/mcp/servers`);
    if (response.status === 404) return [];
    if (!response.ok) throw await ResponseError.fromResponse(response);
    const body = (await response.json()) as { servers?: unknown };
    return Array.isArray(body?.servers)
      ? (body.servers as McpOAuthServer[])
      : [];
  }

  async startMcpOAuth(
    serverId: string,
    request: StartMcpOAuthRequest = {},
  ): Promise<StartMcpOAuthResponse> {
    const response = await this.startSignIn(
      `/mcp/servers/${encodeURIComponent(serverId)}/oauth/start`,
      request,
    );
    return (await response.json()) as StartMcpOAuthResponse;
  }

  async disconnectMcpOAuth(serverId: string): Promise<void> {
    await this.request(`/mcp/servers/${encodeURIComponent(serverId)}/oauth`, {
      method: 'DELETE',
    });
  }

  async listA2ATargets(): Promise<A2AOAuthTarget[]> {
    const baseUrl = await this.discoveryApi.getBaseUrl('ai-chat');
    const response = await this.fetchApi.fetch(`${baseUrl}/a2a/targets`);
    if (response.status === 404) return [];
    if (!response.ok) throw await ResponseError.fromResponse(response);
    const body = (await response.json()) as { targets?: unknown };
    return Array.isArray(body?.targets)
      ? (body.targets as A2AOAuthTarget[])
      : [];
  }

  async startA2AOAuth(
    targetId: string,
    request: StartA2AOAuthRequest = {},
  ): Promise<StartA2AOAuthResponse> {
    const response = await this.startSignIn(
      `/a2a/targets/${encodeURIComponent(targetId)}/oauth/start`,
      request,
    );
    return (await response.json()) as StartA2AOAuthResponse;
  }

  async disconnectA2AOAuth(targetId: string): Promise<void> {
    await this.request(`/a2a/targets/${encodeURIComponent(targetId)}/oauth`, {
      method: 'DELETE',
    });
  }
}
