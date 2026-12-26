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

import type { Clock, JsonObject } from '@kwkevinchan/ai-chat-harness';
import type { Logger } from '../../application/ports';
import type { AsyncTaskSourceConfig } from '../../config/asyncTaskSource';
import type { TokenExchangeConfig } from '../../config/tokenExchange';
import { dispatchAuth } from '../tokenExchange/context';
import type { TokenExchanger } from '../tokenExchange/exchange';
import { encryptTicket } from '../tokenExchange/jwe';
import { taskIdOf } from './dispatchInput';
import type { TaskEnvelope } from './envelope';

/** Shown when a dispatch that should carry a user ticket went out without one. */
export const DISPATCHED_WITHOUT_USER_AUTHORIZATION =
  'Dispatched without user authorization for upstream services.';

/**
 * Exchanges the request's identity-provider token and encrypts the result.
 * A missing token, a failed exchange, or a failed encryption dispatches
 * without a ticket. The raw token is never written here.
 */
export async function issueTicket(
  deps: {
    tokenExchange?: TokenExchangeConfig;
    exchange?: TokenExchanger;
    clock: Clock;
    logger: Logger;
  },
  source: AsyncTaskSourceConfig,
  input: JsonObject,
  envelope: TaskEnvelope,
  signal: AbortSignal,
): Promise<{ ticket?: string; note?: string; secrets: string[] }> {
  const exchange = deps.tokenExchange;
  if (!exchange?.enabled || !source.humanIdentity.enabled) {
    return { secrets: [] };
  }
  const taskId = taskIdOf(input, source);
  if (taskId === undefined) return { secrets: [] };
  const auth = dispatchAuth.current();
  const token = auth?.idpToken;
  if (!token || !deps.exchange) {
    deps.logger.warn('async task dispatched without a user ticket', {
      reason: 'no-token',
    });
    return { note: DISPATCHED_WITHOUT_USER_AUTHORIZATION, secrets: [] };
  }
  let exchanged: { accessToken: string; refreshToken?: string };
  try {
    exchanged = await deps.exchange.exchange(token, signal);
  } catch {
    deps.logger.warn('async task dispatched without a user ticket', {
      reason: 'exchange-failed',
    });
    return { note: DISPATCHED_WITHOUT_USER_AUTHORIZATION, secrets: [] };
  }
  const secrets = [
    exchanged.accessToken,
    ...(exchanged.refreshToken ? [exchanged.refreshToken] : []),
  ];
  try {
    const exp =
      Math.floor(deps.clock.now().getTime() / 1000) + exchange.ticketTtlSeconds;
    const ticket = encryptTicket(
      {
        workflowId: taskId,
        requestedBy: envelope.requestedBy,
        exp,
        trigger: auth?.trigger ?? 'model',
        accessToken: exchanged.accessToken,
        ...(exchanged.refreshToken
          ? { refreshToken: exchanged.refreshToken }
          : {}),
      },
      exchange.encryptionKey ?? Buffer.alloc(0),
    );
    return { ticket, secrets: [...secrets, ticket] };
  } catch {
    deps.logger.warn('async task dispatched without a user ticket', {
      reason: 'encrypt-failed',
    });
    return { note: DISPATCHED_WITHOUT_USER_AUTHORIZATION, secrets };
  }
}
