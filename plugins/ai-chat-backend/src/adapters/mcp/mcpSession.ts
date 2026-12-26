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
import { Readable } from 'node:stream';
import type { LoggerService } from '@backstage/backend-plugin-api';
import type {
  JsonObject,
  JsonValue,
  ToolOutput,
} from '@kwkevinchan/ai-chat-harness';
// The package export map points `require` at `dist/cjs/*` without adding an
// extension. Node's CJS loader (the backend dev server and the built package)
// only resolves those subpaths when the import ends in `.js`. TypeScript's
// bundler resolution still finds the declarations.
import { Client } from '@modelcontextprotocol/sdk/client';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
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
import { throwIfAborted } from '../../application/abort';
import { stableStringify } from '../tools/schemaHash';
import { toolError } from '../tools/toolGuard';
import type { McpCredentialExtras } from './mcpCredentials';
import {
  McpToolIntegrity,
  type McpToolIntegrityEvent,
} from './mcpToolIntegrity';

const INITIAL_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 30_000;
const MAX_LIST_PAGES = 20;
/** Most connections one server keeps for different sets of extra credentials. */
export const MAX_ENDPOINTS = 32;
/** A connection for extra credentials that was idle this long is closed. */
export const ENDPOINT_IDLE_MS = 15 * 60_000;
/** Most characters of one result that are read from a server before it is cut. */
export const MAX_RESULT_CHARS = 1_000_000;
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

type Closable = Transport;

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
  ): Promise<RawMcpTool[]> {
    if (this.closed) return Promise.resolve([]);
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
      // Defined below: the private connection of one credential set.
      // eslint-disable-next-line @typescript-eslint/no-use-before-define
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

class McpEndpoint {
  private client?: Client;
  private transport?: Closable;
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

  async listTools(signal?: AbortSignal): Promise<RawMcpTool[]> {
    if (this.isClosed()) return [];
    throwIfAborted(signal);
    const cached = this.tools;
    if (cached && this.now() - cached.at < this.listCacheMs)
      return cached.items;
    const client = await this.ensure(signal);
    if (!client) return [];
    try {
      // A changed or unpinned tool is dropped here, so no later layer sees it.
      const items = this.integrity.review(
        await this.fetchTools(client, signal),
      );
      this.tools = { at: this.now(), items };
      this.backoffMs = INITIAL_BACKOFF_MS;
      this.failedUntil = 0;
      return items;
    } catch (error) {
      if (signal?.aborted) throw error;
      this.warn('could not list tools', error);
      await this.drop(true);
      return [];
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
      return await raceAbort(pending, signal);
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
  ): Promise<{ client: Client; transport: Closable }> {
    const headers = this.headers();
    try {
      return await this.connectTransport(
        new StreamableHTTPClientTransport(new URL(transportConfig.url), {
          requestInit: { headers },
        }),
        signal,
      );
    } catch (error) {
      if (signal.aborted || this.isClosed()) throw error;
      this.logger.warn(
        `MCP server ${this.server.id} did not accept Streamable HTTP; trying SSE`,
      );
      return await this.connectTransport(
        new SSEClientTransport(new URL(transportConfig.url), {
          requestInit: { headers },
        }),
        signal,
      );
    }
  }

  private async openStdio(
    transportConfig: McpStdioTransport,
    signal: AbortSignal,
  ): Promise<{ client: Client; transport: Closable }> {
    const transport = new StdioClientTransport({
      command: transportConfig.command,
      args: [...transportConfig.args],
      env: this.environment(),
      stderr: 'pipe',
    });
    // Drain stderr. Logging it could copy a secret the child printed.
    if (transport.stderr instanceof Readable) transport.stderr.resume();
    return this.connectTransport(transport, signal);
  }

  private async connectTransport(
    transport: Closable,
    signal: AbortSignal,
  ): Promise<{ client: Client; transport: Closable }> {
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
      await raceAbort(client.connect(transport), signal);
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

  private attach(client: Client, transport: Closable): void {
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

  private headers(): Record<string, string> {
    if (this.server.transport.kind !== 'http') return {};
    const headers: Record<string, string> = {
      ...this.server.transport.headers,
    };
    for (const [name, value] of Object.entries(this.extras?.headers ?? {})) {
      if (/[\r\n\0]/.test(name) || /[\r\n\0]/.test(value)) {
        this.logger.warn(
          `MCP server ${this.server.id}: ignored a header with a line break`,
        );
        continue;
      }
      headers[name] = value;
    }
    return headers;
  }

  private environment(): Record<string, string> {
    if (this.server.transport.kind !== 'stdio') return {};
    const env: Record<string, string> = { ...this.server.transport.env };
    for (const [name, value] of Object.entries(this.extras?.env ?? {})) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || value.includes('\0')) {
        this.logger.warn(
          `MCP server ${this.server.id}: ignored an environment variable`,
        );
        continue;
      }
      env[name] = value;
    }
    return env;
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
    transport: Closable | undefined,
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

/**
 * A short message with the URL query, userinfo, `Bearer` and `Basic`
 * credentials and `Authorization` headers removed. `ws://` and `wss://`
 * URLs are dropped whole.
 */
export function safeMcpError(error: unknown): string {
  const raw = error instanceof Error ? error.message : 'unknown error';
  return raw
    .replace(/https?:\/\/[^\s]+/gi, match => {
      try {
        const url = new URL(match);
        return `${url.protocol}//${url.host}${url.pathname}`;
      } catch {
        return 'url';
      }
    })
    .replace(/wss?:\/\/[^\s]+/gi, 'url')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/Basic\s+[A-Za-z0-9+/=_-]{8,}/g, 'Basic [redacted]')
    .replace(/Authorization\s*[:=]\s*[^\r\n]*/gi, 'Authorization: [redacted]')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 300);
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

type ContentPart = {
  type?: string;
  text?: string;
  resource?: { text?: string };
};

function outputFromCall(result: unknown): ToolOutput {
  if (typeof result !== 'object' || result === null || !('content' in result)) {
    return toolError('The tool reported an error.');
  }
  const body = result as {
    content?: ContentPart[];
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  const capped = capResult(contentToOutput(body));
  const output = capped.output;
  if (body.isError) {
    return output === undefined
      ? toolError('The tool reported an error.')
      : {
          status: 'error',
          output,
          message: 'The tool reported an error.',
        };
  }
  if (output === undefined) return { status: 'ok' };
  return capped.truncated
    ? {
        status: 'ok',
        output,
        truncated: true,
        message: `The result was cut at ${MAX_RESULT_CHARS} characters.`,
      }
    : { status: 'ok', output };
}

/**
 * A result longer than {@link MAX_RESULT_CHARS} characters becomes the first
 * part of its text, so the layers after it do not copy and measure a result
 * of any size.
 */
function capResult(output: JsonValue | undefined): {
  output: JsonValue | undefined;
  truncated: boolean;
} {
  if (output === undefined) return { output, truncated: false };
  const text = typeof output === 'string' ? output : JSON.stringify(output);
  if (text === undefined || text.length <= MAX_RESULT_CHARS) {
    return { output, truncated: false };
  }
  return {
    output: {
      text: text.slice(0, MAX_RESULT_CHARS),
      originalLength: text.length,
    },
    truncated: true,
  };
}

function contentToOutput(body: {
  content?: ContentPart[];
  structuredContent?: Record<string, unknown>;
}): JsonValue | undefined {
  if (body.structuredContent && typeof body.structuredContent === 'object') {
    return body.structuredContent as JsonValue;
  }
  const texts: string[] = [];
  let omitted = false;
  for (const part of body.content ?? []) {
    if (part.type === 'text' && typeof part.text === 'string') {
      texts.push(part.text);
    } else if (
      part.type === 'resource' &&
      typeof part.resource?.text === 'string'
    ) {
      texts.push(part.resource.text);
    } else {
      omitted = true;
    }
  }
  if (texts.length === 0 && !omitted) return undefined;
  if (texts.length === 1 && !omitted) return texts[0];
  return omitted ? { text: texts.join('\n'), omitted: true } : texts.join('\n');
}

/** Waits for `promise`, or rejects when `signal` aborts, without the helper's name. */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(
        signal.reason instanceof Error
          ? signal.reason
          : new Error('The call was aborted.'),
      );
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}
