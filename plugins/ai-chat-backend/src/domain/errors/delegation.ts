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

import { ChatDomainError } from './base';

/** Delegated runs are disabled or inactive on this backend. */
export class DelegationDisabled extends ChatDomainError {
  constructor() {
    super('DELEGATION_DISABLED', 'Delegated runs are not enabled');
  }
}

/** The session has no execution plan draft with this id. */
export class DelegationDraftNotFound extends ChatDomainError {
  constructor(draftId: string) {
    super('DELEGATION_DRAFT_NOT_FOUND', `There is no draft ${draftId}`);
  }
}

/** The execution plan draft is no longer awaiting confirmation (already decided or expired). */
export class DelegationDraftConflict extends ChatDomainError {
  /** `status` is what the draft has become, when the caller read it. */
  constructor(draftId: string, status?: string) {
    super(
      'DELEGATION_DRAFT_CONFLICT',
      `Draft ${draftId} is no longer awaiting confirmation${
        status ? ` (${status})` : ''
      }`,
      { draftId, ...(status && { status }) },
    );
  }
}

/** Confirming or auto-approving a delegation requires an offline authorization redirect or live IdP bearer token. */
export class DelegationIdpTokenRequired extends ChatDomainError {
  constructor() {
    super(
      'DELEGATION_IDP_TOKEN_REQUIRED',
      'Complete authorization so a delegation credential can be sealed for this workflow',
    );
  }
}

/** A delegated credential attempted to change something or to approve it. */
export class DelegatedApprovalForbidden extends ChatDomainError {
  constructor() {
    super(
      'DELEGATED_APPROVAL_FORBIDDEN',
      'Delegated credentials cannot change data, confirm plans or approve actions',
    );
  }
}

/**
 * Drafting a delegation plan requires a persisted user message written in the
 * session itself; messages copied in by a fork do not count.
 */
export class DelegationDraftUserMessageMissing extends ChatDomainError {
  constructor(sessionId: string) {
    super(
      'DELEGATION_DRAFT_USER_MESSAGE_MISSING',
      `Session ${sessionId} has no user message of its own to draft a delegation plan from`,
    );
  }
}

/** The drafting model needs information that the user has not given. */
export class DelegationDraftInformationMissing extends ChatDomainError {
  constructor(readonly missing: readonly string[]) {
    super(
      'DELEGATION_DRAFT_INFORMATION_MISSING',
      `The plan needs more information: ${missing.join('; ')}`,
    );
  }
}

/** The input of a workflow step does not match the contract of the workflow. */
export class DelegationDraftInputInvalid extends ChatDomainError {
  constructor(details: string) {
    super(
      'DELEGATION_DRAFT_INPUT_INVALID',
      `The input of a workflow step is not valid: ${details}`,
    );
  }
}

/** The drafting model call exceeded the configured draft timeout. */
export class DelegationDraftTimeout extends ChatDomainError {
  constructor(message = 'Execution plan drafting timed out') {
    super('DELEGATION_DRAFT_TIMEOUT', message);
  }
}

/** The drafting model returned output that could not be parsed as a plan JSON object. */
export class DelegationDraftFormatInvalid extends ChatDomainError {
  constructor(
    message = 'Draft model output is not a valid execution plan JSON object',
  ) {
    super('DELEGATION_DRAFT_FORMAT_INVALID', message);
  }
}

/** The drafted execution plan contained no valid steps after sanitization. */
export class DelegationDraftEmptySteps extends ChatDomainError {
  constructor(
    message = 'Execution plan draft must contain at least one valid step',
  ) {
    super('DELEGATION_DRAFT_EMPTY_STEPS', message);
  }
}

/** A session cannot be deleted or archived while it still has an active delegation workflow. */
export class DelegationAlreadyActive extends ChatDomainError {
  constructor(sessionId: string, action: 'delete' | 'archive' = 'delete') {
    super(
      'DELEGATION_ALREADY_ACTIVE',
      action === 'archive'
        ? `Session ${sessionId} still has an active delegation; stop it or wait for it to finish before archiving the session`
        : `Session ${sessionId} still has an active delegation; stop it before deleting the session`,
    );
  }
}

/** The session has no delegation with this id. */
export class DelegationNotFound extends ChatDomainError {
  constructor(delegationId: string) {
    super('DELEGATION_NOT_FOUND', `There is no delegation ${delegationId}`);
  }
}

/** A drafted step targeted a catalog entity blocked by `aiChat.delegation.denyEntities`. */
export class DelegationEntityDenied extends ChatDomainError {
  constructor(entityRef: string) {
    super(
      'DELEGATION_ENTITY_DENIED',
      `Target entity "${entityRef}" is blocked by delegation policy`,
      { entityRef },
    );
  }
}

/** OAuth authorization callback state is missing, expired, or does not match the initiating owner. */
export class DelegationOAuthStateInvalid extends ChatDomainError {
  constructor(message = 'Authorization state is invalid or expired') {
    super('DELEGATION_OAUTH_STATE_INVALID', message);
  }
}

/** `requireOfflineToken` is set and the sign-in returned no confirmed offline token. */
export class DelegationOfflineTokenRequired extends ChatDomainError {
  constructor() {
    super(
      'DELEGATION_OFFLINE_TOKEN_REQUIRED',
      'The delegation was not started: the identity provider did not issue a confirmed offline token. Ask an administrator to check that the offline_access scope and role are in effect at the identity provider.',
    );
  }
}

/** A Temporal workflow query or update was rejected by the delegation workflow. */
export class DelegationWorkflowError extends ChatDomainError {
  readonly statusCode: number;

  constructor(message: string, statusCode = 409) {
    super('DELEGATION_WORKFLOW_ERROR', message);
    this.statusCode = statusCode;
  }
}
