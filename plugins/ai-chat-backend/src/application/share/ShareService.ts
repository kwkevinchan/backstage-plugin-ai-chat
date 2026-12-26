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

import type { Clock, IdGenerator, ItemLog } from '@kwkevinchan/ai-chat-harness';
import {
  InvalidShare,
  LiveSharingDisabled,
  MAX_SUBJECT_REF_LENGTH,
  ShareNotFound,
  SignedInSharingDisabled,
  createShareScope,
  liveShareExpiry,
  normalizeSubjectRef,
  shareModeOf,
  updatedShareScope,
  type LiveShareLimits,
  type NewShare,
  type Principal,
  type ShareAudience,
  type ShareChange,
  type ShareMode,
} from '../../domain';
import type {
  AccessControl,
  AuditLog,
  SessionRepository,
  ShareRecipientPage,
  ShareRecipients,
  ShareRepository,
} from '../ports';
import { assertOwnerCanRead } from '../session/sessionRead';
import {
  auditedShareWrite,
  latestSeq,
  shareAuditEvent,
  shareViewOf,
  type ShareView,
} from './shareChanges';

export interface ShareServiceDeps {
  sessions: SessionRepository;
  access: Pick<AccessControl, 'canReadSession'>;
  shares: ShareRepository;
  items: ItemLog;
  audit: AuditLog;
  clock: Clock;
  ids: IdGenerator;
  live: LiveShareLimits;
  /** `aiChat.sharing.signedInUsers`. On when left out. */
  signedInUsers?: { enabled: boolean };
  /**
   * Catalog check for a new named share, and the recipient search.
   * Required: a named share is not created when this cannot be reached.
   */
  recipients: ShareRecipients;
}

/**
 * Domain service converging session sharing operations: list, share, update,
 * and revoke. Every operation verifies ownership and `ai-chat.session.read`
 * (`assertOwnerCanRead`), and mutations write through `auditedShareWrite`.
 */
export class ShareService {
  constructor(private readonly deps: ShareServiceDeps) {}

  /**
   * The shares of a session that are not cancelled, oldest first, for its
   * owner: who sees the session and until when (SH-10).
   * Throws `NotSessionOwner`.
   */
  async list(input: {
    principal: Principal;
    sessionId: string;
  }): Promise<ShareView[]> {
    const session = await this.deps.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    const shares = await this.deps.shares.listBySession(session.id);
    return shares
      .filter(share => share.revokedAt === undefined)
      .map(share => shareViewOf(share, this.deps.clock));
  }

  /**
   * The owner shares a session, read-only, with a user or a group, or with
   * every signed-in user (SH-01). A named share is checked against the
   * catalog with the caller's credentials before it is stored. Throws
   * `NotSessionOwner`, `InvalidShare`, `LiveSharingDisabled` for a live
   * share when the administrator turned them off, or
   * `SignedInSharingDisabled` for a signed-in share when those are off.
   * Throws when the catalog cannot be reached for a named share.
   */
  async share(input: {
    principal: Principal;
    sessionId: string;
    /** `subject` by default. */
    audience?: ShareAudience;
    subjectRef?: string;
    /**
     * Entity the caller found `subjectRef` through. Checked, not stored.
     * Not allowed when `audience` is `signed-in`.
     */
    viaRef?: string;
    /** `snapshot` by default (D-21). */
    mode?: ShareMode;
    includeToolOutputs?: boolean;
    includeLaterToolOutputs?: boolean;
    /** Live only: the life of the share; `defaultHours` when left out. */
    hours?: number;
  }): Promise<ShareView> {
    const { sessions, shares, items, audit, clock, ids, live } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    const audience = input.audience ?? 'subject';
    const subjectRef = subjectRefForShare(audience, input.subjectRef, session);
    if (audience === 'signed-in' && input.viaRef !== undefined) {
      throw new InvalidShare(
        'viaRef is not allowed when audience is signed-in',
      );
    }
    if (
      audience === 'signed-in' &&
      this.deps.signedInUsers?.enabled === false
    ) {
      throw new SignedInSharingDisabled();
    }
    const mode = input.mode ?? 'snapshot';
    if (mode === 'snapshot' && input.hours !== undefined) {
      throw new InvalidShare('hours is only for a share that keeps updating');
    }
    if (mode === 'live' && !live.enabled) throw new LiveSharingDisabled();
    const expiresAt =
      mode === 'live'
        ? liveShareExpiry(clock.now(), input.hours, live)
        : undefined;
    const scope = createShareScope(
      {
        mode,
        ...(input.includeToolOutputs !== undefined && {
          includeToolOutputs: input.includeToolOutputs,
        }),
        ...(input.includeLaterToolOutputs !== undefined && {
          includeLaterToolOutputs: input.includeLaterToolOutputs,
        }),
      },
      await latestSeq(items, session.id),
    );
    if (audience === 'subject' && subjectRef !== undefined) {
      const allowed = await this.deps.recipients.allows({
        principal: input.principal,
        subjectRef,
        ...(input.viaRef !== undefined && { viaRef: input.viaRef }),
      });
      if (!allowed) {
        throw new InvalidShare(
          'The recipient is not in the catalog or not allowed by the administrator',
        );
      }
    }
    const draft: NewShare & { id: string } = {
      id: ids.next(),
      sessionId: session.id,
      audience,
      ...(subjectRef !== undefined && { subjectRef }),
      ...scope,
      ...(expiresAt !== undefined && { expiresAt }),
      createdBy: input.principal.userRef,
    };
    const share = await auditedShareWrite(
      audit,
      shareAuditEvent('session-share', input.principal.userRef, draft),
      () => shares.add(draft),
      () => new InvalidShare('The share was not stored'),
    );
    return shareViewOf(share, clock);
  }

  /**
   * Recipients the caller may share with. The catalog is read with the
   * caller's credentials. Throws when the catalog cannot be reached.
   */
  searchRecipients(input: {
    principal: Principal;
    query: string;
  }): Promise<ShareRecipientPage> {
    return this.deps.recipients.search(input);
  }

  /**
   * The owner changes a share: moves a snapshot to now (SH-08), shows or hides
   * the tool output (SH-02, SH-09), or gives a live share a new expiry (SH-11).
   * Throws `NotSessionOwner`, `ShareNotFound` (also for a cancelled share),
   * `InvalidShare`, or `LiveSharingDisabled`.
   */
  async update(
    input: {
      principal: Principal;
      sessionId: string;
      shareId: string;
      /** Live only: hours from now. */
      hours?: number;
    } & ShareChange,
  ): Promise<ShareView> {
    const { sessions, shares, items, audit, clock, live } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    const share = await shares.get(session.id, input.shareId);
    if (share === undefined || share.revokedAt !== undefined) {
      throw new ShareNotFound(input.shareId);
    }
    if (input.hours !== undefined) {
      if (shareModeOf(share) === 'snapshot') {
        throw new InvalidShare('hours is only for a share that keeps updating');
      }
      if (!live.enabled) throw new LiveSharingDisabled();
    }
    const scope = updatedShareScope(
      share,
      {
        ...(input.refresh !== undefined && { refresh: input.refresh }),
        ...(input.includeToolOutputs !== undefined && {
          includeToolOutputs: input.includeToolOutputs,
        }),
        ...(input.includeLaterToolOutputs !== undefined && {
          includeLaterToolOutputs: input.includeLaterToolOutputs,
        }),
      },
      await latestSeq(items, session.id),
    );
    const expiresAt =
      input.hours !== undefined
        ? liveShareExpiry(clock.now(), input.hours, live)
        : share.expiresAt;
    const updated = await auditedShareWrite(
      audit,
      shareAuditEvent('session-share-update', input.principal.userRef, {
        id: share.id,
        sessionId: share.sessionId,
        audience: share.audience,
        subjectRef: share.subjectRef,
        ...scope,
        ...(expiresAt !== undefined && { expiresAt }),
      }),
      () =>
        shares.update(session.id, share.id, {
          ...scope,
          ...(input.hours !== undefined && { expiresAt }),
        }),
      () => new ShareNotFound(share.id),
    );
    return shareViewOf(updated, clock);
  }

  /**
   * The owner cancels a share. The sharee cannot read from the next request
   * on, on every backend: nothing about a share is cached.
   * Throws `NotSessionOwner`, or `ShareNotFound` also for a cancelled share.
   */
  async revoke(input: {
    principal: Principal;
    sessionId: string;
    shareId: string;
  }): Promise<void> {
    const { sessions, shares, audit } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    const share = await shares.get(session.id, input.shareId);
    if (share === undefined || share.revokedAt !== undefined) {
      throw new ShareNotFound(input.shareId);
    }
    await auditedShareWrite(
      audit,
      shareAuditEvent('session-share-revoke', input.principal.userRef, share),
      () => shares.revoke(session.id, share.id),
      () => new ShareNotFound(share.id),
    );
  }
}

function subjectRefForShare(
  audience: ShareAudience,
  raw: string | undefined,
  session: { ownerRef: string },
): string | undefined {
  if (audience === 'signed-in') {
    if (raw !== undefined) {
      throw new InvalidShare(
        'subjectRef is not allowed when audience is signed-in',
      );
    }
    return undefined;
  }
  if (raw === undefined) {
    throw new InvalidShare(
      'subjectRef must be a user or a group, like user:default/name',
    );
  }
  const subjectRef = normalizeSubjectRef(raw);
  if (subjectRef === undefined) {
    throw new InvalidShare(
      'subjectRef must be a user or a group, like user:default/name',
    );
  }
  if (subjectRef.length > MAX_SUBJECT_REF_LENGTH) {
    throw new InvalidShare(
      `subjectRef must be at most ${MAX_SUBJECT_REF_LENGTH} characters`,
    );
  }
  if (subjectRef === session.ownerRef) {
    throw new InvalidShare('A session is not shared with its owner');
  }
  return subjectRef;
}

/** Compatibility adapter for callers constructing `RevokeShare` with minimal deps. */
export class RevokeShare {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      access: Pick<AccessControl, 'canReadSession'>;
      shares: ShareRepository;
      audit: AuditLog;
    },
  ) {}

  execute(input: {
    principal: Principal;
    sessionId: string;
    shareId: string;
  }): Promise<void> {
    return new ShareService(this.deps as unknown as ShareServiceDeps).revoke(
      input,
    );
  }
}
