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

import { createHash } from 'node:crypto';
import type { LoggerService } from '@backstage/backend-plugin-api';
import type { JsonObject, ToolOutput } from '@kwkevinchan/ai-chat-harness';
import type { McpServerConfig } from '../../config/mcp';
import { stableStringify } from '../tools/schemaHash';
import { toolError } from '../tools/toolGuard';
import type { McpCredentialExtras } from './mcpCredentials';
import { McpEndpoint, type ListToolsResult } from './McpEndpoint';
import type { McpToolIntegrityEvent } from './mcpToolIntegrity';

/** Most connections one server keeps for different sets of extra credentials. */
export const MAX_ENDPOINTS = 32;
/** A connection for extra credentials that was idle this long is closed. */
export const ENDPOINT_IDLE_MS = 15 * 60_000;

/**
 * The connections to one configured MCP server. A different set of extra
 * credentials uses a different connection. A failure backs off and does not
 * throw out of `listTools`.
 */
export class McpServerConnection {
  private readonly endpoints = new Map<
    string,
    { endpoint: McpEndpoint; lastUsed: number; busy: number }
  >();
  private closed = false;

  constructor(
    readonly server: McpServerConfig,
    private readonly logger: LoggerService,
    private readonly now: () => number,
    private readonly listCacheMs: number,
    private readonly onIntegrity: (
      event: McpToolIntegrityEvent,
    ) => void = () => {},
  ) {}

  /** Connects the shared credential in the background. Does not throw. */
  start(): void {
    this.endpointFor(undefined).start();
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(
      [...this.endpoints.values()].map(entry => entry.endpoint.close()),
    );
  }

  listTools(
    extras: McpCredentialExtras | undefined,
    signal?: AbortSignal,
  ): Promise<ListToolsResult> {
    if (this.closed) return Promise.resolve({ ok: false });
    return this.using(extras, endpoint => endpoint.listTools(signal));
  }

  callTool(
    name: string,
    input: JsonObject,
    extras: McpCredentialExtras | undefined,
    signal: AbortSignal,
  ): Promise<ToolOutput> {
    if (this.closed) {
      return Promise.resolve(
        toolError(`The MCP server ${this.server.id} is not available.`),
      );
    }
    return this.using(extras, endpoint =>
      endpoint.callTool(name, input, signal),
    );
  }

  /**
   * Runs `use` on the connection of `extras`, and keeps it from being closed
   * for idleness or to make room while `use` is running.
   */
  private async using<T>(
    extras: McpCredentialExtras | undefined,
    use: (endpoint: McpEndpoint) => Promise<T>,
  ): Promise<T> {
    const entry = this.entryFor(extras);
    entry.busy += 1;
    try {
      return await use(entry.endpoint);
    } finally {
      entry.busy -= 1;
      entry.lastUsed = this.now();
    }
  }

  private endpointFor(extras: McpCredentialExtras | undefined): McpEndpoint {
    return this.entryFor(extras).endpoint;
  }

  private entryFor(extras: McpCredentialExtras | undefined) {
    const key = credentialKey(extras);
    this.evict(key);
    let entry = this.endpoints.get(key);
    if (!entry) {
      const endpoint = new McpEndpoint(
        this.server,
        extras,
        this.logger,
        this.now,
        this.listCacheMs,
        () => this.closed,
        this.onIntegrity,
      );
      entry = { endpoint, lastUsed: this.now(), busy: 0 };
      this.endpoints.set(key, entry);
    }
    entry.lastUsed = this.now();
    return entry;
  }

  /**
   * Closes the connections of extra credentials that sat idle, and the least
   * recently used ones when there are too many. A rotating credential would
   * otherwise leave a connection, and for a stdio server a child process,
   * behind for every value it ever had. The shared connection (key `''`), the
   * one asked for and a busy one stay.
   */
  private evict(keep: string): void {
    const now = this.now();
    const candidates = [...this.endpoints.entries()]
      .filter(([key, entry]) => key !== '' && key !== keep && entry.busy === 0)
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    const drop = new Set<string>();
    for (const [key, entry] of candidates) {
      if (now - entry.lastUsed >= ENDPOINT_IDLE_MS) drop.add(key);
    }
    let size = this.endpoints.size - drop.size;
    for (const [key] of candidates) {
      if (size < MAX_ENDPOINTS) break;
      if (drop.has(key)) continue;
      drop.add(key);
      size -= 1;
    }
    for (const key of drop) {
      const entry = this.endpoints.get(key);
      this.endpoints.delete(key);
      void entry?.endpoint.close().catch(() => {});
    }
  }
}

function credentialKey(extras: McpCredentialExtras | undefined): string {
  const headers = extras?.headers ?? {};
  const env = extras?.env ?? {};
  if (Object.keys(headers).length === 0 && Object.keys(env).length === 0) {
    return '';
  }
  return createHash('sha256')
    .update(stableStringify({ env, headers }))
    .digest('hex');
}
