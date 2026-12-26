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

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

type ProtectedHeader = {
  alg: 'dir';
  enc: 'A256GCM';
} & Record<string, string>;

/**
 * Encrypts a JSON-serializable secret payload as a compact JWE (`alg: dir`,
 * `enc: A256GCM`) with `binding` authenticated in the protected header (AAD).
 */
export function sealMcpSecret<T>(
  payload: T,
  binding: Record<string, string>,
  key: Buffer,
): string {
  assertKey(key);
  const header: ProtectedHeader = {
    alg: 'dir',
    enc: 'A256GCM',
    ...binding,
  };
  const protectedHeader = Buffer.from(JSON.stringify(header), 'utf8').toString(
    'base64url',
  );
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(protectedHeader, 'ascii'));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final(),
  ]);
  return [
    protectedHeader,
    '',
    iv.toString('base64url'),
    ciphertext.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
  ].join('.');
}

/**
 * Decrypts and authenticates a compact JWE produced by {@link sealMcpSecret},
 * verifying that every key-value pair in `expectedBinding` matches the
 * authenticated protected header.
 */
export function openMcpSecret<T>(
  compactJwe: string,
  expectedBinding: Record<string, string>,
  key: Buffer,
): T {
  assertKey(key);
  const parts = compactJwe.split('.');
  if (parts.length !== 5 || parts[1] !== '') {
    throw new Error('Encrypted MCP OAuth secret is malformed');
  }
  const [protectedHeader, , ivB64, ciphertextB64, tagB64] = parts;
  let header: Record<string, unknown>;
  try {
    header = JSON.parse(
      Buffer.from(protectedHeader, 'base64url').toString('utf8'),
    );
  } catch {
    throw new Error('Encrypted MCP OAuth secret header is invalid');
  }
  if (header.alg !== 'dir' || header.enc !== 'A256GCM') {
    throw new Error('Encrypted MCP OAuth secret uses an unsupported algorithm');
  }
  for (const [field, expected] of Object.entries(expectedBinding)) {
    if (header[field] !== expected) {
      throw new Error('Encrypted MCP OAuth secret binding mismatch');
    }
  }
  const iv = Buffer.from(ivB64, 'base64url');
  const ciphertext = Buffer.from(ciphertextB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error('Encrypted MCP OAuth secret parameters are invalid');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(protectedHeader, 'ascii'));
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString('utf8');
  return JSON.parse(plaintext) as T;
}

function assertKey(key: Buffer): void {
  if (key.length !== 32) {
    throw new Error('MCP OAuth encryption key must be 32 bytes');
  }
}
