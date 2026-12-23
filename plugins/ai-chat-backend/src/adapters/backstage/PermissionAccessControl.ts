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
  BackstageCredentials,
  PermissionsService,
} from '@backstage/backend-plugin-api';
import { AuthorizeResult } from '@backstage/plugin-permission-common';
import type { PolicyDecision } from '@backstage/plugin-permission-common';
import {
  aiChatDelegationAutoApprovePermission,
  aiChatRunCancelPermission,
  aiChatSessionReadPermission,
  aiChatToolsetUsePermission,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AccessControl } from '../../application/ports';
import {
  allowsSessionRead,
  isSessionOwner,
  shareNamesPrincipal,
  type Principal,
  type Share,
  type Session,
} from '../../domain';
import { sessionAccessFrom, type SessionAccess } from './sessionAccess';
import type { ToolsetAccess } from './toolsetAccess';

/** Guest users must not see signed-in shares when a policy returns conditions. */
function sharesForPolicy(
  principal: Principal,
  shares: readonly Share[],
): readonly Share[] {
  if (principal.guest !== true) return shares;
  return shares.filter(share => share.audience !== 'signed-in');
}

/**
 * `AccessControl` on the Backstage permission framework (SH-05, T-08).
 *
 * ALLOW is what this app returns when the framework is off. An admin must not
 * read a conversation, so ALLOW falls back to the owner and the shares. DENY
 * refuses even the owner. CONDITIONAL applies only the conditions the policy
 * returned.
 */
export class PermissionAccessControl implements AccessControl {
  constructor(
    private readonly deps: {
      permissions: PermissionsService;
      authorizer: (
        decision: PolicyDecision,
        resource: SessionAccess | undefined,
      ) => boolean;
      toolsetAuthorizer: (
        decision: PolicyDecision,
        resource: ToolsetAccess | undefined,
      ) => boolean;
      /**
       * `permission.enabled`. The framework answers ALLOW when it is off, so
       * this tells an ALLOW of a policy from the default.
       */
      permissionsEnabled?: boolean;
    },
  ) {}

  async canReadSession(input: {
    session: Pick<Session, 'id' | 'ownerRef'>;
    principal: Principal;
    shares: readonly Share[];
  }): Promise<boolean> {
    const [decision] = await this.deps.permissions.authorizeConditional(
      [{ permission: aiChatSessionReadPermission }],
      {
        credentials: input.principal.credentials as BackstageCredentials,
      },
    );
    if (decision.result === AuthorizeResult.DENY) return false;
    if (decision.result === AuthorizeResult.CONDITIONAL) {
      return this.deps.authorizer(
        decision,
        sessionAccessFrom(
          input.session,
          sharesForPolicy(input.principal, input.shares),
        ),
      );
    }
    return allowsSessionRead(input.session, input.principal, input.shares);
  }

  /**
   * `ai-chat.run.cancel`, asked after the read. DENY refuses even the owner.
   * CONDITIONAL applies the conditions of the policy. ALLOW of a policy lets
   * the owner, or a caller a share names (a user or a group), stop the run.
   * A caller who can read only through a signed-in share cannot stop it.
   * With the framework off, only the owner may.
   */
  async canCancelRun(input: {
    session: Pick<Session, 'id' | 'ownerRef'>;
    principal: Principal;
    shares: readonly Share[];
  }): Promise<boolean> {
    const [decision] = await this.deps.permissions.authorizeConditional(
      [{ permission: aiChatRunCancelPermission }],
      {
        credentials: input.principal.credentials as BackstageCredentials,
      },
    );
    if (decision.result === AuthorizeResult.DENY) return false;
    if (decision.result === AuthorizeResult.CONDITIONAL) {
      return this.deps.authorizer(
        decision,
        sessionAccessFrom(
          input.session,
          sharesForPolicy(input.principal, input.shares),
        ),
      );
    }
    if (isSessionOwner(input.session, input.principal.userRef)) return true;
    if (!this.deps.permissionsEnabled) return false;
    return input.shares.some(share =>
      shareNamesPrincipal(share, input.principal),
    );
  }

  /**
   * ALLOW (also what this app returns when the framework is off) is every
   * toolset, DENY none. CONDITIONAL applies the conditions to each toolset.
   */
  async usableToolsets(input: {
    principal: Principal;
    toolsetIds: readonly string[];
  }): Promise<string[]> {
    const [decision] = await this.deps.permissions.authorizeConditional(
      [{ permission: aiChatToolsetUsePermission }],
      {
        credentials: input.principal.credentials as BackstageCredentials,
      },
    );
    if (decision.result === AuthorizeResult.ALLOW) return [...input.toolsetIds];
    if (decision.result === AuthorizeResult.DENY) return [];
    return input.toolsetIds.filter(id =>
      this.deps.toolsetAuthorizer(decision, { id }),
    );
  }

  /**
   * `ai-chat.delegation.auto-approve` (D-38, D-44). Returns `false` whenever
   * `permission.enabled !== true` so automatic delegation approval never turns
   * on when the permission framework is off.
   */
  async canAutoApproveDelegation(principal: Principal): Promise<boolean> {
    if (this.deps.permissionsEnabled !== true) {
      return false;
    }
    const [decision] = await this.deps.permissions.authorize(
      [{ permission: aiChatDelegationAutoApprovePermission }],
      {
        credentials: principal.credentials as BackstageCredentials,
      },
    );
    return decision.result === AuthorizeResult.ALLOW;
  }
}
