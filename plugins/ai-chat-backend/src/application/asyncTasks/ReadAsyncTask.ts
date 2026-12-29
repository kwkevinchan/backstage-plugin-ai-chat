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
  publicAsyncTask,
  isAsyncTaskSnapshot,
  isTerminalAsyncTaskStatus,
  type AsyncTaskSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Clock, Item, ItemLog } from '@kwkevinchan/ai-chat-harness';
import {
  AsyncTaskNotFound,
  AsyncTaskPollLimited,
  type Principal,
} from '../../domain';
import { latestAsyncTask } from './asyncTaskNotes';
import type { TaskDispatchCheck } from './taskDispatch';
import type {
  AccessControl,
  AsyncTaskIndex,
  AsyncTaskPollLimiter,
  AsyncTaskRefresher,
  SessionRepository,
  ShareRepository,
} from '../ports';
import { authorizeRead, shareeView } from '../session/sessionRead';

const DEFAULT_REFRESH_TIMEOUT_MS = 1500;

/**
 * The status of one task this session dispatched. The caller must be allowed
 * to read the session. A task that is not visible to the caller in the
 * session's tool results is not found. A bounded or frozen share returns the
 * stored snapshot without refreshing live status. A failing status source
 * returns the stored snapshot.
 */
export class ReadAsyncTask {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      shares: ShareRepository;
      access: AccessControl;
      items: ItemLog;
      clock: Clock;
      refresher?: AsyncTaskRefresher;
      limiter?: AsyncTaskPollLimiter;
      refreshTimeoutMs?: (sourceId: string) => number | undefined;
      /** Gets what the owner read, for the list across sessions. */
      index?: Pick<AsyncTaskIndex, 'record'>;
      /** Which tool calls dispatch a task; only those tasks are indexed. */
      isTaskDispatch?: TaskDispatchCheck;
    },
  ) {}

  async execute(input: {
    principal: Principal;
    sessionId: string;
    taskId: string;
  }): Promise<AsyncTaskSnapshot> {
    const reader = await authorizeRead(
      this.deps,
      input.sessionId,
      input.principal,
    );
    let visible: Item[];
    let allowLiveRefresh = true;
    if (reader.isOwner) {
      visible = await this.deps.items.read(input.sessionId);
    } else {
      const view = await shareeView(
        this.deps,
        reader.session,
        input.principal,
        reader.shares,
      );
      // `visibleItems` leaves a note past the output bound out already.
      visible = view.visible;
      allowLiveRefresh =
        view.share.upToSeq === undefined &&
        view.share.outputsUpToSeq === undefined;
    }
    const stored = latestAsyncTask(visible, input.taskId);
    if (!stored) throw new AsyncTaskNotFound(input.taskId);
    if (
      this.deps.limiter &&
      !this.deps.limiter.take(input.principal.userRef, stored.sourceId)
    ) {
      throw new AsyncTaskPollLimited();
    }
    const dispatched = reader.isOwner
      ? this.dispatched(visible, stored)
      : undefined;
    if (
      !allowLiveRefresh ||
      !this.deps.refresher ||
      isTerminalAsyncTaskStatus(stored.status)
    ) {
      if (dispatched) await this.index(reader.session, dispatched);
      return publicAsyncTask(stored);
    }
    try {
      const timeoutMs =
        this.deps.refreshTimeoutMs?.(stored.sourceId) ??
        DEFAULT_REFRESH_TIMEOUT_MS;
      const signal = AbortSignal.timeout(timeoutMs);
      const next = await this.deps.refresher.refresh({
        snapshot: stored,
        principal: input.principal,
        sessionId: input.sessionId,
        signal,
      });
      if (dispatched) await this.index(reader.session, next ?? dispatched);
      return publicAsyncTask(next ?? stored);
    } catch {
      if (dispatched) await this.index(reader.session, dispatched);
      return publicAsyncTask(stored);
    }
  }

  /**
   * The task as the results of dispatch calls and the notes say, or nothing
   * when no dispatch call started it. It keeps the time of its result when it
   * has none, so that indexing it does not replace a later status.
   */
  private dispatched(
    items: readonly Item[],
    task: AsyncTaskSnapshot,
  ): AsyncTaskSnapshot | undefined {
    const { isTaskDispatch } = this.deps;
    if (!isTaskDispatch) return undefined;
    const calls = new Map<string, string>();
    for (const item of items) {
      if (item.kind === 'tool_call') calls.set(item.callId, item.toolId);
    }
    let at: string | undefined;
    const trusted = items.filter(item => {
      if (item.kind !== 'tool_result') return true;
      const toolId = calls.get(item.callId);
      if (
        !toolId ||
        !isAsyncTaskSnapshot(item.output) ||
        !isTaskDispatch(toolId, item.output.sourceId)
      ) {
        return false;
      }
      if (
        item.output.sourceId === task.sourceId &&
        item.output.taskId === task.taskId
      ) {
        at = item.createdAt;
      }
      return true;
    });
    const snapshot = latestAsyncTask(trusted, task.taskId, {
      sourceId: task.sourceId,
    });
    if (!snapshot || !at) return undefined;
    return {
      ...snapshot,
      createdAt: snapshot.createdAt ?? at,
      updatedAt: snapshot.updatedAt ?? at,
    };
  }

  /** A failure to index never fails the read. */
  private async index(
    session: { id: string; ownerRef: string },
    snapshot: AsyncTaskSnapshot,
  ): Promise<void> {
    try {
      await this.deps.index?.record({
        sessionId: session.id,
        ownerRef: session.ownerRef,
        snapshot,
      });
    } catch {
      // The index catches up with the next read or note of the task.
    }
  }
}
