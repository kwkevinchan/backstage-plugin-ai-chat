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

import { DelegationIdpTokenRequired } from '../../domain';
import * as authorize from './authorizeDelegation';
import {
  assertNotDelegated,
  requireOwnSession,
  type InSession,
  type OnDelegation,
  type OnDraft,
} from './checks';
import * as draft from './draftDelegation';
import * as operate from './operateDelegation';
import type { DelegationServiceOptions } from './options';
import * as sync from './syncDelegation';

/**
 * What the routes, the `propose_delegation` tool and the action of the
 * workflow call. Each method runs one step in the life of a delegation:
 * `draftDelegation.ts`, `authorizeDelegation.ts` (which starts the workflow
 * through `startDelegation.ts`), `operateDelegation.ts` and
 * `syncDelegation.ts`.
 */
export class DelegationService {
  constructor(private readonly deps: DelegationServiceOptions) {}

  async proposePlan(input: draft.ProposePlanInput) {
    return draft.proposePlan(this.deps, input);
  }

  async listDrafts(input: InSession) {
    return draft.listDrafts(this.deps, input);
  }

  async rejectDraft(input: OnDraft) {
    return draft.rejectDraft(this.deps, input);
  }

  async beginOfflineAuth(input: OnDraft & { redirectAfter?: string }) {
    return authorize.beginOfflineAuth(this.deps, input);
  }

  async completeOfflineAuthCallback(input: {
    state?: string;
    code?: string;
    error?: string;
  }) {
    return authorize.completeOfflineAuthCallback(this.deps, input);
  }

  /**
   * Direct confirmation is disabled: delegations always require an offline
   * refresh token obtained via `beginOfflineAuth` and the OAuth2 PKCE callback.
   */
  async confirmDraft(input: OnDraft): Promise<never> {
    assertNotDelegated(input.principal);
    await requireOwnSession(this.deps, input);
    throw new DelegationIdpTokenRequired();
  }

  async listDelegations(input: InSession) {
    return operate.listDelegations(this.deps, input);
  }

  async approveStep(input: operate.ApproveStepInput) {
    return operate.approveStep(this.deps, input);
  }

  async appendMessage(input: OnDelegation & { message: string }) {
    return operate.appendMessage(this.deps, input);
  }

  async stopDelegation(input: OnDelegation & { reason?: string }) {
    return operate.stopDelegation(this.deps, input);
  }

  async reconcileFallbackReports(input: {
    sessionId: string;
    ownerRef: string;
  }) {
    return sync.reconcileFallbackReports(this.deps, input);
  }

  async deliverResult(input: {
    authenticatedOwnerRef: string;
    payload: sync.DeliverDelegationResultInput;
  }) {
    return sync.deliverResult(this.deps, input);
  }

  async hasActiveDelegation(sessionId: string) {
    return sync.hasActiveDelegation(this.deps, sessionId);
  }
}
