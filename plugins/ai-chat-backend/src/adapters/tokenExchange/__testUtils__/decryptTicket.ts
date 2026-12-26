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

import { createDecipheriv } from 'node:crypto';
import type { TicketHeader } from '../jwe';

type DecryptedTicket = {
  header: TicketHeader;
  accessToken: string;
  refreshToken?: string;
};

/** Decrypts a ticket. A wrong key or a changed header fails the auth tag. */
export function decryptTicket(compact: string, key: Buffer): DecryptedTicket {
  const parts = compact.split('.');
  if (parts.length !== 5 || parts[1] !== '') {
    throw new Error('The ticket is not a direct JWE');
  }
  const [protectedHeader, , ivPart, ciphertextPart, tagPart] = parts;
  const iv = Buffer.from(ivPart, 'base64url');
  const ciphertext = Buffer.from(ciphertextPart, 'base64url');
  const tag = Buffer.from(tagPart, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(protectedHeader, 'ascii'));
  decipher.setAuthTag(tag);
  const json = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString('utf8');
  const header = JSON.parse(
    Buffer.from(protectedHeader, 'base64url').toString('utf8'),
  ) as TicketHeader;
  const payload = JSON.parse(json) as {
    accessToken?: unknown;
    refreshToken?: unknown;
  };
  if (typeof payload.accessToken !== 'string') {
    throw new Error('The ticket has no access token');
  }
  return {
    header,
    accessToken: payload.accessToken,
    ...(typeof payload.refreshToken === 'string'
      ? { refreshToken: payload.refreshToken }
      : {}),
  };
}
