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

import type { Clock, Item, ItemLog } from '@kwkevinchan/ai-chat-harness';
import {
  ChildSessionReadOnly,
  NotSessionOwner,
  assertOwner,
  effectiveShare,
  isSessionOwner,
  isShareExpired,
  shareGrantsRead,
  visibleItems,
  type Principal,
  type Session,
  type Share,
  type VisibleItem,
} from '../domain';
import type {
  AccessControl,
  SessionRepository,
  ShareRepository,
} from './ports';

/** Who reads a session: its owner, or someone a share names. */
export type SessionReader = {
  session: Session;
  isOwner: boolean;
  /** The shares of the session, cancelled ones too. */
  shares: Share[];
};

/** Throws `ChildSessionReadOnly` when `session` is a delegated sub-session. */
export function assertNotChildSession(
  session: Pick<Session, 'id' | 'parentSessionId'>,
): void {
  if (session.parentSessionId !== undefined) {
    throw new ChildSessionReadOnly(session.id);
  }
}

/**
 * The one check of every read of a session (SH-05): the permission
 * `ai-chat.session.read`, through `AccessControl`, with the shares of the
 * session. Child sub-sessions never inherit or honor shares: only the owner
 * or an admin granted `ai-chat.session.read` may read them. Throws
 * `NotSessionOwner` when the principal may not read, the same as for a
 * session that does not exist.
 */
export async function authorizeRead(
  deps: {
    sessions: SessionRepository;
    shares: ShareRepository;
    access: AccessControl;
  },
  sessionId: string,
  principal: Principal,
): Promise<SessionReader> {
  const session = await deps.sessions.get(sessionId);
  const shares =
    session.parentSessionId !== undefined
      ? []
      : await deps.shares.listBySession(session.id);
  const allowed = await deps.access.canReadSession({
    session,
    principal,
    shares,
  });
  if (!allowed) throw new NotSessionOwner(session.id);
  return {
    session,
    isOwner: isSessionOwner(session, principal.userRef),
    shares,
  };
}

/**
 * The read check for what only the owner reads (queue, model inputs): the
 * same `ai-chat.session.read` check as `authorizeRead`, then the owner. A
 * policy that denies the read refuses the owner too, as for `GET
 * /sessions/:id`. Throws `NotSessionOwner` for a denied read and for a sharee.
 */
export async function authorizeOwnerRead(
  deps: {
    sessions: SessionRepository;
    shares: ShareRepository;
    access: AccessControl;
  },
  sessionId: string,
  principal: Principal,
): Promise<Session> {
  const reader = await authorizeRead(deps, sessionId, principal);
  if (!reader.isOwner) throw new NotSessionOwner(reader.session.id);
  return reader.session;
}

/**
 * Checks ownership and `ai-chat.session.read` for owner-only routes: verifies
 * the caller owns the session (`assertOwner`), then asks
 * `access.canReadSession`. A policy that denies read (or fails a conditional
 * rule) refuses the owner too, throwing `NotSessionOwner` (mapped to 404), the
 * same as for `GET /sessions/:id`.
 */
export async function assertOwnerCanRead(
  deps: { access: Pick<AccessControl, 'canReadSession'> },
  session: Pick<Session, 'id' | 'ownerRef'>,
  principal: Principal,
): Promise<void> {
  assertOwner(session, principal);
  const allowed = await deps.access.canReadSession({
    session,
    principal,
    shares: [],
  });
  if (!allowed) throw new NotSessionOwner(session.id);
}

const READ_CHECKS_AT_ONCE = 10;

/**
 * The rows of a list of the caller's own sessions that the policy lets them
 * read (SH-05): the same `ai-chat.session.read` check as `authorizeRead`,
 * for a session that the caller owns. A denied row is left out, as if it did
 * not exist, so a list does not give a title or a preview that `GET
 * /sessions/:id` refuses. At most {@link READ_CHECKS_AT_ONCE} checks run at once.
 */
export async function readableOwnRows<T>(
  access: AccessControl,
  principal: Principal,
  rows: readonly T[],
  sessionOf: (row: T) => Pick<Session, 'id' | 'ownerRef'>,
): Promise<T[]> {
  const kept: T[] = [];
  for (let i = 0; i < rows.length; i += READ_CHECKS_AT_ONCE) {
    const chunk = rows.slice(i, i + READ_CHECKS_AT_ONCE);
    const allowed = await Promise.all(
      chunk.map(row =>
        access.canReadSession({
          session: sessionOf(row),
          principal,
          shares: [],
        }),
      ),
    );
    chunk.forEach((row, index) => {
      if (allowed[index]) kept.push(row);
    });
  }
  return kept;
}

/** What a sharee sees of the log at one moment. */
export type ShareeView = {
  /** The union of the shares that name the principal and are not cancelled. */
  share: Share;
  /** The log that was read, for rules that need what is hidden (never sent out). */
  all: Item[];
  /** The items the share shows, tool output past its bound reduced to a status. */
  visible: VisibleItem[];
};

/**
 * The items a sharee may see now: the shares that name the principal and
 * are not cancelled, joined into one, applied to the log. Throws
 * `NotSessionOwner` when none is left (a policy that allows without a share).
 *
 * With `afterSeq`, only the items after it are read and returned, unless one
 * of those shares is past its expiry: where a frozen share stops depends on
 * the `createdAt` of the items before it, so then the whole log is read. The
 * other rules look at one item at a time.
 */
export async function shareeView(
  deps: { items: ItemLog; clock: Clock },
  session: Pick<Session, 'id'>,
  principal: Principal,
  shares: readonly Share[],
  opts: { afterSeq?: number } = {},
): Promise<ShareeView> {
  const now = deps.clock.now().toISOString();
  const granted = shares.filter(one => shareGrantsRead(one, principal));
  const partial =
    opts.afterSeq !== undefined &&
    !granted.some(one => isShareExpired(one, now));
  const all = partial
    ? await deps.items.read(session.id, { afterSeq: opts.afterSeq })
    : await deps.items.read(session.id);
  const share = effectiveShare(granted, all, now);
  if (share === undefined) throw new NotSessionOwner(session.id);
  const visible = visibleItems(all, { isOwner: false, share }, now);
  return {
    share,
    all,
    visible:
      opts.afterSeq === undefined
        ? visible
        : visible.filter(item => item.seq > opts.afterSeq!),
  };
}
