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

import { createCipheriv, randomBytes } from 'node:crypto';
import type {
  DispatchTrigger,
  TicketClaims,
} from '../../application/dispatchContext';

export type { TicketClaims };

export type TicketHeader = {
  alg: 'dir';
  enc: 'A256GCM';
  workflowId: string;
  requestedBy: string;
  exp: number;
  trigger: DispatchTrigger;
};

/**
 * JWE compact serialization with `alg: dir` and `enc: A256GCM`. The protected
 * header carries the workflow binding. The payload is the exchanged tokens.
 * The encrypted key is empty because the 32-byte key is the content key.
 */
export function encryptTicket(claims: TicketClaims, key: Buffer): string {
  return seal(
    claims,
    claims.refreshToken
      ? { accessToken: claims.accessToken, refreshToken: claims.refreshToken }
      : { accessToken: claims.accessToken },
    key,
  );
}

/**
 * Seals an offline refresh token into a compact JWE (`alg: dir`, `enc: A256GCM`)
 * bound to `(workflowId, requestedBy, exp, trigger)` in the authenticated
 * protected header. Plaintext token material never leaves this file.
 */
export function sealOfflineRefreshTicket(
  claims: {
    workflowId: string;
    requestedBy: string;
    exp: number;
    trigger: DispatchTrigger;
    refreshToken: string;
  },
  key: Buffer,
): string {
  return seal(claims, { refreshToken: claims.refreshToken }, key);
}

/** `tokens` encrypted under a protected header with the binding of `claims`. */
function seal(
  claims: Pick<TicketClaims, 'workflowId' | 'requestedBy' | 'exp' | 'trigger'>,
  tokens: { accessToken?: string; refreshToken?: string },
  key: Buffer,
): string {
  assertKey(key);
  const header: TicketHeader = {
    alg: 'dir',
    enc: 'A256GCM',
    workflowId: claims.workflowId,
    requestedBy: claims.requestedBy,
    exp: claims.exp,
    trigger: claims.trigger,
  };
  const protectedHeader = Buffer.from(JSON.stringify(header), 'utf8').toString(
    'base64url',
  );
  const iv = randomBytes(12);
  const payload = JSON.stringify(tokens);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(protectedHeader, 'ascii'));
  const ciphertext = Buffer.concat([
    cipher.update(payload, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    protectedHeader,
    '',
    iv.toString('base64url'),
    ciphertext.toString('base64url'),
    tag.toString('base64url'),
  ].join('.');
}

function assertKey(key: Buffer): void {
  if (key.length !== 32) {
    throw new Error('The ticket key must be 32 bytes');
  }
}
