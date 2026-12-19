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
  ApproveAllPendingActionsResponse,
  ChatDelegationList,
  ConfirmDelegationDraftResponse,
  DelegationDraftList,
  DelegationPendingAction,
  DelegationPendingActionList,
  ProposeDelegationPlanResponse,
  RejectAllPendingActionsResponse,
  StopDelegationChainResponse,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  DelegationChainService,
  DelegationPlanService,
  PendingActionService,
} from '../../../application';
import { DelegationDisabled, type Principal } from '../../../domain';
import { parse, pendingActionsQuery } from '../requestSchemas';

export type DelegationUseCases = {
  delegationPlans?: Pick<
    DelegationPlanService,
    'proposePlan' | 'listDrafts' | 'confirmDraft' | 'rejectDraft'
  >;
  pendingActions?: Pick<
    PendingActionService,
    'list' | 'approveOne' | 'approveAll' | 'rejectOne' | 'rejectAll'
  >;
  delegationChains?: Pick<DelegationChainService, 'listChains' | 'stopChain'>;
};

/**
 * HTTP controller for delegated-run plan drafting, confirmation, chain listing
 * and stopping, and pending action approval routes. When `aiChat.delegation`
 * is disabled or inactive, every route fails with `DelegationDisabled` (404).
 */
export class DelegationsController {
  constructor(private readonly useCases: DelegationUseCases) {}

  async proposePlan(
    principal: Principal,
    sessionId: string,
    subjectToken?: string,
  ): Promise<ProposeDelegationPlanResponse> {
    const plans = this.requirePlans();
    const result = await plans.proposePlan({
      sessionId,
      principal,
      ...(subjectToken !== undefined && { subjectToken }),
    });
    if (result.mode === 'auto_approved') {
      return {
        mode: 'auto_approved',
        plan: result.plan,
        chainId: result.chainId,
        delegationId: result.delegationId,
        status: result.status,
        ...(result.queuedAheadCount !== undefined && {
          queuedAheadCount: result.queuedAheadCount,
        }),
      };
    }
    return {
      mode: 'awaiting_confirm',
      plan: result.plan,
      draft: result.draft,
      autoApproveSkippedReasons: result.autoApproveSkippedReasons,
    };
  }

  async listDrafts(
    principal: Principal,
    sessionId: string,
  ): Promise<DelegationDraftList> {
    const plans = this.requirePlans();
    const items = await plans.listDrafts({ sessionId, principal });
    return { items };
  }

  async confirmDraft(
    principal: Principal,
    sessionId: string,
    draftId: string,
    subjectToken?: string,
  ): Promise<ConfirmDelegationDraftResponse> {
    const plans = this.requirePlans();
    return plans.confirmDraft({
      sessionId,
      draftId,
      principal,
      ...(subjectToken !== undefined && { subjectToken }),
    });
  }

  async rejectDraft(
    principal: Principal,
    sessionId: string,
    draftId: string,
  ): Promise<void> {
    const plans = this.requirePlans();
    await plans.rejectDraft({ sessionId, draftId, principal });
  }

  async listPendingActions(
    principal: Principal,
    sessionId: string,
    query: unknown,
  ): Promise<DelegationPendingActionList> {
    const pending = this.requirePendingActions();
    const { status } = parse(pendingActionsQuery, query);
    const items = await pending.list({
      sessionId,
      principal,
      ...(status !== undefined && { status }),
    });
    return { items };
  }

  async approvePendingAction(
    principal: Principal,
    sessionId: string,
    actionId: string,
  ): Promise<DelegationPendingAction> {
    const pending = this.requirePendingActions();
    return pending.approveOne({ sessionId, actionId, principal });
  }

  async rejectPendingAction(
    principal: Principal,
    sessionId: string,
    actionId: string,
  ): Promise<DelegationPendingAction> {
    const pending = this.requirePendingActions();
    return pending.rejectOne({ sessionId, actionId, principal });
  }

  async approveAllPendingActions(
    principal: Principal,
    sessionId: string,
  ): Promise<ApproveAllPendingActionsResponse> {
    const pending = this.requirePendingActions();
    const items = await pending.approveAll({ sessionId, principal });
    return { items };
  }

  async rejectAllPendingActions(
    principal: Principal,
    sessionId: string,
  ): Promise<RejectAllPendingActionsResponse> {
    const pending = this.requirePendingActions();
    const rejectedCount = await pending.rejectAll({ sessionId, principal });
    return { rejectedCount };
  }

  async listChains(
    principal: Principal,
    sessionId: string,
  ): Promise<ChatDelegationList> {
    const chains = this.requireChains();
    const items = await chains.listChains({ sessionId, principal });
    return { items };
  }

  async stopChain(
    principal: Principal,
    sessionId: string,
    chainId: string,
  ): Promise<StopDelegationChainResponse> {
    const chains = this.requireChains();
    return chains.stopChain({ sessionId, chainId, principal });
  }

  private requirePlans() {
    if (!this.useCases.delegationPlans) {
      throw new DelegationDisabled();
    }
    return this.useCases.delegationPlans;
  }

  private requirePendingActions() {
    if (!this.useCases.pendingActions) {
      throw new DelegationDisabled();
    }
    return this.useCases.pendingActions;
  }

  private requireChains() {
    if (!this.useCases.delegationChains) {
      throw new DelegationDisabled();
    }
    return this.useCases.delegationChains;
  }
}
