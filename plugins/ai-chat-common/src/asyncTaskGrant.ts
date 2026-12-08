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
 * A short-lived grant the chat can hand to the dispatch action when a later
 * step of the task must know who approved the call.
 *
 * This is not OAuth and not a token exchange. The chat signs the claims with
 * a secret that stays on the backend (aiChat.asyncTasks humanIdentity secret).
 * A worker that shares the secret checks the grant with {@link verifyAsyncTaskGrant}
 * and then does its own work as a service account. The browser never sees the
 * secret or the grant. The grant is not stored in the session, the audit log,
 * the model input or a log line; at most its id, its expiry and
 * {@link asyncTaskGrantFingerprint} are.
 *
 * The compact form is v1, then the base64url payload, then the base64url HMAC.
 * The signature covers the payload bytes. Verification checks the signature
 * before the expiry and the binding.
 *
 * What a worker must do besides {@link verifyAsyncTaskGrant}: the check is
 * stateless, so a grant that is still valid can be presented again. Keep the
 * `jti` of each grant you accepted until it expires and refuse a second use.
 */

/** The longest life of a grant, in seconds. Five minutes. @public */
export const ASYNC_TASK_GRANT_MAX_TTL_SECONDS = 300;

/** Claims bound into a grant. Every value is a string. @public */
export type AsyncTaskGrantClaims = {
  /** An id the minter chose. The audit log may store this. */
  jti: string;
  taskId: string;
  requestedBy: string;
  approvedBy: string;
  /** The dispatch action the grant is for. */
  action: string;
  audience: string;
  /** ISO 8601. */
  issuedAt: string;
  /** ISO 8601. At most {@link ASYNC_TASK_GRANT_MAX_TTL_SECONDS} after `issuedAt`. */
  expiresAt: string;
  correlationId: string;
};

/**
 * The claims a worker requires. `audience` (who the grant is for) and
 * `action` (the dispatch action it was issued for) are required, so a grant
 * made for another worker or another action is refused even when both share a
 * secret. Any other field that is set must equal the grant; a field that is
 * left out is not checked.
 *
 * @public
 */
export type AsyncTaskGrantBinding = {
  audience: string;
  action: string;
  taskId?: string;
  requestedBy?: string;
  approvedBy?: string;
};

/** How far in the future `issuedAt` may be, for clocks that differ a little. */
const CLOCK_SKEW_MS = 60_000;

/** Why {@link verifyAsyncTaskGrant} refused a grant. @public */
export type AsyncTaskGrantFailure =
  | 'malformed'
  | 'signature'
  | 'expired'
  | 'binding';

/** @public */
export type AsyncTaskGrantResult =
  | { ok: true; claims: AsyncTaskGrantClaims }
  | { ok: false; reason: AsyncTaskGrantFailure };

const CLAIM_KEYS = [
  'action',
  'approvedBy',
  'audience',
  'correlationId',
  'expiresAt',
  'issuedAt',
  'jti',
  'requestedBy',
  'taskId',
] as const;

/**
 * Signs `claims`. Throws when the secret is shorter than 32 characters, a
 * claim is empty, or the life is zero, negative or longer than
 * {@link ASYNC_TASK_GRANT_MAX_TTL_SECONDS}.
 *
 * @public
 */
export async function mintAsyncTaskGrant(args: {
  secret: string;
  claims: AsyncTaskGrantClaims;
}): Promise<string> {
  assertSecret(args.secret);
  const claims = canonicalClaims(args.claims);
  const issued = Date.parse(claims.issuedAt);
  const expires = Date.parse(claims.expiresAt);
  if (
    !Number.isFinite(issued) ||
    !Number.isFinite(expires) ||
    expires <= issued
  ) {
    throw new Error('The grant expiry must be after it was issued.');
  }
  if (expires - issued > ASYNC_TASK_GRANT_MAX_TTL_SECONDS * 1000) {
    throw new Error(
      `A grant may live at most ${ASYNC_TASK_GRANT_MAX_TTL_SECONDS} seconds.`,
    );
  }
  const payload = new TextEncoder().encode(canonicalJson(claims));
  const key = await hmacKey(args.secret);
  const signature = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, payload),
  );
  return `v1.${bytesToBase64Url(payload)}.${bytesToBase64Url(signature)}`;
}

/**
 * Checks `token`. The signature is checked first. An expired or rebound grant
 * with a bad signature is `signature`, not `expired` or `binding`.
 *
 * `binding` is required and must name the `audience` and the `action` the
 * worker serves; without them the call is refused as `binding` (also from
 * code that does not check types). Beyond the signature and the binding the
 * function checks the expiry, that `issuedAt` is not in the future (a minute
 * of clock difference is allowed) and that the life is not longer than
 * {@link ASYNC_TASK_GRANT_MAX_TTL_SECONDS}. It keeps no state: to stop a
 * replay inside the life of the grant, remember the `jti` of each accepted
 * grant until `expiresAt` and refuse it a second time.
 *
 * @public
 */
export async function verifyAsyncTaskGrant(args: {
  secret: string;
  token: string;
  now: Date;
  binding: AsyncTaskGrantBinding;
}): Promise<AsyncTaskGrantResult> {
  if (args.secret.length < 32) return { ok: false, reason: 'malformed' };
  const parts = args.token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') {
    return { ok: false, reason: 'malformed' };
  }
  const payload = base64UrlToBytes(parts[1]);
  const signature = base64UrlToBytes(parts[2]);
  if (!payload || !signature) return { ok: false, reason: 'malformed' };
  const key = await hmacKey(args.secret);
  const signed = await crypto.subtle.verify('HMAC', key, signature, payload);
  if (!signed) return { ok: false, reason: 'signature' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  const claims = readClaims(parsed);
  if (!claims) return { ok: false, reason: 'malformed' };
  const expires = Date.parse(claims.expiresAt);
  if (!Number.isFinite(expires) || args.now.getTime() >= expires) {
    return { ok: false, reason: 'expired' };
  }
  // No minter makes a grant that starts in the future or lives too long.
  const issued = Date.parse(claims.issuedAt);
  if (
    issued > args.now.getTime() + CLOCK_SKEW_MS ||
    expires - issued > ASYNC_TASK_GRANT_MAX_TTL_SECONDS * 1000
  ) {
    return { ok: false, reason: 'malformed' };
  }
  if (!bindingHolds(claims, args.binding)) {
    return { ok: false, reason: 'binding' };
  }
  return { ok: true, claims };
}

/**
 * SHA-256 of the compact grant, as 64 hex characters. Safe to store. The
 * grant itself is not.
 *
 * @public
 */
export async function asyncTaskGrantFingerprint(
  token: string,
): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)),
  );
  return [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function assertSecret(secret: string): void {
  if (secret.length < 32) {
    throw new Error('The grant secret must be at least 32 characters.');
  }
}

function canonicalClaims(claims: AsyncTaskGrantClaims): AsyncTaskGrantClaims {
  const out = {} as AsyncTaskGrantClaims;
  for (const key of CLAIM_KEYS) {
    const value = claims[key];
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new Error(`The grant claim ${key} must be a non-empty string.`);
    }
    out[key] = value;
  }
  return out;
}

function readClaims(value: unknown): AsyncTaskGrantClaims | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const claims = {} as AsyncTaskGrantClaims;
  for (const key of CLAIM_KEYS) {
    const field = record[key];
    if (typeof field !== 'string' || field.length === 0) return undefined;
    claims[key] = field;
  }
  if (!Number.isFinite(Date.parse(claims.issuedAt))) return undefined;
  if (!Number.isFinite(Date.parse(claims.expiresAt))) return undefined;
  return claims;
}

function bindingHolds(
  claims: AsyncTaskGrantClaims,
  binding: AsyncTaskGrantBinding | undefined,
): boolean {
  // Required by the type; checked again for a caller without types.
  if (
    typeof binding !== 'object' ||
    binding === null ||
    typeof binding.audience !== 'string' ||
    binding.audience.length === 0 ||
    typeof binding.action !== 'string' ||
    binding.action.length === 0
  ) {
    return false;
  }
  const keys: (keyof AsyncTaskGrantBinding)[] = [
    'taskId',
    'requestedBy',
    'approvedBy',
    'action',
    'audience',
  ];
  return keys.every(
    key => binding[key] === undefined || binding[key] === claims[key],
  );
}

function canonicalJson(value: AsyncTaskGrantClaims): string {
  return `{${CLAIM_KEYS.map(
    key => `${JSON.stringify(key)}:${JSON.stringify(value[key])}`,
  ).join(',')}}`;
}

function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlToBytes(value: string): Uint8Array | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return undefined;
  const padded =
    value.replace(/-/g, '+').replace(/_/g, '/') +
    '='.repeat((4 - (value.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return undefined;
  }
}
