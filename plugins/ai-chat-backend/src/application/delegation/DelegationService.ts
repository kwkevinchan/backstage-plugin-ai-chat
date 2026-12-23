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

import {
  decidePolicy,
  withoutRetried,
  type Clock,
  type IdGenerator,
  type ItemLog,
  type ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import {
  mintAsyncTaskGrant,
  type AppendDelegationMessageResponse,
  type ApproveDelegationStepResponse,
  type AuthorizeDelegationDraftResponse,
  type ChatDelegationApprovalMode,
  type ChatDelegationStatus,
  type ChatDelegationSummary,
  type ConfirmDelegationDraftResponse,
  type DelegationDraft,
  type ExecutionPlan,
  type ProposeDelegationPlanResponse,
  type StopDelegationResponse,
  type DelegationBudgetLimit,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  DelegationWorkflowClient,
  DelegationWorkflowFinalResult,
  DelegationWorkflowStartInput,
  DelegationWorkflowStatusSnapshot,
  DelegationWorkflowStepSpec,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  DelegatedApprovalForbidden,
  DelegationDraftConflict,
  DelegationDraftNotFound,
  DelegationDraftUserMessageMissing,
  DelegationEntityDenied,
  DelegationIdpTokenRequired,
  DelegationNotFound,
  DelegationOAuthStateInvalid,
  DelegationWorkflowError,
  evaluateAutoApproveEligibility,
  matchesEntityDenyList,
  planHasWorkflowSteps,
  planRequiresWriteScope,
  type DraftAvailableTool,
  type DelegationPlanOrigin,
  type DraftConversation,
  type DraftWorkflow,
  type PlanAutoApproveTemplate,
  type PlanUpperBoundTemplate,
  type Principal,
} from '../../domain';
import type { ModelCatalog } from '../models';
import { assertOwnerCanRead } from '../sessionRead';
import type {
  AccessControl,
  AgentCatalog,
  Logger,
  SessionRepository,
  ShareRepository,
} from '../ports';
import type {
  DelegationDraftRecord,
  DelegationGrantConfig,
  DelegationOfflineAuthConfig,
  DelegationOfflineAuthPort,
  DelegationStore,
  DelegationWorkflowRecord,
  DelegationWorkflowTargetResolver,
} from '../ports/DelegationStore';
import { DraftExecutionPlan } from './DraftExecutionPlan';

/** Default draft expiry before confirmation (30 minutes). */
export const DEFAULT_DRAFT_EXPIRY_SECONDS = 1800;

/** The most conversation text, in characters, that a draft may use. */
export const MAX_DRAFT_CONVERSATION_CHARS = 8000;

/** Default PKCE OAuth state lifetime (10 minutes). */
export const DEFAULT_OAUTH_STATE_TTL_SECONDS = 600;

/** Full Backstage action id used by the orchestrator to deliver finalized reports. */
export const DELIVER_DELEGATION_RESULT_ACTION_ID =
  'ai-chat:deliver-delegation-result';

const TERMINAL_STATUSES: ReadonlySet<ChatDelegationStatus> = new Set([
  'completed',
  'failed',
  'stopped',
  'cancelled',
  'timed_out',
  'expired',
]);

function toWorkspaceKey(raw: string): string {
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63)
    .replace(/-+$/, '');
  return normalized.length > 0 ? normalized : 'delegation';
}

export type DraftItemReader = Pick<ItemLog, 'read'> & {
  latestUserMessage?(
    sessionId: string,
  ): Promise<{ seq: number; text: string } | undefined>;
};

export type DelegationServiceOptions = {
  sessions: SessionRepository;
  items: DraftItemReader;
  shares: ShareRepository;
  access: Pick<
    AccessControl,
    'canReadSession' | 'canAutoApproveDelegation' | 'usableToolsets'
  >;
  agents: AgentCatalog;
  models: Pick<ModelCatalog, 'forAgent'>;
  tools: ToolGateway;
  store: DelegationStore;
  workflowClient: DelegationWorkflowClient;
  offlineAuthPort: DelegationOfflineAuthPort;
  targetResolver?: DelegationWorkflowTargetResolver;
  grant?: DelegationGrantConfig;
  offlineAuth?: DelegationOfflineAuthConfig;
  clock: Clock;
  ids: IdGenerator;
  logger: Logger;
  drafter?: DraftExecutionPlan;
  maxChainsPerUser: number;
  maxStepsPerChain: DelegationBudgetLimit;
  defaultPlanTtlSeconds: number;
  approvalTimeoutSeconds: number;
  draftExpirySeconds?: number;
  toolCategories: Readonly<Record<string, string>>;
  /** Summaries of the administrator. Each one replaces the summary of its tool. */
  toolSummaries?: Readonly<Record<string, string>>;
  delegationDeny: readonly string[];
  denyEntities: readonly string[];
  /** Workflows that the drafting model gets a description of. */
  workflows?: readonly string[];
  upperBound: PlanUpperBoundTemplate;
  autoApprove: PlanAutoApproveTemplate;
  circuitBreakerMaxBlockedCalls: number;
  autoApproveCooldownHours: number;
  notificationLinkPath?: string;
};

export type DeliverDelegationResultInput = {
  delegationId: string;
  owner: string;
  conversationId: string;
  status: DelegationWorkflowFinalResult['status'];
  summary: string;
  reason?: string;
  workspaceId?: string;
  usedTokens?: number;
  toolCalls?: number;
  executionMs?: number;
  circuitBreakerTripped?: boolean;
  lostWorktreeStepId?: string;
  steps?: Array<{
    stepId: string;
    title: string;
    kind?: 'agent' | 'workflow';
    entityRef?: string;
    status: string;
    summary?: string;
    error?: string;
  }>;
};

export type CompleteOfflineAuthResult = {
  sessionId: string;
  delegationId?: string;
  workflowId?: string;
  redirectUrl: string;
};

/**
 * Orchestrates execution-plan drafting, 5-condition auto-approval, offline
 * OAuth2 PKCE + JWE sealing, starting external Temporal delegation workflows,
 * live status queries, fallback report reconciliation, result delivery, and
 * workflow Update operations (`approveStep`, `appendMessage`, `stopDelegation`).
 */
export class DelegationService {
  private readonly drafter: DraftExecutionPlan;
  private readonly draftExpirySeconds: number;
  private readonly linkPath: string;

  constructor(private readonly options: DelegationServiceOptions) {
    this.drafter = options.drafter ?? new DraftExecutionPlan();
    this.draftExpirySeconds =
      options.draftExpirySeconds ?? DEFAULT_DRAFT_EXPIRY_SECONDS;
    this.linkPath = options.notificationLinkPath ?? '/ai-chat';
  }

  async proposePlan(input: {
    sessionId: string;
    principal: Principal;
    origin?: DelegationPlanOrigin;
    /**
     * Lets the draft use the recent messages too, not only the latest one of
     * the user. Such a plan is never approved automatically.
     */
    includeConversation?: boolean;
    signal?: AbortSignal;
    /** The chat run, when the draft was started from one. */
    runId?: string;
  }): Promise<ProposeDelegationPlanResponse> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const offlineAuth = this.options.offlineAuth;
    if (!offlineAuth?.enabled) {
      throw new DelegationWorkflowError(
        'Offline OAuth authorization is not enabled for delegations',
        400,
      );
    }
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);

    const latestUserMessage = await readLatestUserMessage(
      this.options.items,
      session.id,
      session.forkedCopiedUpToSeq ?? 0,
    );
    if (!latestUserMessage) {
      throw new DelegationDraftUserMessageMissing(session.id);
    }
    const userTurnText = latestUserMessage.text;
    const conversation = input.includeConversation
      ? await readConversation(
          this.options.items,
          session.id,
          session.forkedCopiedUpToSeq ?? 0,
          latestUserMessage.seq,
        )
      : undefined;
    const origin: DelegationPlanOrigin = conversation
      ? 'other'
      : input.origin ?? 'isolated_user_turn_draft';

    const agent = await this.options.agents.agent(session.agentId);
    const model = this.options.models.forAgent(agent);
    const policy = await this.options.agents.policy();
    const rawTools = await this.options.tools.list(
      {
        sessionId: session.id,
        runId: 'delegation-draft',
        principal: input.principal,
        ...(session.entityRef ? { sessionEntityRef: session.entityRef } : {}),
      },
      ...(input.signal ? [{ signal: input.signal }] : []),
    );

    const policyDeniedToolIds = new Set<string>();
    const availableTools: DraftAvailableTool[] = [];
    for (const tool of rawTools) {
      const decision = decidePolicy(tool, policy);
      if (decision === 'deny') {
        policyDeniedToolIds.add(tool.id);
        continue;
      }
      const category = this.options.toolCategories[tool.id];
      const summary = this.options.toolSummaries?.[tool.id] ?? tool.summary;
      availableTools.push({
        id: tool.id,
        readOnly: tool.readOnly,
        ...(category ? { category } : {}),
        ...(summary ? { summary } : {}),
      });
    }

    const { credentials } = input.principal;
    const { targetResolver } = this.options;
    const workflows = await this.readableWorkflows(credentials);

    const plan = await this.drafter.execute({
      input: {
        userTurnText,
        upperBound: this.options.upperBound,
        availableTools,
        maxStepsPerChain: this.options.maxStepsPerChain,
        defaultPlanTtlSeconds: this.options.defaultPlanTtlSeconds,
        denyEntities: this.options.denyEntities,
        ...(session.entityRef ? { sessionEntityRef: session.entityRef } : {}),
        ...(conversation ? { conversation } : {}),
        ...(workflows.length > 0 ? { workflows } : {}),
      },
      model,
      sessionId: session.id,
      delegationDeny: this.options.delegationDeny,
      denyEntities: this.options.denyEntities,
      policyDeniedToolIds,
      brief: {
        instructions: userTurnText,
        userMessage: userTurnText,
        ...(agent.skills && agent.skills.length > 0
          ? { skills: [...agent.skills] }
          : {}),
      },
      ...(targetResolver
        ? {
            inputSchemaOf: async (entityRef: string) =>
              (
                await targetResolver.describeWorkflow({
                  entityRef,
                  credentials,
                })
              )?.inputSchema,
          }
        : {}),
      signal: input.signal,
      ...(input.runId ? { runId: input.runId } : {}),
    });

    const now = this.options.clock.now();
    const nowIso = now.toISOString();
    const planWithExpiry: ExecutionPlan = {
      ...plan,
      expiresAt: new Date(now.getTime() + plan.ttlSeconds * 1000).toISOString(),
    };

    const hasAutoApprovePermission = this.options.access
      .canAutoApproveDelegation
      ? await this.options.access.canAutoApproveDelegation(input.principal)
      : false;
    const hasRecentCircuitBreakerTrip = await this.hasRecentCircuitBreakerTrip(
      session.ownerRef,
      now,
    );

    const evaluation = evaluateAutoApproveEligibility({
      plan: planWithExpiry,
      origin,
      hasAutoApprovePermission,
      sessionAutoApproveDelegation: session.autoApproveDelegation === true,
      autoApproveTemplate: this.options.autoApprove,
      availableTools,
      toolCategories: this.options.toolCategories,
      hasRecentCircuitBreakerTrip,
    });

    const planJson = JSON.stringify(planWithExpiry);
    const planHash = this.options.offlineAuthPort.sha256Hex(planJson);
    const draftExpiresAt = new Date(
      now.getTime() + this.draftExpirySeconds * 1000,
    ).toISOString();

    if (evaluation.eligible) {
      const denyEntities = Array.from(
        new Set([
          ...this.options.denyEntities,
          ...(planWithExpiry.denyEntities ?? []),
        ]),
      );
      await this.buildWorkflowSteps(
        planWithExpiry,
        denyEntities,
        input.principal.credentials,
      );
      const record = await this.options.store.createDraft({
        id: this.options.ids.next(),
        rootSessionId: session.id,
        ownerRef: session.ownerRef,
        origin,
        planJson,
        planHash,
        status: 'auto_approve_pending',
        expiresAt: draftExpiresAt,
        createdAt: nowIso,
      });
      const authorizationUrl = await this.createPkceAuthorizationUrl({
        offlineAuth,
        draftId: record.id,
        sessionId: session.id,
        ownerRef: session.ownerRef,
        plan: planWithExpiry,
        now,
      });
      return {
        mode: 'auto_approved',
        plan: planWithExpiry,
        authorizationUrl: authorizationUrl.authorizationUrl,
      };
    }

    const record = await this.options.store.createDraft({
      id: this.options.ids.next(),
      rootSessionId: session.id,
      ownerRef: session.ownerRef,
      origin,
      planJson,
      planHash,
      expiresAt: draftExpiresAt,
      createdAt: nowIso,
    });
    return {
      mode: 'awaiting_confirm',
      plan: planWithExpiry,
      draft: toPublicDraft(record, planWithExpiry),
      autoApproveSkippedReasons: evaluation.skippedReasons,
    };
  }

  /** The listed workflows that the user can read and the deny list allows. */
  private async readableWorkflows(
    credentials: unknown,
  ): Promise<DraftWorkflow[]> {
    const resolver = this.options.targetResolver;
    if (!resolver) return [];
    const refs = (this.options.workflows ?? []).filter(
      ref => !matchesEntityDenyList(ref, this.options.denyEntities),
    );
    const found = await Promise.all(
      refs.map(async entityRef => {
        try {
          return await resolver.describeWorkflow({ entityRef, credentials });
        } catch (error) {
          this.options.logger.warn(
            `Could not read workflow ${entityRef} for a plan draft: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return undefined;
        }
      }),
    );
    return found.filter(workflow => workflow !== undefined);
  }

  async listDrafts(input: {
    sessionId: string;
    principal: Principal;
  }): Promise<DelegationDraft[]> {
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);
    const nowIso = this.options.clock.now().toISOString();
    const records = await this.options.store.listAwaitingDrafts({
      rootSessionId: session.id,
      ownerRef: session.ownerRef,
      nowIso,
    });
    return records.map(r => toPublicDraft(r));
  }

  async rejectDraft(input: {
    sessionId: string;
    draftId: string;
    principal: Principal;
  }): Promise<void> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);
    const nowIso = this.options.clock.now().toISOString();
    const rejected = await this.options.store.rejectDraft({
      draftId: input.draftId,
      rootSessionId: session.id,
      ownerRef: session.ownerRef,
      nowIso,
    });
    if (!rejected) {
      const existing = await this.options.store.getDraft(input.draftId);
      if (
        !existing ||
        existing.rootSessionId !== session.id ||
        existing.ownerRef !== session.ownerRef
      ) {
        throw new DelegationDraftNotFound(input.draftId);
      }
      throw new DelegationDraftConflict(
        `Draft ${input.draftId} is no longer awaiting confirmation (${existing.status})`,
      );
    }
  }

  /**
   * Begins the Authorization Code + PKCE offline token flow for a pending
   * draft. Returns the IdP authorization URL to redirect the browser once.
   */
  async beginOfflineAuth(input: {
    sessionId: string;
    draftId: string;
    principal: Principal;
    redirectAfter?: string;
  }): Promise<AuthorizeDelegationDraftResponse> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const offlineAuth = this.options.offlineAuth;
    if (!offlineAuth?.enabled) {
      throw new DelegationWorkflowError(
        'Offline OAuth authorization is not enabled for delegations',
        400,
      );
    }

    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);

    const draft = await this.options.store.getDraft(input.draftId);
    if (
      !draft ||
      draft.rootSessionId !== session.id ||
      draft.ownerRef !== session.ownerRef
    ) {
      throw new DelegationDraftNotFound(input.draftId);
    }
    const now = this.options.clock.now();
    const nowIso = now.toISOString();
    if (draft.status !== 'awaiting_confirm' || draft.expiresAt <= nowIso) {
      throw new DelegationDraftConflict(
        `Draft ${input.draftId} is no longer awaiting confirmation (${draft.status})`,
      );
    }

    const plan = parseStoredPlan(draft.planJson);
    const denyEntities = Array.from(
      new Set([...this.options.denyEntities, ...(plan.denyEntities ?? [])]),
    );
    await this.buildWorkflowSteps(
      plan,
      denyEntities,
      input.principal.credentials,
    );
    const scopes = computeOfflineScopes(plan, offlineAuth);
    return this.createPkceAuthorizationUrl({
      offlineAuth,
      draftId: draft.id,
      sessionId: session.id,
      ownerRef: session.ownerRef,
      plan,
      scopes,
      redirectAfter: input.redirectAfter,
      now,
    });
  }

  private async createPkceAuthorizationUrl(input: {
    offlineAuth: DelegationOfflineAuthConfig;
    draftId: string;
    sessionId: string;
    ownerRef: string;
    plan: ExecutionPlan;
    scopes?: string[];
    redirectAfter?: string;
    now: Date;
  }): Promise<AuthorizeDelegationDraftResponse> {
    const scopes =
      input.scopes ?? computeOfflineScopes(input.plan, input.offlineAuth);
    const { state, codeVerifier, codeChallenge } =
      this.options.offlineAuthPort.createPkceChallenge();
    const expiresAt = new Date(
      input.now.getTime() + DEFAULT_OAUTH_STATE_TTL_SECONDS * 1000,
    ).toISOString();

    const safeRedirectAfter = sanitizeRelativePath(input.redirectAfter);
    await this.options.store.createOAuthState({
      state,
      draftId: input.draftId,
      sessionId: input.sessionId,
      ownerRef: input.ownerRef,
      codeVerifier,
      scopes,
      ...(safeRedirectAfter ? { redirectAfter: safeRedirectAfter } : {}),
      expiresAt,
      createdAt: input.now.toISOString(),
    });

    const authUrl = new URL(input.offlineAuth.authorizationUrl);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', input.offlineAuth.clientId);
    authUrl.searchParams.set('redirect_uri', input.offlineAuth.redirectUri);
    authUrl.searchParams.set('scope', scopes.join(' '));
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');

    return {
      authorizationUrl: authUrl.toString(),
      state,
    };
  }

  /**
   * Completes the OAuth 2.0 Authorization Code + PKCE callback: atomically
   * consumes the single-use `state`, exchanges `code` + `code_verifier` for an
   * offline refresh token, seals ONLY `{ refreshToken }` into a compact JWE
   * bound to `(workflowId, ownerRef, trigger: 'user')` without ever persisting
   * or logging plaintext tokens, and starts the external delegation workflow.
   */
  async completeOfflineAuthCallback(input: {
    state?: string;
    code?: string;
    error?: string;
    signal?: AbortSignal;
  }): Promise<CompleteOfflineAuthResult> {
    const offlineAuth = this.options.offlineAuth;
    if (!offlineAuth?.enabled) {
      throw new DelegationOAuthStateInvalid(
        'Offline OAuth authorization is not enabled',
      );
    }
    const rawState = input.state?.trim();
    if (!rawState) {
      throw new DelegationOAuthStateInvalid('Missing OAuth state parameter');
    }
    const now = this.options.clock.now();
    const nowIso = now.toISOString();
    const stored = await this.options.store.consumeOAuthState({
      state: rawState,
      nowIso,
    });
    if (!stored) {
      throw new DelegationOAuthStateInvalid(
        'OAuth state is invalid, already used, or expired',
      );
    }

    const baseReturnUrl = this.buildSessionReturnUrl(
      stored.sessionId,
      stored.redirectAfter,
      offlineAuth.frontendReturnBaseUrl,
    );

    if (input.error) {
      const url = new URL(baseReturnUrl, 'http://localhost');
      url.searchParams.set('delegationAuthError', input.error.slice(0, 64));
      return {
        sessionId: stored.sessionId,
        redirectUrl: offlineAuth.frontendReturnBaseUrl
          ? url.toString()
          : `${url.pathname}${url.search}`,
      };
    }

    const code = input.code?.trim();
    if (!code) {
      throw new DelegationOAuthStateInvalid('Missing OAuth authorization code');
    }

    const tokenRes =
      await this.options.offlineAuthPort.exchangeAuthorizationCode({
        offlineAuth,
        code,
        codeVerifier: stored.codeVerifier,
        signal: input.signal,
      });

    if (!tokenRes.refreshToken) {
      throw new DelegationWorkflowError(
        'Identity provider did not issue an offline refresh token',
        502,
      );
    }

    const revokeUnusedToken = async () => {
      if (!this.options.offlineAuthPort.revokeRefreshToken) return;
      try {
        await this.options.offlineAuthPort.revokeRefreshToken({
          offlineAuth,
          refreshToken: tokenRes.refreshToken!,
          signal: input.signal,
        });
      } catch (revokeError) {
        this.options.logger.warn(
          `Could not revoke unused offline refresh token after delegation callback failure: ${
            revokeError instanceof Error
              ? revokeError.message
              : String(revokeError)
          }`,
        );
      }
    };

    let claimedInfo:
      | {
          draftId: string;
          previousStatus: 'awaiting_confirm' | 'auto_approve_pending';
        }
      | undefined;

    try {
      verifyOAuthTokenMatchesOwner(
        stored.ownerRef,
        tokenRes.idToken,
        tokenRes.accessToken,
      );

      const claim = await this.options.store.claimDraftForConfirmation({
        draftId: stored.draftId,
        rootSessionId: stored.sessionId,
        ownerRef: stored.ownerRef,
        nowIso,
      });
      if (!claim) {
        throw new DelegationDraftConflict(
          `Draft ${stored.draftId} is no longer awaiting confirmation`,
        );
      }
      const { draft: claimed, previousStatus } = claim;
      claimedInfo = { draftId: claimed.id, previousStatus };

      const parsedPlan = parseStoredPlan(claimed.planJson);
      const resolvedExpiry = new Date(
        now.getTime() + parsedPlan.ttlSeconds * 1000,
      ).toISOString();
      const finalPlan: ExecutionPlan = {
        ...parsedPlan,
        expiresAt: resolvedExpiry,
      };

      const delegationId = this.options.ids.next();
      const workflowId = `delegation-${delegationId}`;
      const sealedTicket =
        this.options.offlineAuthPort.sealOfflineRefreshTicket(
          {
            workflowId,
            requestedBy: stored.ownerRef,
            exp:
              Math.floor(now.getTime() / 1000) + offlineAuth.ticketTtlSeconds,
            trigger: 'user',
            refreshToken: tokenRes.refreshToken,
          },
          offlineAuth.encryptionKey,
        );

      const delegation = await this.startWorkflowForPlan({
        delegationId,
        workflowId,
        sessionId: stored.sessionId,
        ownerRef: stored.ownerRef,
        plan: finalPlan,
        approvalMode:
          previousStatus === 'auto_approve_pending'
            ? 'auto_approved'
            : 'manual',
        sealedTicket,
      });

      return {
        sessionId: stored.sessionId,
        delegationId: delegation.id,
        workflowId: delegation.workflowId,
        redirectUrl: baseReturnUrl,
      };
    } catch (error) {
      await revokeUnusedToken();
      if (claimedInfo) {
        await this.options.store.revertDraftToAwaitingConfirm({
          draftId: claimedInfo.draftId,
          status: claimedInfo.previousStatus,
          nowIso: this.options.clock.now().toISOString(),
        });
      }
      throw error;
    }
  }

  /**
   * Direct confirmation is disabled: delegations always require an offline
   * refresh token obtained via `beginOfflineAuth` and the OAuth2 PKCE callback.
   */
  async confirmDraft(input: {
    sessionId: string;
    draftId: string;
    principal: Principal;
  }): Promise<ConfirmDelegationDraftResponse> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);
    throw new DelegationIdpTokenRequired();
  }

  /**
   * Lists delegations for the owning session, querying Temporal once for
   * active or undelivered workflows to reflect live status without delivering
   * fallback reports (report reconciliation runs on `GET /sessions/:id`).
   */
  async listDelegations(input: {
    sessionId: string;
    principal: Principal;
  }): Promise<ChatDelegationSummary[]> {
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);
    const records = await this.options.store.listRecordsBySession({
      sessionId: session.id,
      ownerRef: session.ownerRef,
    });

    const summaries: ChatDelegationSummary[] = [];
    for (const record of records) {
      const summary = await this.refreshRecordFromWorkflow(record, {
        deliverFallbackReport: false,
      });
      summaries.push(summary);
    }
    return summaries;
  }

  /**
   * Fallback report reconciliation called once when the owner opens a
   * conversation (`GET /sessions/:id`). Queries Temporal once for any
   * delegation in that session without a delivered report and idempotently
   * appends the finalized report if available. Never polls in a loop.
   */
  async reconcileFallbackReports(input: {
    sessionId: string;
    ownerRef: string;
  }): Promise<void> {
    const records = await this.options.store.listRecordsBySession({
      sessionId: input.sessionId,
      ownerRef: input.ownerRef,
    });
    for (const record of records) {
      if (record.reportDeliveredAt) continue;
      try {
        await this.refreshRecordFromWorkflow(record, {
          deliverFallbackReport: true,
        });
      } catch (error) {
        this.options.logger.warn(
          `Fallback delegation status check failed for ${record.workflowId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }

  /**
   * Called by the `ai-chat:deliver-delegation-result` Backstage Action.
   * Verifies record ownership + conversation binding AND queries Temporal
   * `delegationStatus` to confirm `resultFinalized === true` before appending
   * the report assistant item idempotently.
   */
  async deliverResult(input: {
    authenticatedOwnerRef: string;
    payload: DeliverDelegationResultInput;
  }): Promise<{
    delivered: boolean;
    alreadyDelivered: boolean;
    itemSeq?: number;
  }> {
    const { authenticatedOwnerRef, payload } = input;
    if (authenticatedOwnerRef !== payload.owner) {
      throw new DelegationWorkflowError(
        'Authenticated user does not match delegation owner',
        403,
      );
    }

    const record = await this.options.store.getRecord(payload.delegationId);
    if (!record) {
      throw new DelegationNotFound(payload.delegationId);
    }
    if (
      record.ownerRef !== authenticatedOwnerRef ||
      record.sessionId !== payload.conversationId
    ) {
      throw new DelegationWorkflowError(
        'Delegation does not belong to the authenticated owner and conversation',
        403,
      );
    }

    const liveStatus = await this.options.workflowClient.getStatus({
      workflowId: record.workflowId,
    });
    if (!liveStatus || !liveStatus.resultFinalized) {
      throw new DelegationWorkflowError(
        `Delegation workflow ${record.workflowId} has not finalized its result`,
        409,
      );
    }
    if (liveStatus.owner !== authenticatedOwnerRef) {
      throw new DelegationWorkflowError(
        'Workflow owner does not match authenticated user',
        403,
      );
    }

    const finalResult = liveStatus.finalResult;
    const nowIso = this.options.clock.now().toISOString();
    const reportText = formatDelegationReport({
      goal: record.goal,
      status: finalResult?.status ?? payload.status,
      summary: finalResult?.summary ?? payload.summary,
      reason: finalResult?.reason ?? payload.reason,
      workspaceId: finalResult?.workspaceId ?? payload.workspaceId,
      steps: finalResult?.steps ?? payload.steps,
      usedTokens: finalResult?.usedTokens ?? payload.usedTokens,
      toolCalls: finalResult?.toolCalls ?? payload.toolCalls,
      lostWorktreeStepId:
        finalResult?.lostWorktreeStepId ?? payload.lostWorktreeStepId,
    });

    const trippedAt =
      finalResult?.circuitBreakerTrippedAt ??
      liveStatus.circuitBreakerTrippedAt;

    return this.options.store.deliverReportIdempotent({
      delegationId: record.id,
      sessionId: record.sessionId,
      status: finalResult?.status ?? payload.status,
      reportText,
      summary: finalResult?.summary ?? payload.summary,
      endReason: finalResult?.reason ?? payload.reason,
      workspaceId: finalResult?.workspaceId ?? payload.workspaceId,
      usedTokens: finalResult?.usedTokens ?? payload.usedTokens ?? 0,
      toolCalls: finalResult?.toolCalls ?? payload.toolCalls ?? 0,
      executionMs: finalResult?.executionMs ?? payload.executionMs ?? 0,
      circuitBreakerTripped:
        finalResult?.circuitBreakerTripped ??
        payload.circuitBreakerTripped ??
        false,
      ...(trippedAt !== undefined
        ? { circuitBreakerTrippedAt: new Date(trippedAt).toISOString() }
        : {}),
      deliveredAt: nowIso,
    });
  }

  async approveStep(input: {
    sessionId: string;
    delegationId: string;
    stepId: string;
    decision: 'approve' | 'reject';
    reason?: string;
    principal: Principal;
  }): Promise<ApproveDelegationStepResponse> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const record = await this.requireOwnedRecord(
      input.sessionId,
      input.delegationId,
      input.principal,
    );
    try {
      return await this.options.workflowClient.approveStep({
        workflowId: record.workflowId,
        stepId: input.stepId,
        decision: input.decision,
        ...(input.reason ? { reason: input.reason } : {}),
        decidedBy: input.principal.userRef,
      });
    } catch (error) {
      throw wrapWorkflowUpdateError(error);
    }
  }

  async appendMessage(input: {
    sessionId: string;
    delegationId: string;
    message: string;
    principal: Principal;
  }): Promise<AppendDelegationMessageResponse> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const record = await this.requireOwnedRecord(
      input.sessionId,
      input.delegationId,
      input.principal,
    );
    try {
      return await this.options.workflowClient.appendMessage({
        workflowId: record.workflowId,
        message: input.message,
        from: input.principal.userRef,
        sentAt: this.options.clock.now().toISOString(),
      });
    } catch (error) {
      throw wrapWorkflowUpdateError(error);
    }
  }

  async stopDelegation(input: {
    sessionId: string;
    delegationId: string;
    reason?: string;
    principal: Principal;
  }): Promise<StopDelegationResponse> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const record = await this.requireOwnedRecord(
      input.sessionId,
      input.delegationId,
      input.principal,
    );
    try {
      await this.options.workflowClient.stopDelegation({
        workflowId: record.workflowId,
        reason: input.reason ?? 'Stopped by owner',
        stoppedBy: input.principal.userRef,
      });
    } catch (error) {
      throw wrapWorkflowUpdateError(error);
    }

    const updatedSummary = await this.refreshRecordFromWorkflow(record, {
      deliverFallbackReport: false,
    });
    return { delegation: updatedSummary };
  }

  async hasActiveDelegation(sessionId: string): Promise<boolean> {
    if (!(await this.options.store.hasActiveRecordForSession(sessionId))) {
      return false;
    }
    const active = await this.options.store.listActiveRecordsBySession(
      sessionId,
    );
    for (const record of active) {
      await this.refreshRecordFromWorkflow(record, {
        deliverFallbackReport: false,
      });
    }
    return this.options.store.hasActiveRecordForSession(sessionId);
  }

  private async requireOwnedRecord(
    sessionId: string,
    delegationId: string,
    principal: Principal,
  ): Promise<DelegationWorkflowRecord> {
    const session = await this.options.sessions.get(sessionId);
    await assertOwnerCanRead(this.options, session, principal);
    const record = await this.options.store.getRecord(delegationId);
    if (
      !record ||
      record.sessionId !== session.id ||
      record.ownerRef !== session.ownerRef
    ) {
      throw new DelegationNotFound(delegationId);
    }
    return record;
  }

  /**
   * Checks Auto-Approve condition #5 (no circuit-breaker trip within the
   * cooldown window) by reading recent delegation records and querying Temporal
   * for any recent workflow whose circuit breaker state might not yet be cached.
   */
  private async hasRecentCircuitBreakerTrip(
    ownerRef: string,
    now: Date,
  ): Promise<boolean> {
    const cutoffMs =
      now.getTime() - this.options.autoApproveCooldownHours * 3600 * 1000;
    const cutoffIso = new Date(cutoffMs).toISOString();
    const recent = await this.options.store.listRecentRecordsByOwner({
      ownerRef,
      sinceIso: cutoffIso,
      limit: 20,
    });

    for (const rec of recent) {
      if (
        rec.circuitBreakerTripped &&
        (!rec.circuitBreakerTrippedAt ||
          rec.circuitBreakerTrippedAt >= cutoffIso)
      ) {
        return true;
      }
      if (!TERMINAL_STATUSES.has(rec.status)) {
        try {
          const live = await this.options.workflowClient.getStatus({
            workflowId: rec.workflowId,
          });
          if (live?.circuitBreakerTripped) {
            const trippedAt = live.circuitBreakerTrippedAt ?? now.getTime();
            if (trippedAt >= cutoffMs) {
              return true;
            }
          }
        } catch {
          // Do not fail drafting on a transient status query; keep checking other records.
        }
      }
    }
    return false;
  }

  private async startWorkflowForPlan(input: {
    delegationId?: string;
    workflowId?: string;
    sessionId: string;
    ownerRef: string;
    plan: ExecutionPlan;
    approvalMode: ChatDelegationApprovalMode;
    credentials?: unknown;
    sealedTicket: string;
  }): Promise<ChatDelegationSummary> {
    const ticket = input.sealedTicket.trim();
    if (!ticket) {
      throw new DelegationIdpTokenRequired();
    }
    const now = this.options.clock.now();
    const nowIso = now.toISOString();
    const delegationId = input.delegationId ?? this.options.ids.next();
    const workflowId = input.workflowId ?? `delegation-${delegationId}`;

    const denyEntities = [
      ...new Set([
        ...this.options.denyEntities,
        ...(input.plan.denyEntities ?? []),
      ]),
    ];

    const steps = await this.buildWorkflowSteps(
      input.plan,
      denyEntities,
      input.credentials,
    );

    let grant: string | undefined;
    if (this.options.grant) {
      const grantExpiresAt = new Date(
        now.getTime() + this.options.grant.ttlSeconds * 1000,
      ).toISOString();
      grant = await mintAsyncTaskGrant({
        secret: this.options.grant.secret,
        claims: {
          jti: this.options.ids.next(),
          requestedBy: input.ownerRef,
          approvedBy: input.ownerRef,
          audience: this.options.grant.audience,
          action: this.options.grant.action,
          taskId: workflowId,
          correlationId: delegationId,
          issuedAt: nowIso,
          expiresAt: grantExpiresAt,
        },
      });
    }

    const planExpiresAt = input.plan.expiresAt
      ? Date.parse(input.plan.expiresAt)
      : now.getTime() + input.plan.ttlSeconds * 1000;

    const startInput: DelegationWorkflowStartInput = {
      delegationId,
      owner: input.ownerRef,
      workspaceKey: toWorkspaceKey(
        input.plan.workspaceId ?? `session-${input.sessionId}`,
      ),
      brief: input.plan.brief ?? {
        instructions: input.plan.goal,
      },
      ...(input.plan.workspaceId
        ? { workspace: { workspaceId: input.plan.workspaceId } }
        : {}),
      steps,
      limits: {
        maxSteps: input.plan.budget.maxSteps,
        maxToolCalls: input.plan.budget.maxToolCalls,
        maxTokens: input.plan.budget.maxTotalTokens,
        maxExecutionMs:
          input.plan.budget.maxWallClockSeconds === 'unlimited'
            ? 'unlimited'
            : input.plan.budget.maxWallClockSeconds * 1000,
        approvalTimeoutMs: this.options.approvalTimeoutSeconds * 1000,
        circuitBreakerThreshold: this.options.circuitBreakerMaxBlockedCalls,
        denyEntities,
      },
      planExpiresAt,
      createdAt: now.getTime(),
      delegation: {
        requestedBy: input.ownerRef,
        approvedBy: input.ownerRef,
        ...(grant ? { grant } : {}),
        ...(ticket ? { ticket } : {}),
      },
      quota: {
        maxConcurrent: this.options.maxChainsPerUser,
      },
      resultDelivery: {
        pluginId: 'ai-chat',
        actionId: DELIVER_DELEGATION_RESULT_ACTION_ID,
        conversationId: input.sessionId,
      },
    };

    const started = await this.options.workflowClient.startDelegation({
      workflowId,
      input: startInput,
    });

    const record: DelegationWorkflowRecord = {
      id: delegationId,
      sessionId: input.sessionId,
      ownerRef: input.ownerRef,
      workflowId: started.workflowId,
      runId: started.runId,
      taskQueue: started.taskQueue,
      namespace: started.namespace,
      goal: input.plan.goal,
      approvalMode: input.approvalMode,
      planJson: JSON.stringify(input.plan),
      status: 'running',
      ...(input.plan.workspaceId
        ? { workspaceId: input.plan.workspaceId }
        : {}),
      usedTokens: 0,
      maxTotalTokens: input.plan.budget.maxTotalTokens,
      toolCalls: 0,
      maxToolCalls: input.plan.budget.maxToolCalls,
      executionMs: 0,
      circuitBreakerTripped: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await this.options.store.createRecord(record);

    return toPublicSummary(record, undefined, input.plan);
  }

  private async buildWorkflowSteps(
    plan: ExecutionPlan,
    denyEntities: readonly string[],
    credentials?: unknown,
  ): Promise<DelegationWorkflowStepSpec[]> {
    const out: DelegationWorkflowStepSpec[] = [];
    for (const step of plan.steps) {
      if (
        step.entityRef &&
        matchesEntityDenyList(step.entityRef, denyEntities)
      ) {
        throw new DelegationEntityDenied(step.entityRef);
      }
      if (step.kind === 'workflow') {
        if (!step.entityRef) {
          throw new DelegationWorkflowError(
            `Workflow step "${step.id}" must specify a target entityRef`,
            400,
          );
        }
        if (!this.options.targetResolver) {
          throw new DelegationWorkflowError(
            `Cannot resolve workflow target "${step.entityRef}" without CatalogService`,
            500,
          );
        }
        const target = await this.options.targetResolver.resolveTarget({
          entityRef: step.entityRef,
          credentials,
        });
        out.push({
          kind: 'workflow',
          id: step.id,
          title: step.title,
          entityRef: target.entityRef,
          dod: step.dod,
          ...(step.requiresApproval ? { requiresApproval: true } : {}),
          target,
          input: (step.input as Record<string, unknown> | undefined) ?? {},
        });
      } else {
        out.push({
          kind: 'agent',
          id: step.id,
          title: step.title,
          ...(step.entityRef ? { entityRef: step.entityRef } : {}),
          dod: step.dod,
          ...(step.requiresApproval ? { requiresApproval: true } : {}),
          instructions:
            step.instructions?.trim() || `${step.title}\nDoD: ${step.dod}`,
          ...(step.role ? { role: step.role } : {}),
          ...(step.repo ? { repo: step.repo } : {}),
          ...(step.baseBranch ? { baseBranch: step.baseBranch } : {}),
          ...(step.verifyCommands
            ? { verifyCommands: [...step.verifyCommands] }
            : {}),
          ...(step.verifyCwd ? { verifyCwd: step.verifyCwd } : {}),
        });
      }
    }
    return out;
  }

  private async refreshRecordFromWorkflow(
    record: DelegationWorkflowRecord,
    options: { deliverFallbackReport: boolean },
  ): Promise<ChatDelegationSummary> {
    const plan = safeParseStoredPlan(record.planJson);
    const shouldQuery =
      !TERMINAL_STATUSES.has(record.status) ||
      (options.deliverFallbackReport && !record.reportDeliveredAt);
    if (!shouldQuery) {
      return toPublicSummary(record, undefined, plan);
    }

    let live: DelegationWorkflowStatusSnapshot | undefined;
    try {
      live = await this.options.workflowClient.getStatus({
        workflowId: record.workflowId,
      });
    } catch (error) {
      this.options.logger.warn(
        `Could not query status for delegation workflow ${record.workflowId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return toPublicSummary(record, undefined, plan);
    }

    const nowIso = this.options.clock.now().toISOString();
    if (!live) {
      if (TERMINAL_STATUSES.has(record.status)) {
        return toPublicSummary(record, undefined, plan);
      }
      const terminalStatus: ChatDelegationStatus =
        plan?.expiresAt && plan.expiresAt <= nowIso ? 'expired' : 'failed';
      const endReason = 'Delegation workflow not found in Temporal';
      await this.options.store.updateRecordSnapshot({
        id: record.id,
        status: terminalStatus,
        ...(record.workspaceId !== undefined
          ? { workspaceId: record.workspaceId }
          : {}),
        ...(record.summary !== undefined ? { summary: record.summary } : {}),
        endReason,
        usedTokens: record.usedTokens,
        toolCalls: record.toolCalls,
        executionMs: record.executionMs,
        circuitBreakerTripped: record.circuitBreakerTripped,
        ...(record.circuitBreakerTrippedAt !== undefined
          ? { circuitBreakerTrippedAt: record.circuitBreakerTrippedAt }
          : {}),
        updatedAt: nowIso,
      });
      return toPublicSummary(
        {
          ...record,
          status: terminalStatus,
          endReason,
          updatedAt: nowIso,
        },
        undefined,
        plan,
      );
    }

    const closedWithoutResult =
      live.status === 'completed' && !live.resultFinalized;
    const effectiveStatus: ChatDelegationStatus = closedWithoutResult
      ? 'failed'
      : live.status;
    const mergedCircuitBreakerTripped =
      record.circuitBreakerTripped || live.circuitBreakerTripped;
    const mergedUsedTokens = Math.max(record.usedTokens, live.usedTokens);
    const mergedToolCalls = Math.max(record.toolCalls, live.toolCalls);
    const mergedExecutionMs = Math.max(record.executionMs, live.executionMs);
    const trippedAtIso =
      live.circuitBreakerTrippedAt !== undefined
        ? new Date(live.circuitBreakerTrippedAt).toISOString()
        : record.circuitBreakerTrippedAt;
    const summary = live.finalResult?.summary ?? record.summary;
    let endReason = live.finalResult?.reason;
    if (endReason === undefined) {
      if (closedWithoutResult) {
        endReason = 'Delegation workflow closed without finalizing a result';
      } else if (
        TERMINAL_STATUSES.has(effectiveStatus) &&
        !live.resultFinalized
      ) {
        endReason =
          record.endReason ??
          'Delegation workflow ended without a finalized result';
      } else {
        endReason = record.endReason;
      }
    }
    const workspaceId =
      live.finalResult?.workspaceId ?? live.workspaceId ?? record.workspaceId;

    await this.options.store.updateRecordSnapshot({
      id: record.id,
      status: effectiveStatus,
      ...(workspaceId !== undefined ? { workspaceId } : {}),
      ...(summary !== undefined ? { summary } : {}),
      ...(endReason !== undefined ? { endReason } : {}),
      usedTokens: mergedUsedTokens,
      toolCalls: mergedToolCalls,
      executionMs: mergedExecutionMs,
      circuitBreakerTripped: mergedCircuitBreakerTripped,
      ...(trippedAtIso !== undefined
        ? { circuitBreakerTrippedAt: trippedAtIso }
        : {}),
      updatedAt: nowIso,
    });

    let reportDeliveredAt = record.reportDeliveredAt;
    if (
      options.deliverFallbackReport &&
      live.resultFinalized &&
      live.finalResult &&
      !reportDeliveredAt
    ) {
      const reportUsedTokens = Math.max(
        mergedUsedTokens,
        live.finalResult.usedTokens,
      );
      const reportToolCalls = Math.max(
        mergedToolCalls,
        live.finalResult.toolCalls,
      );
      const reportExecutionMs = Math.max(
        mergedExecutionMs,
        live.finalResult.executionMs,
      );
      const reportCircuitBreakerTripped =
        mergedCircuitBreakerTripped || live.finalResult.circuitBreakerTripped;
      const reportText = formatDelegationReport({
        goal: record.goal,
        status: live.finalResult.status,
        summary: live.finalResult.summary,
        reason: live.finalResult.reason,
        workspaceId: live.finalResult.workspaceId ?? workspaceId,
        steps: live.finalResult.steps,
        usedTokens: reportUsedTokens,
        toolCalls: reportToolCalls,
        lostWorktreeStepId: live.finalResult.lostWorktreeStepId,
      });
      const res = await this.options.store.deliverReportIdempotent({
        delegationId: record.id,
        sessionId: record.sessionId,
        status: live.finalResult.status,
        reportText,
        summary: live.finalResult.summary,
        endReason: live.finalResult.reason,
        workspaceId: live.finalResult.workspaceId ?? workspaceId,
        usedTokens: reportUsedTokens,
        toolCalls: reportToolCalls,
        executionMs: reportExecutionMs,
        circuitBreakerTripped: reportCircuitBreakerTripped,
        ...(trippedAtIso !== undefined
          ? { circuitBreakerTrippedAt: trippedAtIso }
          : {}),
        deliveredAt: nowIso,
      });
      if (res.delivered || res.alreadyDelivered) {
        reportDeliveredAt = nowIso;
      }
    }

    const updatedRecord: DelegationWorkflowRecord = {
      ...record,
      status: effectiveStatus,
      ...(workspaceId !== undefined ? { workspaceId } : {}),
      ...(summary !== undefined ? { summary } : {}),
      ...(endReason !== undefined ? { endReason } : {}),
      usedTokens: mergedUsedTokens,
      toolCalls: mergedToolCalls,
      executionMs: mergedExecutionMs,
      circuitBreakerTripped: mergedCircuitBreakerTripped,
      ...(trippedAtIso !== undefined
        ? { circuitBreakerTrippedAt: trippedAtIso }
        : {}),
      ...(reportDeliveredAt !== undefined ? { reportDeliveredAt } : {}),
      updatedAt: nowIso,
    };

    return toPublicSummary(
      updatedRecord,
      {
        ...live,
        status: effectiveStatus,
        usedTokens: mergedUsedTokens,
        toolCalls: mergedToolCalls,
        executionMs: mergedExecutionMs,
        circuitBreakerTripped: mergedCircuitBreakerTripped,
      },
      plan,
    );
  }

  private buildSessionReturnUrl(
    sessionId: string,
    redirectAfter: string | undefined,
    frontendReturnBaseUrl: string | undefined,
  ): string {
    const path =
      redirectAfter ?? `${this.linkPath}/${encodeURIComponent(sessionId)}`;
    return frontendReturnBaseUrl ? `${frontendReturnBaseUrl}${path}` : path;
  }
}

export function computeOfflineScopes(
  plan: ExecutionPlan,
  offlineAuth: Pick<DelegationOfflineAuthConfig, 'readScopes' | 'writeScopes'>,
): string[] {
  const scopes = [...offlineAuth.readScopes];
  if (planRequiresWriteScope(plan)) {
    for (const s of offlineAuth.writeScopes) {
      if (!scopes.includes(s)) scopes.push(s);
    }
  }
  return scopes;
}

export function formatDelegationReport(input: {
  goal: string;
  status: string;
  summary: string;
  reason?: string;
  workspaceId?: string;
  usedTokens?: number;
  toolCalls?: number;
  lostWorktreeStepId?: string;
  steps?: Array<{
    stepId: string;
    title: string;
    kind?: string;
    entityRef?: string;
    status: string;
    summary?: string;
    error?: string;
  }>;
}): string {
  const lines: string[] = [
    `### Delegation ${input.status}: ${input.goal}`,
    '',
    input.summary.trim() ||
      `Delegation finished with status \`${input.status}\`.`,
  ];
  if (input.reason) {
    lines.push('', `Reason: ${input.reason}`);
  }
  if (input.workspaceId) {
    lines.push('', `Workspace: \`${input.workspaceId}\``);
  }
  if (input.lostWorktreeStepId) {
    lines.push(
      '',
      `Note: workspace worktree was unavailable at step \`${input.lostWorktreeStepId}\`.`,
    );
  }
  if (input.steps && input.steps.length > 0) {
    lines.push('', '#### Steps');
    for (const step of input.steps) {
      let detail = '';
      if (step.error) {
        detail = ` — ${step.error}`;
      } else if (step.summary) {
        detail = ` — ${step.summary}`;
      }
      lines.push(`- **${step.title}** (\`${step.status}\`)${detail}`);
    }
  }
  if (
    typeof input.usedTokens === 'number' ||
    typeof input.toolCalls === 'number'
  ) {
    const metrics: string[] = [];
    if (typeof input.usedTokens === 'number') {
      metrics.push(`tokens: ${input.usedTokens}`);
    }
    if (typeof input.toolCalls === 'number') {
      metrics.push(`tool calls: ${input.toolCalls}`);
    }
    lines.push('', `Usage: ${metrics.join(', ')}`);
  }
  return lines.join('\n');
}

function verifyOAuthTokenMatchesOwner(
  ownerRef: string,
  idToken?: string,
  accessToken?: string,
): void {
  const candidates = [idToken, accessToken]
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    .map(t => decodeJwtClaims(t))
    .filter((c): c is Record<string, unknown> => c !== undefined);

  if (candidates.length === 0) {
    throw new DelegationOAuthStateInvalid(
      'OAuth token is missing or malformed; cannot verify delegation owner',
    );
  }

  const expectedName = extractEntityName(ownerRef);
  for (const claims of candidates) {
    const sub = typeof claims.sub === 'string' ? claims.sub.trim() : undefined;
    const preferredUsername =
      typeof claims.preferred_username === 'string'
        ? claims.preferred_username.trim()
        : undefined;

    if (sub && sub.toLowerCase() === ownerRef.toLowerCase()) {
      return;
    }
    if (
      preferredUsername &&
      expectedName &&
      preferredUsername.toLowerCase() === expectedName.toLowerCase()
    ) {
      return;
    }
    if (
      preferredUsername &&
      preferredUsername.toLowerCase() === ownerRef.toLowerCase()
    ) {
      return;
    }
  }

  throw new DelegationOAuthStateInvalid(
    'Authenticated OAuth user does not match the delegation owner',
  );
}

function decodeJwtClaims(token: string): Record<string, unknown> | undefined {
  const parts = token.split('.');
  if (parts.length < 2 || !parts[1]) return undefined;
  try {
    const parsed = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8'),
    );
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function extractEntityName(entityRef: string): string | undefined {
  const slash = entityRef.lastIndexOf('/');
  if (slash >= 0 && slash < entityRef.length - 1) {
    return entityRef.slice(slash + 1);
  }
  const colon = entityRef.lastIndexOf(':');
  if (colon >= 0 && colon < entityRef.length - 1) {
    return entityRef.slice(colon + 1);
  }
  return entityRef || undefined;
}

function sanitizeRelativePath(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return undefined;
  if (/[\r\n]/.test(trimmed)) return undefined;
  return trimmed;
}

function parseStoredPlan(planJson: string): ExecutionPlan {
  return JSON.parse(planJson) as ExecutionPlan;
}

function safeParseStoredPlan(planJson: string): ExecutionPlan | undefined {
  try {
    return JSON.parse(planJson) as ExecutionPlan;
  } catch {
    return undefined;
  }
}

async function readLatestUserMessage(
  items: DraftItemReader,
  sessionId: string,
  afterSeq: number,
): Promise<{ seq: number; text: string } | undefined> {
  if (items.latestUserMessage) {
    const latest = await items.latestUserMessage(sessionId);
    const trimmed = latest?.text.trim();
    return latest && trimmed && latest.seq > afterSeq
      ? { seq: latest.seq, text: trimmed }
      : undefined;
  }
  const all = await items.read(sessionId);
  for (let i = all.length - 1; i >= 0; i -= 1) {
    const item = all[i];
    if (item.seq <= afterSeq) break;
    if (item.kind === 'user_message') {
      const trimmed = item.text.trim();
      if (trimmed) return { seq: item.seq, text: trimmed };
    }
  }
  return undefined;
}

/**
 * The text of the recent messages, except the latest one of the user, newest
 * first until the limit is reached. The report of a delegation is a message
 * of the assistant, so it is included. Tool calls and results, reasoning,
 * attachments, references, and pages are other items or other fields.
 */
async function readConversation(
  items: DraftItemReader,
  sessionId: string,
  afterSeq: number,
  latestUserSeq: number,
): Promise<DraftConversation> {
  const all = await items.read(sessionId);
  const latestItem = all.find(item => item.seq === latestUserSeq);
  const visible = withoutRetried(all);
  let excludeSeq = latestUserSeq;
  if (latestItem?.kind === 'user_message' && latestItem.retry !== undefined) {
    for (let i = visible.length - 1; i >= 0; i -= 1) {
      const candidate = visible[i];
      if (
        candidate.kind === 'user_message' &&
        candidate.delivery !== 'inserted'
      ) {
        excludeSeq = candidate.seq;
        break;
      }
    }
  }
  const messages: DraftConversation['messages'] = [];
  let left = MAX_DRAFT_CONVERSATION_CHARS;
  for (const item of [...visible].reverse()) {
    if (item.seq <= afterSeq) break;
    if (item.kind !== 'user_message' && item.kind !== 'agent_message') continue;
    const text = item.text.trim();
    if (!text || item.seq === excludeSeq) continue;
    const from = item.kind === 'user_message' ? 'user' : 'assistant';
    if (text.length > left) {
      // One long message can hold the whole agreement: keep its start.
      if (left > 0) messages.push({ from, text: text.slice(0, left) });
      return { messages: messages.reverse(), truncated: true };
    }
    messages.push({ from, text });
    left -= text.length;
  }
  return { messages: messages.reverse(), truncated: false };
}

function toPublicDraft(
  record: DelegationDraftRecord,
  planOverride?: ExecutionPlan,
): DelegationDraft {
  return {
    id: record.id,
    rootSessionId: record.rootSessionId,
    status:
      record.status === 'auto_approve_pending'
        ? 'awaiting_confirm'
        : record.status,
    plan: planOverride ?? parseStoredPlan(record.planJson),
    planHash: record.planHash,
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function toPublicSummary(
  record: DelegationWorkflowRecord,
  live: DelegationWorkflowStatusSnapshot | undefined,
  plan: ExecutionPlan | undefined,
): ChatDelegationSummary {
  const totalSteps = live?.totalSteps ?? plan?.steps.length ?? 0;
  return {
    id: record.id,
    sessionId: record.sessionId,
    workflowId: record.workflowId,
    ...(record.runId ? { runId: record.runId } : {}),
    ...(record.taskQueue ? { taskQueue: record.taskQueue } : {}),
    ...(record.namespace ? { namespace: record.namespace } : {}),
    goal: record.goal,
    status: live?.status ?? record.status,
    approvalMode: record.approvalMode,
    ...(live?.workspaceId ?? record.workspaceId
      ? { workspaceId: live?.workspaceId ?? record.workspaceId }
      : {}),
    queuedForQuota: live?.queuedForQuota ?? record.status === 'queued',
    ...(live?.waitingForApproval
      ? {
          waitingForApproval: {
            stepId: live.waitingForApproval.stepId,
            title: live.waitingForApproval.title,
            ...(live.waitingForApproval.entityRef
              ? { entityRef: live.waitingForApproval.entityRef }
              : {}),
            ...(live.waitingForApproval.dod
              ? { dod: live.waitingForApproval.dod }
              : {}),
            requestedAt: new Date(
              live.waitingForApproval.requestedAt,
            ).toISOString(),
            expiresAt: new Date(
              live.waitingForApproval.expiresAt,
            ).toISOString(),
          },
        }
      : {}),
    currentStepIndex: live?.currentStepIndex ?? 0,
    totalSteps,
    completedSteps: live?.completedSteps ?? 0,
    failedSteps: live?.failedSteps ?? 0,
    consecutiveFailures: live?.consecutiveFailures ?? 0,
    circuitBreakerTripped: Boolean(
      record.circuitBreakerTripped || live?.circuitBreakerTripped,
    ),
    ...(record.circuitBreakerTrippedAt
      ? { circuitBreakerTrippedAt: record.circuitBreakerTrippedAt }
      : {}),
    usedTokens: Math.max(record.usedTokens, live?.usedTokens ?? 0),
    maxTotalTokens: record.maxTotalTokens,
    toolCalls: Math.max(record.toolCalls, live?.toolCalls ?? 0),
    maxToolCalls: record.maxToolCalls,
    ...(plan && planHasWorkflowSteps(plan) ? { hasWorkflowSteps: true } : {}),
    executionMs: Math.max(record.executionMs, live?.executionMs ?? 0),
    ...(record.summary !== undefined ? { summary: record.summary } : {}),
    ...(record.endReason !== undefined ? { endReason: record.endReason } : {}),
    ...(record.reportDeliveredAt
      ? { reportDeliveredAt: record.reportDeliveredAt }
      : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function wrapWorkflowUpdateError(error: unknown): Error {
  if (error instanceof DelegationWorkflowError) return error;
  const cause = (error as { cause?: { message?: string } })?.cause;
  let message: string;
  if (typeof cause?.message === 'string' && cause.message) {
    message = cause.message;
  } else if (error instanceof Error) {
    message = error.message;
  } else {
    message = String(error);
  }
  return new DelegationWorkflowError(message, 409);
}
