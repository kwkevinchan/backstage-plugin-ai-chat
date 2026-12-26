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

import type { LoggerService } from '@backstage/backend-plugin-api';
import type { JsonObject, ToolOutput } from '@kwkevinchan/ai-chat-harness';
// The package export map points `require` at `dist/cjs/*` without adding an
// extension. Node's CJS loader (the backend dev server and the built package)
// only resolves those subpaths when the import ends in `.js`. TypeScript's
// bundler resolution still finds the declarations.
import { Client } from '@modelcontextprotocol/sdk/client';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import {
  CallToolResultSchema,
  ErrorCode,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import {
  isMcpToolOffered,
  type McpHttpTransport,
  type McpServerConfig,
  type McpStdioTransport,
} from '../../config/mcp';
import { abortable, throwIfAborted } from '../../application/abort';
import { toolError } from '../tools/toolGuard';
import type { McpCredentialExtras } from './mcpCredentials';
import {
  McpToolIntegrity,
  type McpToolIntegrityEvent,
} from './mcpToolIntegrity';
import { outputFromCall } from './mcpResult';
import {
  httpHeaders,
  sseTransport,
  stdioEnvironment,
  stdioTransport,
  streamableHttpTransport,
} from './mcpTransport';
import { safeMcpError } from './safeMcpError';

const INITIAL_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 30_000;
const MAX_LIST_PAGES = 20;
const CLIENT_INFO = { name: 'backstage-ai-chat', version: '0.0.0' };

/** A remote tool, before allow and deny lists and before toolsets. */
export type RawMcpTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema: unknown;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
};

/**
 * Outcome of listing tools from one MCP endpoint. Distinguishes a healthy
 * server that genuinely returns zero tools (`{ ok: true, tools: [] }`) from
 * a server that is closed, failed to connect, in backoff, or failed during
 * listing (`{ ok: false }`).
 */
export type ListToolsResult =
  | { ok: true; tools: RawMcpTool[] }
  | { ok: false };

/**
 * One connection to an MCP server, with its tool list and its backoff. A
 * failure does not throw out of `listTools`.
 */
export class McpEndpoint {
  private client?: Client;
  private transport?: Transport;
  private connecting?: Promise<Client | undefined>;
  private openingController?: AbortController;
  private tools?: { at: number; items: RawMcpTool[] };
  private failedUntil = 0;
  private backoffMs = INITIAL_BACKOFF_MS;
  private suppressClose = false;
  private closed = false;
  private warnedSkip = false;
  private warnedPages = false;
  private readonly integrity: McpToolIntegrity;

  constructor(
    private readonly server: McpServerConfig,
    private readonly extras: McpCredentialExtras | undefined,
    private readonly logger: LoggerService,
    private readonly now: () => number,
    private readonly listCacheMs: number,
    private readonly parentClosed: () => boolean,
    onIntegrity: (event: McpToolIntegrityEvent) => void,
  ) {
    this.integrity = new McpToolIntegrity(server, logger, onIntegrity, name =>
      isMcpToolOffered(server, name),
    );
  }

  start(): void {
    void this.ensure().catch(() => {});
  }

  async close(): Promise<void> {
    this.closed = true;
    this.tools = undefined;
    this.openingController?.abort();
    const pending = this.connecting;
    const client = this.client;
    const transport = this.transport;
    this.client = undefined;
    this.transport = undefined;
    await this.closePair(client, transport);
    await pending?.catch(() => {});
  }

  async listTools(signal?: AbortSignal): Promise<ListToolsResult> {
    if (this.isClosed()) return { ok: false };
    throwIfAborted(signal);
    const cached = this.tools;
    if (cached && this.now() - cached.at < this.listCacheMs) {
      return { ok: true, tools: cached.items };
    }
    const client = await this.ensure(signal);
    if (!client) return { ok: false };
    try {
      // A changed or unpinned tool is dropped here, so no later layer sees it.
      const items = this.integrity.review(
        await this.fetchTools(client, signal),
      );
      this.tools = { at: this.now(), items };
      this.backoffMs = INITIAL_BACKOFF_MS;
      this.failedUntil = 0;
      return { ok: true, tools: items };
    } catch (error) {
      if (signal?.aborted) throw error;
      this.warn('could not list tools', error);
      await this.drop(true);
      return { ok: false };
    }
  }

  async callTool(
    name: string,
    input: JsonObject,
    signal: AbortSignal,
  ): Promise<ToolOutput> {
    throwIfAborted(signal);
    // The same check as the listing, for a call that skips the listing.
    if (!this.integrity.allows(name)) {
      return toolError(`The tool ${name} is not available.`);
    }
    const client = await this.ensure(signal);
    if (!client) {
      return toolError(`The MCP server ${this.server.id} is not available.`);
    }
    try {
      const result = await client.callTool(
        { name, arguments: input },
        CallToolResultSchema,
        { timeout: this.server.timeoutMs, signal },
      );
      return outputFromCall(result);
    } catch (error) {
      if (signal.aborted) throw error;
      if (isRequestTimeout(error)) {
        return { status: 'timeout', message: 'The tool timed out.' };
      }
      this.warn('call failed', error);
      await this.drop(true);
      return toolError(`The MCP server ${this.server.id} failed the call.`);
    }
  }

  private async ensure(signal?: AbortSignal): Promise<Client | undefined> {
    throwIfAborted(signal);
    if (this.isClosed()) return undefined;
    if (this.client) return this.client;
    if (this.now() < this.failedUntil) return undefined;
    if (!this.connecting) {
      const pending = this.open().finally(() => {
        if (this.connecting === pending) this.connecting = undefined;
      });
      this.connecting = pending;
    }
    const pending = this.connecting;
    if (!signal) return pending;
    try {
      return await abortable(pending, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      return undefined;
    }
  }

  private async open(): Promise<Client | undefined> {
    if (this.isClosed() || this.now() < this.failedUntil) return undefined;
    const controller = new AbortController();
    this.openingController = controller;
    const timer = setTimeout(() => controller.abort(), this.server.timeoutMs);
    timer.unref?.();
    try {
      const transportConfig = this.server.transport;
      const opened =
        transportConfig.kind === 'http'
          ? await this.openHttp(transportConfig, controller.signal)
          : await this.openStdio(transportConfig, controller.signal);
      if (controller.signal.aborted || this.isClosed()) {
        await this.closePair(opened.client, opened.transport);
        if (!this.isClosed()) this.armBackoff();
        return undefined;
      }
      this.attach(opened.client, opened.transport);
      this.backoffMs = INITIAL_BACKOFF_MS;
      this.failedUntil = 0;
      return opened.client;
    } catch (error) {
      if (!this.isClosed()) {
        this.warn('could not connect', error);
        this.armBackoff();
      }
      return undefined;
    } finally {
      clearTimeout(timer);
      if (this.openingController === controller) {
        this.openingController = undefined;
      }
    }
  }

  private async openHttp(
    transportConfig: McpHttpTransport,
    signal: AbortSignal,
  ): Promise<{ client: Client; transport: Transport }> {
    const headers = httpHeaders(
      this.server,
      transportConfig,
      this.extras,
      this.logger,
    );
    try {
      return await this.connectTransport(
        streamableHttpTransport(transportConfig, headers),
        signal,
      );
    } catch (error) {
      if (signal.aborted || this.isClosed()) throw error;
      this.logger.warn(
        `MCP server ${this.server.id} did not accept Streamable HTTP; trying SSE`,
      );
      return await this.connectTransport(
        sseTransport(transportConfig, headers),
        signal,
      );
    }
  }

  private async openStdio(
    transportConfig: McpStdioTransport,
    signal: AbortSignal,
  ): Promise<{ client: Client; transport: Transport }> {
    const env = stdioEnvironment(
      this.server,
      transportConfig,
      this.extras,
      this.logger,
    );
    const transport = stdioTransport(transportConfig, env);
    return this.connectTransport(transport, signal);
  }

  private async connectTransport(
    transport: Transport,
    signal: AbortSignal,
  ): Promise<{ client: Client; transport: Transport }> {
    if (signal.aborted || this.isClosed()) {
      await transport.close().catch(() => {});
      throw signal.reason instanceof Error
        ? signal.reason
        : new Error('The call was aborted.');
    }
    const client = new Client(CLIENT_INFO, {
      listChanged: {
        tools: {
          autoRefresh: false,
          debounceMs: 0,
          onChanged: () => {
            this.tools = undefined;
          },
        },
      },
    });
    const onAbort = () => {
      this.suppressClose = true;
      void client.close().catch(() => {});
      void transport.close().catch(() => {});
    };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      await abortable(client.connect(transport), signal);
      return { client, transport };
    } catch (error) {
      this.suppressClose = true;
      await client.close().catch(() => {});
      await transport.close().catch(() => {});
      throw error;
    } finally {
      signal.removeEventListener('abort', onAbort);
      this.suppressClose = false;
    }
  }

  private attach(client: Client, transport: Transport): void {
    this.client = client;
    this.transport = transport;
    client.onerror = error => {
      if (!this.isClosed()) this.warn('connection error', error);
    };
    client.onclose = () => {
      if (this.suppressClose || this.isClosed()) return;
      if (this.client !== client) return;
      this.client = undefined;
      this.transport = undefined;
      this.tools = undefined;
      this.armBackoff();
      this.logger.warn(`MCP server ${this.server.id} connection closed`);
    };
  }

  private async fetchTools(
    client: Client,
    signal?: AbortSignal,
  ): Promise<RawMcpTool[]> {
    const items: RawMcpTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      throwIfAborted(signal);
      const result = await client.listTools(cursor ? { cursor } : undefined, {
        timeout: this.server.timeoutMs,
        signal,
      });
      for (const tool of result.tools) {
        if (!acceptableName(tool.name)) {
          if (!this.warnedSkip) {
            this.warnedSkip = true;
            this.logger.warn(
              `MCP server ${this.server.id} has a tool name that is not used`,
            );
          }
          continue;
        }
        items.push({
          name: tool.name,
          title: tool.title,
          description: tool.description,
          inputSchema: tool.inputSchema,
          readOnlyHint: tool.annotations?.readOnlyHint,
          destructiveHint: tool.annotations?.destructiveHint,
        });
      }
      cursor = result.nextCursor;
      if (!cursor) return items;
    }
    if (!this.warnedPages) {
      this.warnedPages = true;
      this.logger.warn(
        `MCP server ${this.server.id} has more tools than this backend reads`,
      );
    }
    return items;
  }

  private async drop(backoff: boolean): Promise<void> {
    const client = this.client;
    const transport = this.transport;
    this.client = undefined;
    this.transport = undefined;
    this.tools = undefined;
    await this.closePair(client, transport);
    if (backoff && !this.isClosed()) this.armBackoff();
  }

  private async closePair(
    client: Client | undefined,
    transport: Transport | undefined,
  ): Promise<void> {
    this.suppressClose = true;
    try {
      await client?.close().catch(() => {});
      await transport?.close().catch(() => {});
    } finally {
      this.suppressClose = false;
    }
  }

  private armBackoff(): void {
    const wait = this.backoffMs;
    this.failedUntil = this.now() + wait;
    this.backoffMs = Math.min(wait * 2, MAX_BACKOFF_MS);
  }

  private isClosed(): boolean {
    return this.closed || this.parentClosed();
  }

  private warn(what: string, error: unknown): void {
    this.logger.warn(
      `MCP server ${this.server.id} ${what}: ${safeMcpError(error)}`,
    );
  }
}

function acceptableName(name: string): boolean {
  if (name.length === 0 || name.length > 256) return false;
  for (let index = 0; index < name.length; index += 1) {
    const code = name.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  return true;
}

function isRequestTimeout(error: unknown): boolean {
  if (error instanceof McpError && error.code === ErrorCode.RequestTimeout) {
    return true;
  }
  return (
    error instanceof Error &&
    (error.name === 'TimeoutError' || error.name === 'AbortError')
  );
}
