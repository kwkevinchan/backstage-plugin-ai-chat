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
  AppendDelegationMessageResponse,
  ApproveDelegationStepResponse,
  AuthorizeDelegationDraftResponse,
  ChatDelegationList,
  ConfirmDelegationDraftResponse,
  DelegationDraftList,
  ProposeDelegationPlanResponse,
  StopDelegationResponse,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  callbackErrorRedirect,
  type DelegationService,
} from '../../../application';
import { DelegationDisabled, type Principal } from '../../../domain';
import {
  appendDelegationMessageBody,
  approveDelegationStepBody,
  authorizeDelegationDraftBody,
  stopDelegationBody,
} from '../schemas/delegations';
import { parse } from '../schemas/parse';

export type DelegationUseCases = {
  delegations?: Pick<
    DelegationService,
    | 'proposePlan'
    | 'listDrafts'
    | 'beginOfflineAuth'
    | 'completeOfflineAuthCallback'
    | 'confirmDraft'
    | 'rejectDraft'
    | 'listDelegations'
    | 'approveStep'
    | 'appendMessage'
    | 'stopDelegation'
  >;
};

/**
 * HTTP controller for Temporal-backed delegation plan drafting, offline OAuth
 * authorization, confirmation, workflow listing, step approval, message
 * appending, and stopping. When `aiChat.delegation` is disabled or inactive,
 * every route fails with `DelegationDisabled` (404).
 */
export class DelegationsController {
  constructor(private readonly useCases: DelegationUseCases) {}

  async proposePlan(
    principal: Principal,
    sessionId: string,
  ): Promise<ProposeDelegationPlanResponse> {
    const delegations = this.requireDelegations();
    return delegations.proposePlan({
      sessionId,
      principal,
    });
  }

  async listDrafts(
    principal: Principal,
    sessionId: string,
  ): Promise<DelegationDraftList> {
    const delegations = this.requireDelegations();
    const items = await delegations.listDrafts({ sessionId, principal });
    return { items };
  }

  async authorizeDraft(
    principal: Principal,
    sessionId: string,
    draftId: string,
    body: unknown,
  ): Promise<AuthorizeDelegationDraftResponse> {
    const delegations = this.requireDelegations();
    const { redirectAfter } = parse(authorizeDelegationDraftBody, body);
    return delegations.beginOfflineAuth({
      sessionId,
      draftId,
      principal,
      ...(redirectAfter !== undefined && { redirectAfter }),
    });
  }

  async completeOAuthCallback(query: {
    state?: unknown;
    code?: unknown;
    error?: unknown;
  }): Promise<{ redirectUrl: string }> {
    const delegations = this.requireDelegations();
    try {
      const result = await delegations.completeOfflineAuthCallback({
        state: typeof query.state === 'string' ? query.state : undefined,
        code: typeof query.code === 'string' ? query.code : undefined,
        error: typeof query.error === 'string' ? query.error : undefined,
      });
      return { redirectUrl: result.redirectUrl };
    } catch (error) {
      // Back to the chat, not a JSON error page in the sign-in window.
      const redirectUrl = callbackErrorRedirect(error);
      if (redirectUrl) return { redirectUrl };
      throw error;
    }
  }

  async confirmDraft(
    principal: Principal,
    sessionId: string,
    draftId: string,
  ): Promise<ConfirmDelegationDraftResponse> {
    const delegations = this.requireDelegations();
    return delegations.confirmDraft({
      sessionId,
      draftId,
      principal,
    });
  }

  async rejectDraft(
    principal: Principal,
    sessionId: string,
    draftId: string,
  ): Promise<void> {
    const delegations = this.requireDelegations();
    await delegations.rejectDraft({ sessionId, draftId, principal });
  }

  async listDelegations(
    principal: Principal,
    sessionId: string,
  ): Promise<ChatDelegationList> {
    const delegations = this.requireDelegations();
    const items = await delegations.listDelegations({ sessionId, principal });
    return { items };
  }

  async approveStep(
    principal: Principal,
    sessionId: string,
    delegationId: string,
    body: unknown,
  ): Promise<ApproveDelegationStepResponse> {
    const delegations = this.requireDelegations();
    const parsed = parse(approveDelegationStepBody, body);
    return delegations.approveStep({
      sessionId,
      delegationId,
      stepId: parsed.stepId,
      decision: parsed.decision,
      ...(parsed.reason !== undefined && { reason: parsed.reason }),
      ...(parsed.inputHash !== undefined && { inputHash: parsed.inputHash }),
      principal,
    });
  }

  async appendMessage(
    principal: Principal,
    sessionId: string,
    delegationId: string,
    body: unknown,
  ): Promise<AppendDelegationMessageResponse> {
    const delegations = this.requireDelegations();
    const { message } = parse(appendDelegationMessageBody, body);
    return delegations.appendMessage({
      sessionId,
      delegationId,
      message,
      principal,
    });
  }

  async stopDelegation(
    principal: Principal,
    sessionId: string,
    delegationId: string,
    body: unknown,
  ): Promise<StopDelegationResponse> {
    const delegations = this.requireDelegations();
    const { reason } = parse(stopDelegationBody, body);
    return delegations.stopDelegation({
      sessionId,
      delegationId,
      ...(reason !== undefined && { reason }),
      principal,
    });
  }

  private requireDelegations() {
    if (!this.useCases.delegations) {
      throw new DelegationDisabled();
    }
    return this.useCases.delegations;
  }
}
