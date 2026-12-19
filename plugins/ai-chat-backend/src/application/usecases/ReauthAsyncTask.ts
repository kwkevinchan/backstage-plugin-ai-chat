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

import type { Clock, ItemLog } from '@kwkevinchan/ai-chat-harness';
import {
  AsyncTaskNotFound,
  AsyncTaskReauthFailed,
  NotTaskRequester,
  type Principal,
} from '../../domain';
import { latestAsyncTask } from '../asyncTaskNotes';
import { assertNotChildSession, assertOwnerCanRead } from '../sessionRead';
import type { AccessControl, Logger, SessionRepository } from '../ports';
import type {
  DispatchAuthStore,
  TicketEncryptor,
  TicketExchangeSettings,
  TokenExchanger,
  WorkflowSignaler,
} from '../dispatchContext';

/**
 * Exchanges a fresh identity-provider token for the user who started a task
 * and signals that workflow with the encrypted ticket. The ticket is not
 * stored. A failed exchange sends nothing.
 */
export class ReauthAsyncTask {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      access: Pick<AccessControl, 'canReadSession'>;
      items: ItemLog;
      dispatchAuth: DispatchAuthStore;
      tokenExchange?: TicketExchangeSettings;
      exchange?: TokenExchanger;
      signaler?: WorkflowSignaler;
      encrypt: TicketEncryptor;
      clock: Clock;
      logger: Logger;
    },
  ) {}

  async execute(input: {
    principal: Principal;
    sessionId: string;
    taskId: string;
  }): Promise<void> {
    const session = await this.deps.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    assertNotChildSession(session);
    const snapshot = latestAsyncTask(
      await this.deps.items.read(input.sessionId),
      input.taskId,
    );
    if (!snapshot) {
      throw new AsyncTaskNotFound(input.taskId);
    }
    if (
      !snapshot.requestedBy ||
      snapshot.requestedBy !== input.principal.userRef
    ) {
      throw new NotTaskRequester();
    }
    const settings = this.deps.tokenExchange;
    if (!settings?.enabled || !settings.encryptionKey || !this.deps.exchange) {
      throw new AsyncTaskReauthFailed('Token exchange is not enabled');
    }
    const token = this.deps.dispatchAuth.current()?.idpToken;
    if (!token) {
      throw new AsyncTaskReauthFailed(
        'Sign in again and retry. No identity token was sent.',
      );
    }
    const workflowId =
      snapshot.workflowId ?? snapshot.ids?.workflowId ?? snapshot.taskId;
    const runId = snapshot.runId ?? snapshot.ids?.runId;
    const namespace = snapshot.namespace ?? snapshot.ids?.namespace;
    if (!runId) {
      throw new AsyncTaskReauthFailed(
        'The task has no run id, so it cannot be signaled',
      );
    }
    if (!namespace) {
      throw new AsyncTaskReauthFailed(
        'The task has no namespace, so it cannot be signaled',
      );
    }
    if (!this.deps.signaler) {
      throw new AsyncTaskReauthFailed(
        'The task cannot be signaled from this backend',
      );
    }
    let ticket: string;
    try {
      const exchanged = await this.deps.exchange.exchange(token);
      const exp =
        Math.floor(this.deps.clock.now().getTime() / 1000) +
        settings.ticketTtlSeconds;
      ticket = this.deps.encrypt(
        {
          workflowId,
          requestedBy: snapshot.requestedBy,
          exp,
          trigger: snapshot.dispatchTrigger ?? 'model',
          accessToken: exchanged.accessToken,
          ...(exchanged.refreshToken
            ? { refreshToken: exchanged.refreshToken }
            : {}),
        },
        settings.encryptionKey,
      );
    } catch (error) {
      this.deps.logger.warn('task reauth exchange failed', {
        reason: error instanceof Error ? error.name : 'failed',
      });
      throw new AsyncTaskReauthFailed(
        'Could not refresh authorization for the task',
      );
    }
    try {
      await this.deps.signaler.signal({
        namespace,
        workflowId,
        runId,
        ticket,
        credentials: input.principal.credentials,
      });
    } catch (error) {
      this.deps.logger.warn('task reauth signal failed', {
        reason: error instanceof Error ? error.name : 'failed',
      });
      throw new AsyncTaskReauthFailed(
        'Could not send the sign-in signal to the task',
        502,
      );
    }
  }
}
