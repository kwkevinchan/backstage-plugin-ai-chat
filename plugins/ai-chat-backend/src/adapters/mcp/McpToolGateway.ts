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

import type {
  CallContext,
  JsonObject,
  ToolCallItem,
  ToolDescriptor,
  ToolGateway,
  ToolOutput,
  ValidationResult,
} from '@kwkevinchan/ai-chat-harness';
import { isMcpToolOffered, type McpServerConfig } from '../../config/mcp';
import { isEgress, matchesActionPattern } from '../../domain/toolset';
import type { AuditLog } from '../../application/ports';
import {
  GuardSettings,
  SchemaChecker,
  listWithToolsets,
  normalizeInputSchema,
  runGuardedExecute,
} from '../tools/toolGuard';
import { schemaHashOf } from '../tools/schemaHash';
import {
  boundaryKeyOf,
  boundaryNonce,
  wrapUntrustedOutput,
} from '../tools/untrustedBoundary';
import {
  userRefOf,
  type McpCredentialExtras,
  type McpCredentialsProvider,
} from './mcpCredentials';
import type { McpToolIntegrityEvent } from './mcpToolIntegrity';
import type { RawMcpTool } from './McpEndpoint';
import { McpServerConnection } from './McpServerConnection';
import { safeMcpError } from './safeMcpError';

/** The longest tool description from an outside server that reaches the model. */
export const MAX_DESCRIPTION_CHARS = 2000;
const MAX_TITLE_CHARS = 200;

const DEFAULT_LIST_CACHE_MS = 30_000;

export type McpToolGatewayOptions = GuardSettings & {
  servers: readonly McpServerConfig[];
  /** `aiChat.mcp.boundarySecret`, or absent for the built-in fallback. */
  boundarySecret?: string;
  /** Optional per-call credentials provider (e.g. OAuth or backend module). */
  credentials?: McpCredentialsProvider;
  /** How long a tool list is reused. Default 30 seconds. */
  listCacheMs?: number;
  /** Maximum number of pooled connections per server. Default `MAX_ENDPOINTS` (32). */
  maxEndpoints?: number;
  /** Idle duration (ms) before an unused per-user connection is closed. Default `ENDPOINT_IDLE_MS` (15 min). */
  endpointIdleMs?: number;
  /**
   * Server ids that operate in strict personal (fail-closed) mode: startup
   * pre-connect is skipped and missing per-user credentials never fall back
   * to shared static `headers` or `env`.
   */
  personalServers?: ReadonlySet<string> | ((serverId: string) => boolean);
  /** Optional reactive HTTP 401 refresh hook for per-user OAuth connections. */
  onUnauthorized?: (
    serverId: string,
    userRef: string,
    failedAccessToken: string | undefined,
  ) => Promise<McpCredentialExtras | undefined>;
  /**
   * Where a tool whose definition changed, or does not match `toolHashes`, is
   * recorded. Absent: only the log.
   */
  audit?: AuditLog;
  /** Milliseconds since the epoch. Tests advance a backoff without waiting. */
  now?: () => number;
  /** Called with raw MCP tool ids and failed server prefixes before toolset and policy filtering. */
  onRawToolsListed?: (
    toolIds: readonly string[],
    failedPrefixes: ReadonlySet<string>,
  ) => void;
};

/**
 * Tools of the configured MCP servers. A tool is `readOnly` only when its
 * remote name matches `readOnlyTools`. Remote hints are shown and logged, and
 * never make a tool read-only. One server that is down contributes no tools.
 */
export class McpToolGateway implements ToolGateway {
  private readonly checker = new SchemaChecker({ untrustedSchemas: true });
  private readonly warned = new Set<string>();
  private readonly hinted = new Set<string>();
  private readonly collisions = new Set<string>();
  private readonly connections: McpServerConnection[];
  private readonly settings: GuardSettings;
  private readonly boundarySecret: string | undefined;
  private readonly credentials: McpCredentialsProvider | undefined;
  private readonly audit: AuditLog | undefined;
  private readonly onRawToolsListed:
    | ((
        toolIds: readonly string[],
        failedPrefixes: ReadonlySet<string>,
      ) => void)
    | undefined;

  constructor(options: McpToolGatewayOptions) {
    this.settings = options;
    this.boundarySecret = options.boundarySecret;
    this.credentials = options.credentials;
    this.audit = options.audit;
    this.onRawToolsListed = options.onRawToolsListed;
    const now = options.now ?? Date.now;
    const listCacheMs = options.listCacheMs ?? DEFAULT_LIST_CACHE_MS;
    const isPersonal = (serverId: string): boolean => {
      if (!options.personalServers) return false;
      return typeof options.personalServers === 'function'
        ? options.personalServers(serverId)
        : options.personalServers.has(serverId);
    };
    this.connections = options.servers.map(
      server =>
        new McpServerConnection(
          server,
          options.logger,
          now,
          listCacheMs,
          event => this.recordIntegrity(event),
          {
            maxEndpoints: options.maxEndpoints,
            endpointIdleMs: options.endpointIdleMs,
            personal: isPersonal(server.id),
            ...(options.onUnauthorized
              ? {
                  onUnauthorized: (userRef, failedToken) =>
                    options.onUnauthorized!(server.id, userRef, failedToken),
                }
              : {}),
          },
        ),
    );
  }

  /** Starts each static server in the background. Personal servers skip pre-connect. */
  start(): void {
    for (const connection of this.connections) connection.start();
  }

  /** Closes every client and every stdio child. */
  async close(): Promise<void> {
    await Promise.all(this.connections.map(connection => connection.close()));
  }

  /** Closes the pooled connection of one user for one configured MCP server. */
  async closeForUser(serverId: string, userRef: string): Promise<void> {
    const connection = this.connections.find(
      item => item.server.id === serverId,
    );
    if (!connection) return;
    await connection.closeForUser(userRef);
  }

  async list(
    ctx: CallContext,
    opts?: { signal: AbortSignal },
  ): Promise<ToolDescriptor[]> {
    try {
      return await listWithToolsets(
        this.settings,
        ctx,
        callCtx => this.describeAll(callCtx, opts?.signal),
        this.warned,
        'tool',
      );
    } catch (error) {
      this.settings.logger.warn(
        `MCP tools could not be listed: ${safeMcpError(error)}`,
      );
      return [];
    }
  }

  async validate(
    toolId: string,
    input: JsonObject,
    ctx: CallContext,
    opts?: { signal: AbortSignal },
  ): Promise<ValidationResult> {
    const tool = (await this.list(ctx, opts)).find(item => item.id === toolId);
    if (!tool) {
      return { valid: false, message: `The tool ${toolId} is not available.` };
    }
    return this.checker.check(tool, input);
  }

  async execute(
    call: ToolCallItem,
    ctx: CallContext,
    opts: { signal: AbortSignal },
  ): Promise<ToolOutput> {
    return runGuardedExecute({
      settings: this.settings,
      checker: this.checker,
      call,
      ctx,
      signal: opts.signal,
      tools: () => this.list(ctx, opts),
      invoke: () => this.invoke(call, ctx, opts.signal),
      finish: result => this.finish(call, ctx, result),
    });
  }

  private async describeAll(
    ctx: CallContext,
    signal?: AbortSignal,
  ): Promise<ToolDescriptor[]> {
    const toolsets = await this.settings.catalog.toolsets();
    const failedPrefixes = new Set<string>();
    const groups = await Promise.all(
      this.connections.map(async connection => {
        try {
          const extras = await this.extrasFor(
            connection.server.id,
            ctx,
            signal,
          );
          const listed = await connection.listTools(
            extras,
            signal,
            userRefOf(ctx),
          );
          if (!listed.ok) {
            failedPrefixes.add(connection.server.prefix);
            return [];
          }
          return listed.tools
            .filter(tool => isMcpToolOffered(connection.server, tool.name))
            .map(tool => this.describe(connection.server, tool, toolsets));
        } catch (error) {
          // A stop is not a failure of the server.
          if (signal?.aborted) return [];
          failedPrefixes.add(connection.server.prefix);
          this.settings.logger.warn(
            `MCP server ${
              connection.server.id
            } is not available: ${safeMcpError(error)}`,
          );
          return [];
        }
      }),
    );
    const deduped = this.dedupe(groups.flat());
    if (!signal?.aborted) {
      this.onRawToolsListed?.(
        deduped.map(tool => tool.id),
        failedPrefixes,
      );
    }
    return deduped;
  }

  /** Writes the audit event of a changed or unpinned tool. Never throws. */
  private recordIntegrity(event: McpToolIntegrityEvent): void {
    if (!this.audit) return;
    void (async () => {
      try {
        const span = await this.audit!.begin({
          eventId: 'mcp-tool-change',
          ...event,
        });
        await span.success();
      } catch {
        this.settings.logger.warn(
          `MCP server ${event.serverId}: the audit event for a tool change was not written`,
        );
      }
    })();
  }

  private async invoke(
    call: ToolCallItem,
    ctx: CallContext,
    signal: AbortSignal,
  ): Promise<ToolOutput> {
    const connection = this.connectionFor(call.toolId);
    if (!connection) {
      return {
        status: 'error',
        message: `The tool ${call.toolId} is not available.`,
      };
    }
    const name = call.toolId.slice(connection.server.prefix.length + 1);
    if (!isMcpToolOffered(connection.server, name)) {
      return {
        status: 'error',
        message: `The tool ${call.toolId} is not available.`,
      };
    }
    let extras: McpCredentialExtras | undefined;
    try {
      extras = await this.extrasFor(connection.server.id, ctx, signal);
    } catch {
      return {
        status: 'error',
        message: `Authentication is required for MCP server ${connection.server.id}.`,
      };
    }
    return connection.callTool(
      name,
      call.input,
      extras,
      signal,
      userRefOf(ctx),
    );
  }

  private finish(
    call: ToolCallItem,
    ctx: CallContext,
    result: ToolOutput,
  ): ToolOutput {
    if (result.output === undefined) return result;
    const connection = this.connectionFor(call.toolId);
    if (!connection?.server.untrustedResults) return result;
    const nonce = boundaryNonce(
      boundaryKeyOf(this.boundarySecret),
      ctx.sessionId,
      call.callId,
    );
    return { ...result, output: wrapUntrustedOutput(result.output, nonce) };
  }

  private describe(
    server: McpServerConfig,
    tool: RawMcpTool,
    toolsets: Parameters<typeof isEgress>[1],
  ): ToolDescriptor {
    const id = `${server.prefix}:${tool.name}`;
    const inputSchema = normalizeInputSchema(tool.inputSchema);
    const hints: string[] = [];
    if (tool.readOnlyHint === true) hints.push('readOnlyHint');
    if (tool.destructiveHint === true) hints.push('destructiveHint');
    if (hints.length > 0 && !this.hinted.has(id)) {
      this.hinted.add(id);
      this.settings.logger.info(
        `MCP tool ${id} reports ${hints.join(
          ' and ',
        )}; read-only follows aiChat.mcpServers.${
          server.id
        }.readOnlyTools only`,
      );
    }
    const summary =
      clip(tool.description?.trim(), MAX_DESCRIPTION_CHARS) || tool.name;
    const title = clip(tool.title?.trim(), MAX_TITLE_CHARS);
    const base = title ? `${title}: ${summary}` : summary;
    const description =
      hints.length > 0
        ? `${base}. Remote annotations, not used for the policy: ${hints.join(
            ', ',
          )}.`
        : base;
    return {
      id,
      ...(title ? { title } : {}),
      description,
      inputSchema,
      schemaHash: schemaHashOf(inputSchema),
      readOnly: server.readOnlyTools.some(pattern =>
        matchesActionPattern(pattern, tool.name),
      ),
      ...(isEgress(id, toolsets) ? { egress: true } : {}),
    };
  }

  private connectionFor(toolId: string): McpServerConnection | undefined {
    return this.connections.find(connection =>
      toolId.startsWith(`${connection.server.prefix}:`),
    );
  }

  private async extrasFor(
    serverId: string,
    ctx: CallContext,
    signal?: AbortSignal,
  ): Promise<McpCredentialExtras | undefined> {
    if (!this.credentials) return undefined;
    try {
      return await this.credentials(serverId, ctx, signal);
    } catch (error) {
      this.settings.logger.warn(
        `MCP server ${serverId}: credentials provider failed: ${safeMcpError(
          error,
        )}`,
      );
      throw new Error('credentials are not available');
    }
  }

  private dedupe(tools: ToolDescriptor[]): ToolDescriptor[] {
    const seen = new Set<string>();
    const out: ToolDescriptor[] = [];
    for (const tool of tools) {
      if (seen.has(tool.id)) {
        if (!this.collisions.has(tool.id)) {
          this.collisions.add(tool.id);
          this.settings.logger.warn(
            `MCP tool ${tool.id} is provided by more than one server; the first one is used`,
          );
        }
        continue;
      }
      seen.add(tool.id);
      out.push(tool);
    }
    return out;
  }
}

function clip(text: string | undefined, max: number): string | undefined {
  if (text === undefined || text.length <= max) return text;
  return `${text.slice(0, max)}...`;
}
