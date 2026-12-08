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

/**
 * Finds credential-shaped strings in a tool argument. The user's bearer token,
 * any `Bearer ...` string and any JWT-shaped string (three base64url parts
 * whose header starts with `eyJ`) are refused. The stored copy replaces each
 * such string with `[redacted]`.
 */

const SECRET_KEYS = new Set([
  'token',
  'accesstoken',
  'idtoken',
  'authorization',
  'bearer',
  'secret',
  'password',
  'apikey',
  'api_key',
]);

const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;
// A `Bearer` word followed by a token-sized value. Plain prose such as
// "check the bearer auth flow" is not a credential.
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/i;
const JWT_ALL = new RegExp(JWT.source, 'g');
const BEARER_ALL = new RegExp(BEARER.source, 'gi');

/**
 * How deep a value is searched. A value nested deeper is treated as a
 * credential: a scan that stops looking would let a token hide under 13
 * levels of objects.
 */
const MAX_DEPTH = 12;

export const REDACTED = '[redacted]';

/** Strings from the principal that must not be copied into a dispatch. */
export function collectSecrets(principal: unknown): string[] {
  const found = new Set<string>();
  walkSecrets(principal, found, 0);
  return [...found];
}

export function containsCredential(
  value: unknown,
  secrets: readonly string[],
): boolean {
  return scan(value, secrets, 0);
}

/** A deep copy with every credential-shaped string replaced. */
export function redactCredentials<T>(value: T, secrets: readonly string[]): T {
  return redact(value, secrets, 0) as T;
}

/**
 * `text` with each known secret, each JWT-shaped string and each
 * `Bearer <token>` replaced by `[redacted]`. For an error message, where the
 * rest of the text is worth keeping.
 */
export function scrubCredentialText(
  text: string,
  secrets: readonly string[],
): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= 8) out = out.split(secret).join(REDACTED);
  }
  return out.replace(JWT_ALL, REDACTED).replace(BEARER_ALL, REDACTED);
}

function walkSecrets(value: unknown, found: Set<string>, depth: number): void {
  if (depth > 6 || found.size > 32) return;
  if (typeof value !== 'object' || value === null) return;
  // `getOwnPropertyNames` also returns non-enumerable properties. The token of
  // a Backstage credentials object is one, so `Object.entries` never saw it.
  for (const key of Object.getOwnPropertyNames(value)) {
    const child = (value as Record<string, unknown>)[key];
    if (typeof child === 'string' && SECRET_KEYS.has(key.toLowerCase())) {
      addSecret(found, child);
    }
    walkSecrets(child, found, depth + 1);
  }
}

function addSecret(found: Set<string>, value: string): void {
  const bearer = /^Bearer\s+(\S+)/i.exec(value);
  const token = bearer?.[1] ?? value;
  if (token.length >= 8) found.add(token);
  if (value.length >= 8 && value !== token) found.add(value);
}

function scan(
  value: unknown,
  secrets: readonly string[],
  depth: number,
): boolean {
  if (depth > MAX_DEPTH) return true;
  if (typeof value === 'string') return credentialString(value, secrets);
  if (Array.isArray(value)) {
    return value.some(item => scan(item, secrets, depth + 1));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value as Record<string, unknown>).some(item =>
      scan(item, secrets, depth + 1),
    );
  }
  return false;
}

function redact(
  value: unknown,
  secrets: readonly string[],
  depth: number,
): unknown {
  if (depth > MAX_DEPTH) return REDACTED;
  if (typeof value === 'string') {
    return credentialString(value, secrets) ? REDACTED : value;
  }
  if (Array.isArray(value)) {
    return value.map(item => redact(item, secrets, depth + 1));
  }
  if (typeof value === 'object' && value !== null) {
    const copy: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(
      value as Record<string, unknown>,
    )) {
      copy[key] = redact(child, secrets, depth + 1);
    }
    return copy;
  }
  return value;
}

function credentialString(value: string, secrets: readonly string[]): boolean {
  if (JWT.test(value) || BEARER.test(value)) return true;
  return secrets.some(secret => secret.length >= 8 && value.includes(secret));
}
