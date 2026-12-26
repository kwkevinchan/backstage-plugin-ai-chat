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
  asyncTaskGrantFingerprint,
  mintAsyncTaskGrant,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  Clock,
  JsonObject,
  ToolCallItem,
} from '@kwkevinchan/ai-chat-harness';
import type { AsyncTaskSourceConfig } from '../../config/asyncTaskSource';
import { taskIdOf } from './dispatchInput';
import type { TaskEnvelope } from './envelope';

/**
 * Signs the short-lived grant that binds the approval to one task. A source
 * without a human identity gets none.
 */
export async function mintGrant(
  clock: Clock,
  source: AsyncTaskSourceConfig,
  call: ToolCallItem,
  input: JsonObject,
  envelope: TaskEnvelope,
): Promise<
  | {
      ok: true;
      token?: string;
      meta?: { jti: string; expiresAt: string; fingerprint: string };
    }
  | { ok: false; message: string }
> {
  if (!source.humanIdentity.enabled) return { ok: true };
  const taskId = taskIdOf(input, source);
  if (taskId === undefined) {
    return {
      ok: false,
      message:
        'The start input has no task id at the configured path, so no grant was issued.',
    };
  }
  const issued = clock.now();
  const expires = new Date(
    issued.getTime() + source.humanIdentity.ttlSeconds * 1000,
  );
  const jti = crypto.randomUUID();
  const token = await mintAsyncTaskGrant({
    secret: source.humanIdentity.secret ?? '',
    claims: {
      jti,
      taskId,
      requestedBy: envelope.requestedBy,
      approvedBy: envelope.approvedBy,
      action: call.toolId,
      audience: source.humanIdentity.audience ?? '',
      issuedAt: issued.toISOString(),
      expiresAt: expires.toISOString(),
      correlationId: call.callId,
    },
  });
  return {
    ok: true,
    token,
    meta: {
      jti,
      expiresAt: expires.toISOString(),
      fingerprint: await asyncTaskGrantFingerprint(token),
    },
  };
}
