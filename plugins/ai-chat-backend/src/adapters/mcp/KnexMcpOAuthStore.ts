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

import type { OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js';
import type {
  OAuthClientInformationFull,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import type { Knex } from 'knex';
import { openMcpSecret, sealMcpSecret } from './mcpOAuthCrypto';

export type McpOAuthStoredStatus = 'connected' | 'reauth_required';

export type McpOAuthTokenRecord = {
  userRef: string;
  serverId: string;
  tokens: OAuthTokens;
  issuer: string;
  status: McpOAuthStoredStatus;
  hasRefreshToken: boolean;
  expiresAt?: string;
  discovery?: OAuthDiscoveryState;
  createdAt: string;
  updatedAt: string;
};

export type McpOAuthTokenSummary = {
  serverId: string;
  status: McpOAuthStoredStatus;
  hasRefreshToken: boolean;
  expiresAt?: string;
  updatedAt: string;
};

export type McpOAuthStateRecord = {
  state: string;
  userRef: string;
  serverId: string;
  codeVerifier: string;
  expectedIssuer: string;
  discovery: OAuthDiscoveryState;
  redirectAfter?: string;
  expiresAt: string;
  createdAt: string;
};

export interface McpOAuthStore {
  getToken(
    userRef: string,
    serverId: string,
  ): Promise<McpOAuthTokenRecord | undefined>;
  listUserTokens(userRef: string): Promise<McpOAuthTokenSummary[]>;
  saveToken(record: McpOAuthTokenRecord): Promise<void>;
  markReauthRequired(
    userRef: string,
    serverId: string,
    updatedAt: string,
  ): Promise<void>;
  deleteToken(userRef: string, serverId: string): Promise<void>;
  createState(record: McpOAuthStateRecord): Promise<void>;
  consumeState(
    state: string,
    nowIso: string,
  ): Promise<McpOAuthStateRecord | undefined>;
  getClient(
    serverId: string,
    issuer: string,
  ): Promise<OAuthClientInformationFull | undefined>;
  saveClient(
    serverId: string,
    issuer: string,
    client: OAuthClientInformationFull,
    nowIso: string,
  ): Promise<void>;
  deleteClient(serverId: string, issuer: string): Promise<void>;
}

type TokenRow = {
  user_ref: string;
  server_id: string;
  encrypted_tokens: string;
  issuer: string;
  status: string;
  has_refresh_token: boolean | number;
  expires_at: string | null;
  discovery_json: string | null;
  created_at: string;
  updated_at: string;
};

type StateRow = {
  state: string;
  user_ref: string;
  server_id: string;
  code_verifier: string;
  expected_issuer: string;
  discovery_json: string;
  redirect_after: string | null;
  expires_at: string;
  created_at: string;
};

type ClientRow = {
  server_id: string;
  issuer: string;
  client_id: string;
  encrypted_client_secret: string | null;
  metadata_json: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * Encrypted Knex persistence for MCP OAuth 2.1 tokens, single-use PKCE states,
 * and issuer-bound DCR clients. Works on both SQLite and PostgreSQL 18.
 */
export class KnexMcpOAuthStore implements McpOAuthStore {
  constructor(
    private readonly db: Knex,
    private readonly encryptionKey: Buffer,
  ) {}

  async getToken(
    userRef: string,
    serverId: string,
  ): Promise<McpOAuthTokenRecord | undefined> {
    const row = await this.db<TokenRow>('mcp_oauth_tokens')
      .where({ user_ref: userRef, server_id: serverId })
      .first();
    if (!row) return undefined;
    const tokens = openMcpSecret<OAuthTokens>(
      row.encrypted_tokens,
      {
        kind: 'mcp-oauth-tokens',
        userRef: row.user_ref,
        serverId: row.server_id,
        issuer: row.issuer,
      },
      this.encryptionKey,
    );
    const discovery = row.discovery_json
      ? (JSON.parse(row.discovery_json) as OAuthDiscoveryState)
      : undefined;
    return {
      userRef: row.user_ref,
      serverId: row.server_id,
      tokens,
      issuer: row.issuer,
      status:
        row.status === 'reauth_required' ? 'reauth_required' : 'connected',
      hasRefreshToken: Boolean(row.has_refresh_token),
      ...(row.expires_at ? { expiresAt: row.expires_at } : {}),
      ...(discovery ? { discovery } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async listUserTokens(userRef: string): Promise<McpOAuthTokenSummary[]> {
    const rows = await this.db<TokenRow>('mcp_oauth_tokens')
      .select(
        'server_id',
        'status',
        'has_refresh_token',
        'expires_at',
        'updated_at',
      )
      .where({ user_ref: userRef });
    return rows.map(row => ({
      serverId: row.server_id,
      status:
        row.status === 'reauth_required' ? 'reauth_required' : 'connected',
      hasRefreshToken: Boolean(row.has_refresh_token),
      ...(row.expires_at ? { expiresAt: row.expires_at } : {}),
      updatedAt: row.updated_at,
    }));
  }

  async saveToken(record: McpOAuthTokenRecord): Promise<void> {
    const encryptedTokens = sealMcpSecret(
      record.tokens,
      {
        kind: 'mcp-oauth-tokens',
        userRef: record.userRef,
        serverId: record.serverId,
        issuer: record.issuer,
      },
      this.encryptionKey,
    );
    const hasRefreshToken = Boolean(record.tokens.refresh_token);
    await this.db('mcp_oauth_tokens')
      .insert({
        user_ref: record.userRef,
        server_id: record.serverId,
        encrypted_tokens: encryptedTokens,
        issuer: record.issuer,
        status: record.status,
        has_refresh_token: hasRefreshToken,
        expires_at: record.expiresAt ?? null,
        discovery_json: record.discovery
          ? JSON.stringify(record.discovery)
          : null,
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      })
      .onConflict(['user_ref', 'server_id'])
      .merge({
        encrypted_tokens: encryptedTokens,
        issuer: record.issuer,
        status: record.status,
        has_refresh_token: hasRefreshToken,
        expires_at: record.expiresAt ?? null,
        discovery_json: record.discovery
          ? JSON.stringify(record.discovery)
          : null,
        updated_at: record.updatedAt,
      });
  }

  async markReauthRequired(
    userRef: string,
    serverId: string,
    updatedAt: string,
  ): Promise<void> {
    await this.db('mcp_oauth_tokens')
      .where({ user_ref: userRef, server_id: serverId })
      .update({
        status: 'reauth_required',
        updated_at: updatedAt,
      });
  }

  async deleteToken(userRef: string, serverId: string): Promise<void> {
    await this.db('mcp_oauth_tokens')
      .where({ user_ref: userRef, server_id: serverId })
      .delete();
  }

  async createState(record: McpOAuthStateRecord): Promise<void> {
    await this.db('mcp_oauth_states').insert({
      state: record.state,
      user_ref: record.userRef,
      server_id: record.serverId,
      code_verifier: record.codeVerifier,
      expected_issuer: record.expectedIssuer,
      discovery_json: JSON.stringify(record.discovery),
      redirect_after: record.redirectAfter ?? null,
      expires_at: record.expiresAt,
      created_at: record.createdAt,
    });
  }

  async consumeState(
    state: string,
    nowIso: string,
  ): Promise<McpOAuthStateRecord | undefined> {
    return this.db.transaction(async trx => {
      await trx('mcp_oauth_states').where('expires_at', '<=', nowIso).delete();
      const row = await trx<StateRow>('mcp_oauth_states')
        .where({ state })
        .andWhere('expires_at', '>', nowIso)
        .first();
      if (!row) return undefined;
      const deleted = await trx('mcp_oauth_states').where({ state }).delete();
      if (deleted !== 1) return undefined;
      return {
        state: row.state,
        userRef: row.user_ref,
        serverId: row.server_id,
        codeVerifier: row.code_verifier,
        expectedIssuer: row.expected_issuer,
        discovery: JSON.parse(row.discovery_json) as OAuthDiscoveryState,
        ...(row.redirect_after ? { redirectAfter: row.redirect_after } : {}),
        expiresAt: row.expires_at,
        createdAt: row.created_at,
      };
    });
  }

  async getClient(
    serverId: string,
    issuer: string,
  ): Promise<OAuthClientInformationFull | undefined> {
    const row = await this.db<ClientRow>('mcp_oauth_clients')
      .where({ server_id: serverId, issuer })
      .first();
    if (!row) return undefined;
    const metadata = row.metadata_json
      ? (JSON.parse(row.metadata_json) as Partial<OAuthClientInformationFull>)
      : {};
    let clientSecret: string | undefined;
    if (row.encrypted_client_secret) {
      const opened = openMcpSecret<{ client_secret: string }>(
        row.encrypted_client_secret,
        {
          kind: 'mcp-oauth-client-secret',
          serverId: row.server_id,
          issuer: row.issuer,
          clientId: row.client_id,
        },
        this.encryptionKey,
      );
      clientSecret = opened.client_secret;
    }
    return {
      ...metadata,
      client_id: row.client_id,
      ...(clientSecret !== undefined ? { client_secret: clientSecret } : {}),
      issuer: row.issuer,
    } as OAuthClientInformationFull;
  }

  async saveClient(
    serverId: string,
    issuer: string,
    client: OAuthClientInformationFull,
    nowIso: string,
  ): Promise<void> {
    const { client_secret: secret, ...nonSecret } = client;
    const encryptedSecret =
      secret !== undefined
        ? sealMcpSecret(
            { client_secret: secret },
            {
              kind: 'mcp-oauth-client-secret',
              serverId,
              issuer,
              clientId: client.client_id,
            },
            this.encryptionKey,
          )
        : null;
    const metadataJson = JSON.stringify(nonSecret);
    await this.db('mcp_oauth_clients')
      .insert({
        server_id: serverId,
        issuer,
        client_id: client.client_id,
        encrypted_client_secret: encryptedSecret,
        metadata_json: metadataJson,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .onConflict(['server_id', 'issuer'])
      .merge({
        client_id: client.client_id,
        encrypted_client_secret: encryptedSecret,
        metadata_json: metadataJson,
        updated_at: nowIso,
      });
  }

  async deleteClient(serverId: string, issuer: string): Promise<void> {
    await this.db('mcp_oauth_clients')
      .where({ server_id: serverId, issuer })
      .delete();
  }
}
