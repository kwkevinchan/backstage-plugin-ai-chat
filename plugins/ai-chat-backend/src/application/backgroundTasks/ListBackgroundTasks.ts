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

import {
  ASYNC_TASK_STATUSES,
  publicAsyncTask,
  type AsyncTaskStatus,
  type BackgroundTaskCounts,
  type BackgroundTaskItem,
  type BackgroundTaskList,
  type BackgroundTaskStatus,
  type ChatDelegationStatus,
  type ChatDelegationSummary,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Clock } from '@kwkevinchan/ai-chat-harness';
import { ACTIVE_DELEGATION_STATUSES, type Principal } from '../../domain';
import type { DelegationService } from '../delegation/DelegationService';
import {
  safeParseStoredPlan,
  toPublicDraft,
} from '../delegation/delegationViews';
import type {
  AccessControl,
  AsyncTaskIndex,
  SessionPreviewReader,
  SessionRepository,
} from '../ports';
import { previewOf } from '../session/ListSessions';
import { readableOwnRows } from '../session/sessionRead';

export const DEFAULT_BACKGROUND_TASK_LIMIT = 50;

/** The most rows of one kind that wait or run that the counts look at. */
const OPEN_ROWS_LIMIT = 200;

const DELEGATION_STATUS: Record<ChatDelegationStatus, BackgroundTaskStatus> = {
  queued: 'running',
  running: 'running',
  waiting_approval: 'waiting_approval',
  completed: 'completed',
  failed: 'failed',
  timed_out: 'failed',
  expired: 'failed',
  stopped: 'stopped',
  cancelled: 'stopped',
};

const ASYNC_STATUS: Record<AsyncTaskStatus, BackgroundTaskStatus> = {
  submitted: 'running',
  working: 'running',
  unknown: 'running',
  'input-required': 'waiting_approval',
  completed: 'completed',
  failed: 'failed',
  canceled: 'stopped',
};

const OPEN: ReadonlySet<BackgroundTaskStatus> = new Set([
  'pending_confirm',
  'running',
  'waiting_approval',
]);

/** Where an item stands in the list: what waits for the user comes first. */
const RANK: Record<BackgroundTaskStatus, number> = {
  waiting_approval: 0,
  pending_confirm: 1,
  running: 2,
  completed: 3,
  failed: 3,
  stopped: 3,
};

type Unlisted = BackgroundTaskItem extends infer Item
  ? Item extends BackgroundTaskItem
    ? Omit<Item, 'sessionTitle' | 'elapsedMs'>
    : never
  : never;

/**
 * The background work of the signed-in user in all their sessions: plans that
 * wait for them, delegations and long tasks. Only rows that the user owns are
 * read, never those of a session that was shared with them, and a session that
 * the policy does not let them read is left out. The counts do not depend on
 * the status filter.
 */
export class ListBackgroundTasks {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      access: AccessControl;
      items: SessionPreviewReader;
      clock: Clock;
      tasks?: AsyncTaskIndex;
      delegations?: Pick<
        DelegationService,
        'listOwnerDrafts' | 'listOwnerRecords' | 'refreshOwnerRecords'
      >;
      /** The titles of the sources of long tasks, by source id. */
      sourceTitles?: ReadonlyMap<string, string>;
    },
  ) {}

  async execute(input: {
    principal: Principal;
    status?: BackgroundTaskStatus | 'all';
    limit?: number;
  }): Promise<BackgroundTaskList> {
    const { principal } = input;
    const filter = input.status ?? 'all';
    const limit = input.limit ?? DEFAULT_BACKGROUND_TASK_LIMIT;
    const wanted = (status: BackgroundTaskStatus) =>
      filter === 'all' || filter === status;

    const open = [
      ...(await this.drafts(principal)),
      ...(await this.openDelegations(principal)),
      ...(await this.tasks(
        principal,
        status => OPEN.has(status),
        OPEN_ROWS_LIMIT,
      )),
    ];
    // Read after the live state was stored, so a delegation that ended just
    // now is here; one that is in both lists keeps the live one.
    const ended = [
      ...(await this.endedDelegations(principal, wanted, limit)),
      ...(await this.tasks(
        principal,
        status => !OPEN.has(status) && wanted(status),
        limit,
      )),
    ];
    const seen = new Set(open.map(keyOf));
    const all = [...open, ...ended.filter(item => !seen.has(keyOf(item)))];

    const sessions = await this.readableSessions(principal, all);
    const readable = all.filter(item => sessions.has(item.sessionId));

    const items = readable
      .filter(item => wanted(item.status))
      .sort(
        (a, b) =>
          RANK[a.status] - RANK[b.status] ||
          b.updatedAt.localeCompare(a.updatedAt),
      )
      .slice(0, limit);

    const titles = await this.titlesOf(items, sessions);
    const now = this.deps.clock.now().getTime();
    return {
      counts: countsOf(readable),
      items: items.map(item => {
        const title = titles.get(item.sessionId);
        const end = OPEN.has(item.status) ? now : Date.parse(item.updatedAt);
        return {
          ...item,
          ...(title !== undefined && { sessionTitle: title }),
          elapsedMs: Math.max(0, end - Date.parse(item.createdAt)) || 0,
        } as BackgroundTaskItem;
      }),
    };
  }

  private async drafts(principal: Principal): Promise<Unlisted[]> {
    if (!this.deps.delegations) return [];
    const records = await this.deps.delegations.listOwnerDrafts({
      ownerRef: principal.userRef,
      limit: OPEN_ROWS_LIMIT,
    });
    return records.flatMap(record => {
      const plan = safeParseStoredPlan(record.planJson);
      if (!plan) return [];
      return [
        {
          kind: 'delegation_draft' as const,
          id: record.id,
          sessionId: record.rootSessionId,
          title: plan.goal,
          status: 'pending_confirm' as const,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
          draft: toPublicDraft(record, plan),
        },
      ];
    });
  }

  private async openDelegations(principal: Principal): Promise<Unlisted[]> {
    if (!this.deps.delegations) return [];
    const records = await this.deps.delegations.listOwnerRecords({
      ownerRef: principal.userRef,
      statuses: ACTIVE_DELEGATION_STATUSES,
      limit: OPEN_ROWS_LIMIT,
    });
    const summaries = await this.deps.delegations.refreshOwnerRecords(records);
    return summaries.map(delegationItem);
  }

  private async endedDelegations(
    principal: Principal,
    wanted: (status: BackgroundTaskStatus) => boolean,
    limit: number,
  ): Promise<Unlisted[]> {
    if (!this.deps.delegations) return [];
    const statuses = (
      Object.keys(DELEGATION_STATUS) as ChatDelegationStatus[]
    ).filter(status => {
      const mapped = DELEGATION_STATUS[status];
      return !OPEN.has(mapped) && wanted(mapped);
    });
    if (statuses.length === 0) return [];
    const records = await this.deps.delegations.listOwnerRecords({
      ownerRef: principal.userRef,
      statuses,
      limit,
    });
    // An ended delegation is not asked again.
    const summaries = await this.deps.delegations.refreshOwnerRecords(records);
    return summaries.map(delegationItem);
  }

  private async tasks(
    principal: Principal,
    wanted: (status: BackgroundTaskStatus) => boolean,
    limit: number,
  ): Promise<Unlisted[]> {
    if (!this.deps.tasks) return [];
    const rows = await this.deps.tasks.listByOwner({
      ownerRef: principal.userRef,
      statuses: ASYNC_TASK_STATUSES.filter(status =>
        wanted(ASYNC_STATUS[status]),
      ),
      limit,
    });
    return rows.map(row => ({
      kind: 'async_task' as const,
      id: row.snapshot.taskId,
      sessionId: row.sessionId,
      title:
        this.deps.sourceTitles?.get(row.snapshot.sourceId) ??
        row.snapshot.sourceId,
      status: ASYNC_STATUS[row.snapshot.status],
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      // The actions on the task are called with the session that holds it.
      asyncTask: publicAsyncTask({
        ...row.snapshot,
        sessionId: row.sessionId,
      }),
    }));
  }

  /** The sessions of the items that the user owns and may read. */
  private async readableSessions(
    principal: Principal,
    items: readonly Unlisted[],
  ) {
    const ids = [...new Set(items.map(item => item.sessionId))];
    const owned = await this.deps.sessions.listByIds(principal.userRef, ids);
    const readable = await readableOwnRows(
      this.deps.access,
      principal,
      owned,
      session => session,
    );
    return new Map(readable.map(session => [session.id, session]));
  }

  private async titlesOf(
    items: readonly Unlisted[],
    sessions: ReadonlyMap<string, { title?: string }>,
  ): Promise<Map<string, string>> {
    const titles = new Map<string, string>();
    const untitled: string[] = [];
    for (const id of new Set(items.map(item => item.sessionId))) {
      const title = sessions.get(id)?.title?.trim();
      if (title) titles.set(id, title);
      else untitled.push(id);
    }
    const texts = await this.deps.items.firstUserMessageTexts(untitled);
    for (const [id, text] of texts) {
      const preview = previewOf(text);
      if (preview) titles.set(id, preview);
    }
    return titles;
  }
}

function delegationItem(summary: ChatDelegationSummary): Unlisted {
  return {
    kind: 'delegation',
    id: summary.id,
    sessionId: summary.sessionId,
    title: summary.goal,
    status: DELEGATION_STATUS[summary.status],
    createdAt: summary.createdAt,
    updatedAt: summary.updatedAt,
    delegation: summary,
  };
}

function keyOf(item: Unlisted): string {
  return item.kind === 'async_task'
    ? `${item.kind}\0${item.sessionId}\0${item.asyncTask.sourceId}\0${item.id}`
    : `${item.kind}\0${item.id}`;
}

function countsOf(items: readonly Unlisted[]): BackgroundTaskCounts {
  const of = (status: BackgroundTaskStatus) =>
    items.filter(item => item.status === status).length;
  const pendingConfirm = of('pending_confirm');
  const running = of('running');
  const waitingApproval = of('waiting_approval');
  return {
    pendingConfirm,
    running,
    waitingApproval,
    totalAttention: pendingConfirm + running + waitingApproval,
  };
}
