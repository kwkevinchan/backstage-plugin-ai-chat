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

import type { Principal, Session } from '../../domain';
import type {
  AccessControl,
  RunRepository,
  SessionPreviewReader,
  SessionRepository,
} from '../ports';
import { readableOwnRows } from '../sessionRead';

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

function previewOf(text: string): string | undefined {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (!collapsed) return undefined;
  return collapsed.length > MAX_PREVIEW_TITLE_CHARS
    ? `${collapsed.slice(0, MAX_PREVIEW_TITLE_CHARS).trimEnd()}…`
    : collapsed;
}

/**
 * The sessions of the signed-in user. Pinned ones come first, then the most
 * recently updated. `query` matches the title (SE-03). `entityRef` keeps the
 * sessions bound to that entity (SE-06), a ref normalized by the caller. A
 * session that the policy does not let the caller read
 * (`ai-chat.session.read`) is left out, with its title and preview.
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
    query?: string;
    entityRef?: string;
  }): Promise<ListedSession[]> {
    const owned = await this.deps.sessions.listByOwner(
      input.principal.userRef,
      {
        includeArchived: input.includeArchived,
        limit: input.limit,
        query: input.query,
        ...(input.entityRef !== undefined && { entityRef: input.entityRef }),
      },
    );
    const sessions = await readableOwnRows(
      this.deps.access,
      input.principal,
      owned,
      session => session,
    );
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

    return sessions.map(session => {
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
  }
}
