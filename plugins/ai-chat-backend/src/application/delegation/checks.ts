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

import type { ExecutionPlan } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  DelegatedApprovalForbidden,
  DelegationDraftNotFound,
  DelegationNotFound,
  DelegationWorkflowError,
  type DelegationOfflineAuthConfig,
  type Principal,
  type Session,
} from '../../domain';
import { assertOwnerCanRead } from '../session/sessionRead';
import type {
  DelegationDraftRecord,
  DelegationWorkflowRecord,
} from '../ports/DelegationStore';
import type { DelegationServiceOptions } from './options';

/** A session, and who asks for something in it. */
export type InSession = { sessionId: string; principal: Principal };

/** A draft of a session, and who asks for something with it. */
export type OnDraft = InSession & { draftId: string };

/** A delegation of a session, and who asks for something with it. */
export type OnDelegation = InSession & { delegationId: string };

/** Only the user decides about a delegation, never a delegated token. */
export function assertNotDelegated(principal: Principal): void {
  if (principal.delegated) throw new DelegatedApprovalForbidden();
}

export function requireOfflineAuth(
  deps: DelegationServiceOptions,
): DelegationOfflineAuthConfig {
  if (!deps.offlineAuth?.enabled) {
    throw new DelegationWorkflowError(
      'Offline OAuth authorization is not enabled for delegations',
      400,
    );
  }
  return deps.offlineAuth;
}

/** The session, when the principal owns it and may read it. */
export async function requireOwnSession(
  deps: DelegationServiceOptions,
  { sessionId, principal }: InSession,
): Promise<Session> {
  const session = await deps.sessions.get(sessionId);
  await assertOwnerCanRead(deps, session, principal);
  return session;
}

/** The draft, when it belongs to the session and its owner. */
export async function requireDraftOf(
  deps: DelegationServiceOptions,
  session: Session,
  draftId: string,
): Promise<DelegationDraftRecord> {
  const draft = await deps.store.getDraft(draftId);
  if (
    !draft ||
    draft.rootSessionId !== session.id ||
    draft.ownerRef !== session.ownerRef
  ) {
    throw new DelegationDraftNotFound(draftId);
  }
  return draft;
}

/** The delegation that the user wants to act on, when it is theirs. */
export async function requireOwnDelegation(
  deps: DelegationServiceOptions,
  input: OnDelegation,
): Promise<DelegationWorkflowRecord> {
  assertNotDelegated(input.principal);
  const session = await requireOwnSession(deps, input);
  const record = await deps.store.getRecord(input.delegationId);
  if (
    !record ||
    record.sessionId !== session.id ||
    record.ownerRef !== session.ownerRef
  ) {
    throw new DelegationNotFound(input.delegationId);
  }
  return record;
}

/** The entities that the administrator or the plan rules out. */
export function deniedEntitiesOf(
  deps: DelegationServiceOptions,
  plan: ExecutionPlan,
): string[] {
  return [...new Set([...deps.denyEntities, ...(plan.denyEntities ?? [])])];
}
