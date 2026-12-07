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

import type { Config } from '@backstage/config';
import { InputError } from '@backstage/errors';
import { matchesActionPattern } from './domain/toolset';

/** Same shape as a toolset id: a letter, then letters, digits, `-` and `_`. */
const SERVER_ID = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/i;
const MAX_ID_LENGTH = 64;
const MAX_PATTERN_LENGTH = 256;
const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * One configured MCP server. `allowTools` omitted means every remote tool
 * that is not denied. An empty `allowTools` offers nothing.
 */
export type McpServerConfig = {
  id: string;
  transport: McpHttpTransport | McpStdioTransport;
  timeoutMs: number;
  /** Tool id is `<prefix>:<remote name>`. */
  prefix: string;
  allowTools?: readonly string[];
  denyTools: readonly string[];
  readOnlyTools: readonly string[];
  /** Wrap tool output before it is stored. Default true. */
  untrustedResults: boolean;
  /**
   * Pinned SHA-256 (lowercase hex) of the definition of each remote tool, by
   * remote name. When set, only a pinned tool whose definition matches is
   * offered. An empty map offers nothing.
   */
  toolHashes?: ReadonlyMap<string, string>;
  /**
   * What happens when a tool's description or input schema differs from the
   * first one seen (no `toolHashes`): `block` stops offering it, `warn` logs
   * and accepts the new definition. Default `block`.
   */
  onToolChange: 'block' | 'warn';
};

/** True when the allow and deny lists of the server offer the remote tool. */
export function isMcpToolOffered(
  server: McpServerConfig,
  name: string,
): boolean {
  if (server.denyTools.some(pattern => matchesActionPattern(pattern, name))) {
    return false;
  }
  if (server.allowTools === undefined) return true;
  return server.allowTools.some(pattern => matchesActionPattern(pattern, name));
}

export type McpHttpTransport = {
  kind: 'http';
  url: string;
  headers: Readonly<Record<string, string>>;
};

export type McpStdioTransport = {
  kind: 'stdio';
  command: string;
  args: readonly string[];
  env: Readonly<Record<string, string>>;
};

export type McpConfig = {
  /** Absent when `aiChat.mcp.boundarySecret` is not set. */
  boundarySecret?: string;
  servers: readonly McpServerConfig[];
};

/** Reads `aiChat.mcp` and `aiChat.mcpServers`. An empty block is no servers. */
export function readMcpConfig(root: Config): McpConfig {
  const aiChat = root.getOptionalConfig('aiChat');
  if (!aiChat) return { servers: [] };
  const boundarySecret = readBoundary(aiChat);
  const block = aiChat.getOptionalConfig('mcpServers');
  if (!block) return { boundarySecret, servers: [] };
  const servers = block.keys().map(id => readServer(block.getConfig(id), id));
  assertUniquePrefixes(servers);
  return { boundarySecret, servers };
}

function readBoundary(aiChat: Config): string | undefined {
  const mcp = aiChat.getOptionalConfig('mcp');
  if (!mcp) return undefined;
  // An empty value is the same as omitting the secret. The config reader
  // rejects an empty string from getOptionalString, so read the raw value.
  const secret = readRawString(
    mcp,
    'boundarySecret',
    'aiChat.mcp.boundarySecret',
  );
  if (!secret) return undefined;
  if (secret.includes('\0')) {
    throw new InputError(
      'aiChat.mcp.boundarySecret must not contain a NUL character',
    );
  }
  return secret;
}

function readServer(server: Config, id: string): McpServerConfig {
  const path = `aiChat.mcpServers.${showId(id)}`;
  if (!SERVER_ID.test(id) || id.length > MAX_ID_LENGTH) {
    throw new InputError(
      `${path} has an id that must start with a letter and contain only letters, digits, "-" and "_"`,
    );
  }
  const url = server.getOptionalString('url');
  const command = server.getOptionalString('command');
  if (url !== undefined && command !== undefined) {
    throw new InputError(`${path} must set url or command, not both`);
  }
  if (url === undefined && command === undefined) {
    throw new InputError(`${path} must set url or command`);
  }
  const prefix = server.getOptionalString('prefix') ?? id;
  if (!SERVER_ID.test(prefix) || prefix.length > MAX_ID_LENGTH) {
    throw new InputError(
      `${path}.prefix must start with a letter and contain only letters, digits, "-" and "_"`,
    );
  }
  const allowTools = readPatterns(server, 'allowTools', path);
  const toolHashes = readToolHashes(server, path);
  return {
    id,
    transport:
      url !== undefined
        ? readHttp(server, url, path)
        : readStdio(server, command ?? '', path),
    timeoutMs: readTimeout(server, path),
    prefix,
    ...(allowTools !== undefined ? { allowTools } : {}),
    denyTools: readPatterns(server, 'denyTools', path) ?? [],
    readOnlyTools: readPatterns(server, 'readOnlyTools', path) ?? [],
    untrustedResults: server.getOptionalBoolean('untrustedResults') ?? true,
    ...(toolHashes !== undefined ? { toolHashes } : {}),
    onToolChange: readOnToolChange(server, path),
  };
}

const TOOL_HASH = /^(?:sha256:)?([0-9a-f]{64})$/i;

/** Reads `toolHashes`: remote tool name to a SHA-256, with or without `sha256:`. */
function readToolHashes(
  server: Config,
  path: string,
): ReadonlyMap<string, string> | undefined {
  const raw = server.getOptional('toolHashes');
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new InputError(
      `${path}.toolHashes must map tool names to SHA-256 hashes`,
    );
  }
  const hashes = new Map<string, string>();
  for (const [name, value] of Object.entries(raw)) {
    if (
      name.length === 0 ||
      name.length > MAX_PATTERN_LENGTH ||
      hasControlCharacter(name)
    ) {
      throw new InputError(`${path}.toolHashes has an invalid tool name`);
    }
    const match = typeof value === 'string' ? TOOL_HASH.exec(value) : null;
    if (!match) {
      throw new InputError(
        `${path}.toolHashes.${showId(
          name,
        )} must be a SHA-256 as 64 hex digits, optionally after "sha256:"`,
      );
    }
    hashes.set(name, match[1].toLowerCase());
  }
  return hashes;
}

function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function readOnToolChange(server: Config, path: string): 'block' | 'warn' {
  const value = server.getOptionalString('onToolChange');
  if (value === undefined) return 'block';
  if (value !== 'block' && value !== 'warn') {
    throw new InputError(`${path}.onToolChange must be "block" or "warn"`);
  }
  return value;
}

function readHttp(server: Config, url: string, path: string): McpHttpTransport {
  if (
    server.getOptional('args') !== undefined ||
    server.getOptional('env') !== undefined
  ) {
    throw new InputError(`${path} must not set args or env on an HTTP server`);
  }
  if (url.includes('\0') || /[\r\n]/.test(url)) {
    throw new InputError(`${path}.url must not contain a line break or a NUL`);
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new InputError(`${path}.url is not a valid URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new InputError(`${path}.url must use http or https`);
  }
  const headers = server.getOptionalConfig('headers');
  return {
    kind: 'http',
    url,
    headers: headers ? readHeaders(headers, `${path}.headers`) : {},
  };
}

function readStdio(
  server: Config,
  command: string,
  path: string,
): McpStdioTransport {
  if (server.getOptional('headers') !== undefined) {
    throw new InputError(`${path} must not set headers on a stdio server`);
  }
  if (command.trim().length === 0 || command.includes('\0')) {
    throw new InputError(
      `${path}.command must be a non-empty command without a NUL character`,
    );
  }
  const args = server.getOptionalStringArray('args') ?? [];
  for (const arg of args) {
    if (arg.includes('\0')) {
      throw new InputError(`${path}.args must not contain a NUL character`);
    }
  }
  const env = server.getOptionalConfig('env');
  return {
    kind: 'stdio',
    command,
    args,
    env: env ? readEnv(env, `${path}.env`) : {},
  };
}

function readHeaders(block: Config, path: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const key of block.keys()) {
    const value = block.getString(key);
    if (/[\r\n\0]/.test(key) || /[\r\n\0]/.test(value)) {
      throw new InputError(`${path} has a header with a line break`);
    }
    headers[key] = value;
  }
  return headers;
}

function readEnv(block: Config, path: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of block.keys()) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new InputError(
        `${path}.${showId(key)} is not a valid environment variable name`,
      );
    }
    const value = block.getString(key);
    if (value.includes('\0')) {
      throw new InputError(`${path}.${key} must not contain a NUL character`);
    }
    env[key] = value;
  }
  return env;
}

function readPatterns(
  server: Config,
  key: string,
  path: string,
): string[] | undefined {
  const raw = server.getOptional(key);
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new InputError(`${path}.${key} must be a list of patterns`);
  }
  const values: string[] = [];
  for (const pattern of raw) {
    if (
      typeof pattern !== 'string' ||
      pattern.length === 0 ||
      pattern.length > MAX_PATTERN_LENGTH ||
      pattern.includes('\0') ||
      /[\r\n]/.test(pattern)
    ) {
      throw new InputError(`${path}.${key} has an empty or invalid pattern`);
    }
    values.push(pattern);
  }
  return values;
}

/** Reads a string without the config reader's rejection of an empty string. */
function readRawString(
  config: Config,
  key: string,
  path: string,
): string | undefined {
  const value = config.getOptional(key);
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new InputError(`${path} must be a string`);
  }
  return value;
}

function readTimeout(server: Config, path: string): number {
  const value = server.getOptionalNumber('timeoutSeconds');
  if (value === undefined) return DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(value) || value < 1 || value > 600) {
    throw new InputError(
      `${path}.timeoutSeconds must be an integer from 1 to 600`,
    );
  }
  return value * 1000;
}

function assertUniquePrefixes(servers: readonly McpServerConfig[]): void {
  const seen = new Map<string, string>();
  for (const server of servers) {
    const previous = seen.get(server.prefix);
    if (previous) {
      throw new InputError(
        `aiChat.mcpServers.${server.id}.prefix duplicates ${previous}`,
      );
    }
    seen.set(server.prefix, server.id);
  }
}

function showId(id: string): string {
  const clean = id.replace(/[\r\n\0]/g, '').slice(0, MAX_ID_LENGTH);
  return clean.length > 0 ? clean : '(empty)';
}
