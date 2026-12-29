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

import { truncateText, type Principal, type Session } from '../../domain';
import type {
  AccessControl,
  RunRepository,
  SessionListCursor,
  SessionPreviewReader,
  SessionRepository,
} from '../ports';
import { collectPage, DEFAULT_LIST_LIMIT } from './collectPage';
import { readableOwnRows } from './sessionRead';

const MAX_PREVIEW_TITLE_CHARS = 60;

/**
 * A session in the list. `activity` is set when a run of it has not ended.
 * It comes from that run, not from a column of its own. `previewTitle` is
 * the truncated opening of the first user message while `title` is still unset.
 */
export type ListedSession = Session & {
  activity?: 'running' | 'waiting_approval';
  previewTitle?: string;
};

/** A page of the list, and the cursor of the next page when there is one. */
export type ListedSessionPage = {
  items: ListedSession[];
  next?: SessionListCursor;
};

/** The title of a session that has none: the start of its first message. */
export function previewOf(text: string): string | undefined {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (!collapsed) return undefined;
  return collapsed.length > MAX_PREVIEW_TITLE_CHARS
    ? `${truncateText(collapsed, MAX_PREVIEW_TITLE_CHARS).trimEnd()}…`
    : collapsed;
}

/**
 * One page of the sessions of the signed-in user (`DEFAULT_LIST_LIMIT` rows
 * unless `limit` says less; `after` is the cursor of the page before).
 * Pinned ones come first, then the most recently updated. `query` matches
 * the title (SE-03). `entityRef` keeps the sessions bound to that entity
 * (SE-06), a ref normalized by the caller. A session that the policy does not
 * let the caller read (`ai-chat.session.read`) is left out, with its title
 * and preview. The cursor is the key of the last row read, not of the last
 * one kept, so a left-out row is not read again: a page can hold fewer than
 * `limit` sessions, even none, and still have a `next`.
 */
export class ListSessions {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      access: AccessControl;
      runs: RunRepository;
      items: SessionPreviewReader;
    },
  ) {}

  async execute(input: {
    principal: Principal;
    includeArchived?: boolean;
    limit?: number;
    after?: SessionListCursor;
    query?: string;
    entityRef?: string;
  }): Promise<ListedSessionPage> {
    const page = await collectPage<Session, SessionListCursor>({
      limit: input.limit ?? DEFAULT_LIST_LIMIT,
      ...(input.after !== undefined && { after: input.after }),
      read: (after, count) =>
        this.deps.sessions.listByOwner(input.principal.userRef, {
          includeArchived: input.includeArchived,
          limit: count,
          ...(after !== undefined && { after }),
          query: input.query,
          ...(input.entityRef !== undefined && { entityRef: input.entityRef }),
        }),
      keep: rows =>
        readableOwnRows(
          this.deps.access,
          input.principal,
          rows,
          session => session,
        ),
      cursorOf: session => ({
        pinned: session.pinned,
        updatedAt: session.updatedAt,
        id: session.id,
      }),
    });
    const sessions = page.items;
    const active = await this.deps.runs.findActiveForSessions(
      sessions.map(session => session.id),
    );
    const bySession = new Map(active.map(run => [run.sessionId, run]));

    const previews = new Map<string, string>();
    const untitledIds = sessions.filter(s => !s.title?.trim()).map(s => s.id);
    if (untitledIds.length > 0) {
      const texts = await this.deps.items.firstUserMessageTexts(untitledIds);
      for (const [sessionId, text] of texts) {
        const preview = previewOf(text);
        if (preview) previews.set(sessionId, preview);
      }
    }

    const items = sessions.map(session => {
      const status = bySession.get(session.id)?.status;
      const previewTitle = previews.get(session.id);
      return {
        ...session,
        ...((status === 'running' || status === 'waiting_approval') && {
          activity: status,
        }),
        ...(previewTitle !== undefined && { previewTitle }),
      };
    });
    return { items, ...(page.next !== undefined && { next: page.next }) };
  }
}
