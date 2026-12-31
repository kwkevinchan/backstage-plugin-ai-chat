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

import type {
  AuthorizeDelegationDraftResponse,
  ExecutionPlan,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  ChatDomainError,
  DelegationDraftConflict,
  DelegationOAuthStateInvalid,
  DelegationOfflineTokenRequired,
  DelegationWorkflowError,
  planRequiresWriteScope,
  type DelegationOfflineAuthConfig,
} from '../../domain';
import type {
  ClaimedDraft,
  DelegationOAuthStateRecord,
} from '../ports/DelegationStore';
import {
  assertNotDelegated,
  requireDraftOf,
  requireOfflineAuth,
  requireOwnSession,
  type OnDraft,
} from './checks';
import { parseStoredPlan } from './delegationViews';
import type { DelegationServiceOptions } from './options';
import {
  buildWorkflowSteps,
  DelegationCompensationFailedError,
  startWorkflowForPlan,
} from './startDelegation';
import { assertTokenOfOwner } from './verifyTokenOwner';

/** How long the user has to come back from the sign-in page (10 minutes). */
const OAUTH_STATE_TTL_SECONDS = 600;

export type CompleteOfflineAuthResult = {
  sessionId: string;
  delegationId?: string;
  workflowId?: string;
  redirectUrl: string;
};

/**
 * Begins the Authorization Code + PKCE offline token flow for a pending
 * draft. Returns the IdP authorization URL to redirect the browser once.
 */
export async function beginOfflineAuth(
  deps: DelegationServiceOptions,
  input: OnDraft & { redirectAfter?: string },
): Promise<AuthorizeDelegationDraftResponse> {
  assertNotDelegated(input.principal);
  const offlineAuth = requireOfflineAuth(deps);
  const session = await requireOwnSession(deps, input);
  const draft = await requireDraftOf(deps, session, input.draftId);
  const now = deps.clock.now();
  if (
    draft.status !== 'awaiting_confirm' ||
    draft.expiresAt <= now.toISOString()
  ) {
    throw new DelegationDraftConflict(input.draftId, draft.status);
  }

  const plan = parseStoredPlan(draft.planJson);
  // Only a check: the steps are built again when the workflow starts.
  await buildWorkflowSteps(deps, plan, input.principal.credentials);
  return createAuthorizationUrl(deps, offlineAuth, {
    draftId: draft.id,
    sessionId: session.id,
    ownerRef: session.ownerRef,
    plan,
    redirectAfter: input.redirectAfter,
    now,
  });
}

/** Stores the single-use PKCE state and returns where the user signs in. */
export async function createAuthorizationUrl(
  deps: DelegationServiceOptions,
  offlineAuth: DelegationOfflineAuthConfig,
  input: {
    draftId: string;
    sessionId: string;
    ownerRef: string;
    plan: ExecutionPlan;
    redirectAfter?: string;
    now: Date;
  },
): Promise<AuthorizeDelegationDraftResponse> {
  const scopes = computeOfflineScopes(input.plan, offlineAuth);
  const { state, codeVerifier, codeChallenge } =
    deps.offlineAuthPort.createPkceChallenge();
  const redirectAfter = sanitizeRelativePath(input.redirectAfter);
  await deps.store.createOAuthState({
    state,
    draftId: input.draftId,
    sessionId: input.sessionId,
    ownerRef: input.ownerRef,
    codeVerifier,
    scopes,
    ...(redirectAfter ? { redirectAfter } : {}),
    expiresAt: new Date(
      input.now.getTime() + OAUTH_STATE_TTL_SECONDS * 1000,
    ).toISOString(),
    createdAt: input.now.toISOString(),
  });

  const authUrl = new URL(offlineAuth.authorizationUrl);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', offlineAuth.clientId);
  authUrl.searchParams.set('redirect_uri', offlineAuth.redirectUri);
  authUrl.searchParams.set('scope', scopes.join(' '));
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return { authorizationUrl: authUrl.toString(), state };
}

/** Where the browser goes when the callback failed with an expected error. */
const errorRedirects = new WeakMap<Error, string>();

/**
 * The page to send the browser back to after a failed callback. Undefined
 * when the error is not an expected one, or came before the state was read.
 */
export function callbackErrorRedirect(error: unknown): string | undefined {
  return error instanceof Error ? errorRedirects.get(error) : undefined;
}

/**
 * Completes the OAuth 2.0 Authorization Code + PKCE callback: atomically
 * consumes the single-use `state`, exchanges `code` + `code_verifier` for an
 * offline refresh token, seals ONLY `{ refreshToken }` into a compact JWE
 * bound to `(workflowId, ownerRef, trigger: 'user')` without ever persisting
 * or logging plaintext tokens, and starts the external delegation workflow.
 */
export async function completeOfflineAuthCallback(
  deps: DelegationServiceOptions,
  input: { state?: string; code?: string; error?: string },
): Promise<CompleteOfflineAuthResult> {
  const { offlineAuth } = deps;
  if (!offlineAuth?.enabled) {
    throw new DelegationOAuthStateInvalid(
      'Offline OAuth authorization is not enabled',
    );
  }
  const state = input.state?.trim();
  if (!state) {
    throw new DelegationOAuthStateInvalid('Missing OAuth state parameter');
  }
  const now = deps.clock.now();
  const nowIso = now.toISOString();
  const stored = await deps.store.consumeOAuthState({ state, nowIso });
  if (!stored) {
    throw new DelegationOAuthStateInvalid(
      'OAuth state is invalid, already used, or expired',
    );
  }

  const returnUrl = sessionReturnUrl(deps, offlineAuth, stored);
  if (input.error) {
    await demotePendingDraft(deps, stored.draftId);
    return {
      sessionId: stored.sessionId,
      redirectUrl: withAuthResult(returnUrl, offlineAuth, input.error),
    };
  }
  try {
    const delegation = await startFromCallback(deps, {
      offlineAuth,
      stored,
      code: input.code,
      now,
    });
    return {
      sessionId: stored.sessionId,
      delegationId: delegation.id,
      workflowId: delegation.workflowId,
      redirectUrl: withAuthResult(returnUrl, offlineAuth),
    };
  } catch (error) {
    if (error instanceof ChatDomainError) {
      deps.logger.warn(
        `Delegation authorization of draft ${stored.draftId} failed: ${error.message}`,
      );
      errorRedirects.set(
        error,
        withAuthResult(returnUrl, offlineAuth, error.code),
      );
    }
    throw error;
  }
}

/** Trades the code for a token and starts the workflow of the draft. */
async function startFromCallback(
  deps: DelegationServiceOptions,
  input: {
    offlineAuth: DelegationOfflineAuthConfig;
    stored: DelegationOAuthStateRecord;
    code?: string;
    now: Date;
  },
) {
  const { offlineAuth, stored, now } = input;
  const nowIso = now.toISOString();
  const code = input.code?.trim();
  if (!code) {
    await demotePendingDraft(deps, stored.draftId);
    throw new DelegationOAuthStateInvalid('Missing OAuth authorization code');
  }

  let tokens: Awaited<
    ReturnType<
      DelegationServiceOptions['offlineAuthPort']['exchangeAuthorizationCode']
    >
  >;
  try {
    tokens = await deps.offlineAuthPort.exchangeAuthorizationCode({
      offlineAuth,
      code,
      codeVerifier: stored.codeVerifier,
    });
  } catch (error) {
    await demotePendingDraft(deps, stored.draftId);
    throw error;
  }
  const { refreshToken, degradedReason } = tokens;
  if (degradedReason) {
    deps.telemetry?.offlineAuthDegraded(degradedReason);
  }
  if (!refreshToken) {
    await demotePendingDraft(deps, stored.draftId);
    throw new DelegationWorkflowError(
      'Identity provider did not issue an offline refresh token',
      502,
    );
  }

  let claim: ClaimedDraft | undefined;
  try {
    assertTokenOfOwner(stored.ownerRef, tokens.idToken, tokens.accessToken);
    if (degradedReason && offlineAuth.requireOfflineToken) {
      throw new DelegationOfflineTokenRequired();
    }
    claim = await deps.store.claimDraftForConfirmation({
      draftId: stored.draftId,
      rootSessionId: stored.sessionId,
      ownerRef: stored.ownerRef,
      nowIso,
    });
    if (!claim) {
      throw new DelegationDraftConflict(stored.draftId);
    }
    return await startClaimedDraft(deps, {
      offlineAuth,
      claim,
      refreshToken,
      now,
    });
  } catch (error) {
    await revokeUnusedToken(deps, offlineAuth, refreshToken);
    if (error instanceof DelegationCompensationFailedError) {
      // Compensation stop failed: keep the draft claimed so the user cannot
      // trigger a duplicate workflow alongside the running orphan.
      throw error;
    }
    if (claim) {
      // Always downgrade to `awaiting_confirm` (never back to
      // `auto_approve_pending`) so the user can manually approve or reject.
      await deps.store.revertDraftToAwaitingConfirm({
        draftId: claim.draft.id,
        status: 'awaiting_confirm',
        nowIso: deps.clock.now().toISOString(),
      });
    } else {
      await demotePendingDraft(deps, stored.draftId);
    }
    throw error;
  }
}

/** Downgrades an `auto_approve_pending` draft to `awaiting_confirm` (or `expired`). */
async function demotePendingDraft(
  deps: DelegationServiceOptions,
  draftId: string,
): Promise<void> {
  try {
    await deps.store.demoteAutoApprovePendingDraft({
      draftId,
      nowIso: deps.clock.now().toISOString(),
    });
  } catch (error) {
    deps.logger.warn(
      `Could not downgrade pending auto-approve draft ${draftId}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

async function startClaimedDraft(
  deps: DelegationServiceOptions,
  input: {
    offlineAuth: DelegationOfflineAuthConfig;
    claim: ClaimedDraft;
    refreshToken: string;
    now: Date;
  },
) {
  const { offlineAuth, now } = input;
  const { draft, previousStatus } = input.claim;
  const plan = parseStoredPlan(draft.planJson);
  const delegationId = deps.ids.next();
  const workflowId = `delegation-${delegationId}`;
  const sealedTicket = deps.offlineAuthPort.sealOfflineRefreshTicket(
    {
      workflowId,
      requestedBy: draft.ownerRef,
      exp: Math.floor(now.getTime() / 1000) + offlineAuth.ticketTtlSeconds,
      trigger: 'user',
      refreshToken: input.refreshToken,
    },
    offlineAuth.encryptionKey,
  );
  return startWorkflowForPlan(deps, {
    delegationId,
    workflowId,
    sessionId: draft.rootSessionId,
    ownerRef: draft.ownerRef,
    plan: {
      ...plan,
      expiresAt: new Date(now.getTime() + plan.ttlSeconds * 1000).toISOString(),
    },
    approvalMode:
      previousStatus === 'auto_approve_pending' ? 'auto_approved' : 'manual',
    sealedTicket,
  });
}

/** The delegation did not start, so nothing uses the token. */
async function revokeUnusedToken(
  deps: DelegationServiceOptions,
  offlineAuth: DelegationOfflineAuthConfig,
  refreshToken: string,
): Promise<void> {
  try {
    await deps.offlineAuthPort.revokeRefreshToken({
      offlineAuth,
      refreshToken,
    });
  } catch (error) {
    deps.logger.warn(
      `Could not revoke unused offline refresh token after delegation callback failure: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

function computeOfflineScopes(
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

/** Where the browser goes after the sign-in: the page it came from. */
function sessionReturnUrl(
  deps: DelegationServiceOptions,
  offlineAuth: DelegationOfflineAuthConfig,
  stored: DelegationOAuthStateRecord,
): string {
  const path =
    stored.redirectAfter ??
    `${deps.notificationLinkPath}/${encodeURIComponent(stored.sessionId)}`;
  const base = offlineAuth.frontendReturnBaseUrl;
  return base ? `${base}${path}` : path;
}

/** The return URL with the outcome: `ok`, or the error. */
function withAuthResult(
  returnUrl: string,
  offlineAuth: DelegationOfflineAuthConfig,
  error?: string,
): string {
  const url = new URL(returnUrl, 'http://localhost');
  url.searchParams.delete('delegationAuth');
  url.searchParams.delete('delegationAuthError');
  if (error) {
    url.searchParams.set('delegationAuthError', error.slice(0, 64));
  } else {
    url.searchParams.set('delegationAuth', 'ok');
  }
  return offlineAuth.frontendReturnBaseUrl
    ? url.toString()
    : `${url.pathname}${url.search}`;
}

function sanitizeRelativePath(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return undefined;
  if (/[\r\n]/.test(trimmed)) return undefined;
  return trimmed;
}
