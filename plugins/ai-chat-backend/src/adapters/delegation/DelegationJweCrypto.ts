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
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import type {
  DelegationCipherHeader,
  DelegationCrypto,
} from '../../application/ports';

type ProtectedHeader = DelegationCipherHeader & {
  alg: 'dir';
  enc: 'A256GCM';
};

/**
 * Direct JWE (`alg: dir`, `enc: A256GCM`) encryptor for stored delegation
 * refresh tokens. Binds the delegation metadata into the protected header
 * (AAD) so ciphertexts cannot be tampered with or swapped across delegations.
 */
export class DelegationJweCrypto implements DelegationCrypto {
  private readonly key: Buffer;

  constructor(key: Buffer) {
    if (key.length !== 32) {
      throw new Error('The delegation encryption key must be 32 bytes');
    }
    this.key = Buffer.from(key);
  }

  encryptRefreshToken(
    refreshToken: string,
    header: DelegationCipherHeader,
  ): string {
    if (!refreshToken) {
      throw new Error('Cannot encrypt an empty delegation refresh token');
    }
    const protectedObj: ProtectedHeader = {
      alg: 'dir',
      enc: 'A256GCM',
      delegationId: header.delegationId,
      chainId: header.chainId,
      ownerRef: header.ownerRef,
      exchangeClientId: header.exchangeClientId,
    };
    const protectedHeader = Buffer.from(
      JSON.stringify(protectedObj),
      'utf8',
    ).toString('base64url');
    const iv = randomBytes(12);
    const payload = JSON.stringify({ refreshToken });
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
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

  decryptRefreshToken(
    compactJwe: string,
    expected?: Partial<DelegationCipherHeader>,
  ): string {
    const parts = compactJwe.split('.');
    if (parts.length !== 5 || parts[1] !== '') {
      throw new Error('The delegation credential is not a direct JWE');
    }
    const [protectedHeader, , ivPart, ciphertextPart, tagPart] = parts;
    const iv = Buffer.from(ivPart, 'base64url');
    if (iv.length !== 12) {
      throw new Error('The delegation credential IV must be 12 bytes');
    }
    const ciphertext = Buffer.from(ciphertextPart, 'base64url');
    const tag = Buffer.from(tagPart, 'base64url');
    if (tag.length !== 16) {
      throw new Error('The delegation credential auth tag must be 16 bytes');
    }
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv, {
      authTagLength: 16,
    });
    decipher.setAAD(Buffer.from(protectedHeader, 'ascii'));
    decipher.setAuthTag(tag);
    const json = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');
    const header = JSON.parse(
      Buffer.from(protectedHeader, 'base64url').toString('utf8'),
    ) as Partial<ProtectedHeader>;
    if (header.alg !== 'dir' || header.enc !== 'A256GCM') {
      throw new Error('Unexpected delegation JWE header');
    }
    if (expected) {
      for (const field of [
        'delegationId',
        'chainId',
        'ownerRef',
        'exchangeClientId',
      ] as const) {
        if (
          expected[field] !== undefined &&
          header[field] !== expected[field]
        ) {
          throw new Error(`Delegation JWE header mismatch on ${field}`);
        }
      }
    }
    const payload = JSON.parse(json) as { refreshToken?: unknown };
    if (typeof payload.refreshToken !== 'string' || !payload.refreshToken) {
      throw new Error('The delegation credential has no refresh token');
    }
    return payload.refreshToken;
  }

  hashPlan(planJson: string): string {
    return createHash('sha256').update(planJson, 'utf8').digest('hex');
  }
}
