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

import type { Knex } from 'knex';
import { openA2ASecret, sealA2ASecret } from './a2aOAuthCrypto';

export const A2A_OAUTH_MIGRATIONS_TABLE = 'a2a_oauth_migrations';

export type StoredA2ATokenPayload = {
  accessToken: string;
  tokenType: string;
  refreshToken?: string;
  scope?: string;
  tokenUrl?: string;
  revocationUrl?: string;
};

export type StoredA2ATokenRecord = {
  userRef: string;
  targetId: string;
  issuer: string;
  tokens: StoredA2ATokenPayload;
  expiresAt?: Date;
  reauthRequired: boolean;
};

export type StoredA2AStateRecord = {
  state: string;
  userRef: string;
  targetId: string;
  codeVerifier: string;
  issuer: string;
  authorizationUrl: string;
  tokenUrl: string;
  revocationUrl?: string;
  issSupported: boolean;
  redirectAfter: string;
  sessionId?: string;
  externalTaskId?: string;
  expiresAt: Date;
};

function toDate(value: unknown): Date | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (value instanceof Date) return value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value);
  }
  const str = String(value).trim();
  if (/^\d+$/.test(str)) {
    return new Date(Number(str));
  }
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function toBool(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

/**
 * Knex persistence layer for per-user A2A OAuth 2.1 tokens and single-use PKCE
 * authorization states. Compatible with SQLite and PostgreSQL 18.
 */
export class KnexA2AOAuthStore {
  constructor(
    private readonly db: Knex,
    private readonly encryptionKey: Buffer,
  ) {}

  async getToken(
    userRef: string,
    targetId: string,
  ): Promise<StoredA2ATokenRecord | undefined> {
    const row = await this.db('a2a_oauth_tokens')
      .where({ user_ref: userRef, target_id: targetId })
      .first();
    if (!row) return undefined;
    const issuer = String(row.issuer);
    const tokens = openA2ASecret<StoredA2ATokenPayload>(
      String(row.encrypted_tokens),
      { kind: 'a2a_token', userRef, targetId, issuer },
      this.encryptionKey,
    );
    return {
      userRef,
      targetId,
      issuer,
      tokens,
      expiresAt: toDate(row.expires_at),
      reauthRequired: toBool(row.reauth_required),
    };
  }

  async listUserTokens(
    userRef: string,
  ): Promise<
    Array<{ targetId: string; expiresAt?: Date; reauthRequired: boolean }>
  > {
    const rows = await this.db('a2a_oauth_tokens')
      .select('target_id', 'expires_at', 'reauth_required')
      .where({ user_ref: userRef });
    return rows.map(row => ({
      targetId: String(row.target_id),
      expiresAt: toDate(row.expires_at),
      reauthRequired: toBool(row.reauth_required),
    }));
  }

  async saveToken(record: StoredA2ATokenRecord): Promise<void> {
    const now = new Date();
    const encrypted = sealA2ASecret(
      record.tokens,
      {
        kind: 'a2a_token',
        userRef: record.userRef,
        targetId: record.targetId,
        issuer: record.issuer,
      },
      this.encryptionKey,
    );
    await this.db('a2a_oauth_tokens')
      .insert({
        user_ref: record.userRef,
        target_id: record.targetId,
        encrypted_tokens: encrypted,
        issuer: record.issuer,
        expires_at: record.expiresAt ?? null,
        reauth_required: record.reauthRequired,
        created_at: now,
        updated_at: now,
      })
      .onConflict(['user_ref', 'target_id'])
      .merge({
        encrypted_tokens: encrypted,
        issuer: record.issuer,
        expires_at: record.expiresAt ?? null,
        reauth_required: record.reauthRequired,
        updated_at: now,
      });
  }

  async markReauthRequired(userRef: string, targetId: string): Promise<void> {
    await this.db('a2a_oauth_tokens')
      .where({ user_ref: userRef, target_id: targetId })
      .update({
        reauth_required: true,
        updated_at: new Date(),
      });
  }

  async deleteToken(userRef: string, targetId: string): Promise<void> {
    await this.db('a2a_oauth_tokens')
      .where({ user_ref: userRef, target_id: targetId })
      .delete();
  }

  async saveState(record: StoredA2AStateRecord): Promise<void> {
    await this.db('a2a_oauth_states').insert({
      state: record.state,
      user_ref: record.userRef,
      target_id: record.targetId,
      code_verifier: record.codeVerifier,
      issuer: record.issuer,
      authorization_url: record.authorizationUrl,
      token_url: record.tokenUrl,
      revocation_url: record.revocationUrl ?? null,
      iss_supported: record.issSupported,
      redirect_after: record.redirectAfter,
      session_id: record.sessionId ?? null,
      external_task_id: record.externalTaskId ?? null,
      expires_at: record.expiresAt,
      created_at: new Date(),
    });
  }

  /**
   * Atomically reads and deletes a single-use PKCE state row inside a
   * transaction, rejecting expired or already-consumed states.
   */
  async consumeState(
    state: string,
    now: Date = new Date(),
  ): Promise<StoredA2AStateRecord | undefined> {
    return this.db.transaction(async trx => {
      const row = await trx('a2a_oauth_states').where({ state }).first();
      if (!row) return undefined;
      const deleted = await trx('a2a_oauth_states').where({ state }).delete();
      if (deleted !== 1) return undefined;
      const expiresAt = toDate(row.expires_at);
      if (!expiresAt || expiresAt.getTime() <= now.getTime()) {
        return undefined;
      }
      return {
        state: String(row.state),
        userRef: String(row.user_ref),
        targetId: String(row.target_id),
        codeVerifier: String(row.code_verifier),
        issuer: String(row.issuer),
        authorizationUrl: String(row.authorization_url),
        tokenUrl: String(row.token_url),
        ...(row.revocation_url
          ? { revocationUrl: String(row.revocation_url) }
          : {}),
        issSupported: toBool(row.iss_supported),
        redirectAfter: String(row.redirect_after),
        ...(row.session_id ? { sessionId: String(row.session_id) } : {}),
        ...(row.external_task_id
          ? { externalTaskId: String(row.external_task_id) }
          : {}),
        expiresAt,
      };
    });
  }
}
