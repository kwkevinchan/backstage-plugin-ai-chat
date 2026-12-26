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

import { Readable } from 'node:stream';
import type { LoggerService } from '@backstage/backend-plugin-api';
// The package export map points `require` at `dist/cjs/*` without adding an
// extension. Node's CJS loader (the backend dev server and the built package)
// only resolves those subpaths when the import ends in `.js`. TypeScript's
// bundler resolution still finds the declarations.
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type {
  FetchLike,
  Transport,
} from '@modelcontextprotocol/sdk/shared/transport.js';
import type {
  McpHttpTransport,
  McpServerConfig,
  McpStdioTransport,
} from '../../config/mcp';
import type { McpCredentialExtras } from './mcpCredentials';

/** Static header map or per-request header getter for Streamable HTTP. */
export type HttpHeadersSource =
  | Record<string, string>
  | (() => Record<string, string>);

export type HttpTransportOptions = {
  fetch?: FetchLike;
  authProvider?: OAuthClientProvider;
  /**
   * Optional reactive HTTP 401 handler (e.g. single-flight OAuth refresh).
   * Receives the `Authorization` header sent on the failed request and
   * returns refreshed headers for a single retry, or `undefined` to propagate
   * the original 401 response.
   */
  onUnauthorized?: (
    failedAuthorization: string | undefined,
  ) => Promise<Record<string, string> | undefined>;
};

export function streamableHttpTransport(
  transport: McpHttpTransport,
  headers: HttpHeadersSource,
  options?: HttpTransportOptions,
): Transport {
  const url = new URL(transport.url);
  if (typeof headers === 'function') {
    const baseFetch: FetchLike = options?.fetch ?? fetch;
    const targetOrigin = url.origin;
    const dynamicFetch: FetchLike = async (input, init) => {
      if (!isSameOrigin(input, targetOrigin)) {
        return baseFetch(input, init);
      }
      const merged = new Headers(init?.headers);
      for (const [name, value] of Object.entries(headers())) {
        if (
          options?.authProvider &&
          name.toLowerCase() === 'authorization' &&
          merged.has('authorization')
        ) {
          continue;
        }
        merged.set(name, value);
      }
      const response = await baseFetch(input, { ...init, headers: merged });
      if (response.status === 401 && options?.onUnauthorized) {
        const refreshed = await options.onUnauthorized(
          merged.get('authorization') ?? undefined,
        );
        if (refreshed) {
          await response.body?.cancel().catch(() => {});
          const retryHeaders = new Headers(init?.headers);
          for (const [name, value] of Object.entries(refreshed)) {
            retryHeaders.set(name, value);
          }
          return baseFetch(input, { ...init, headers: retryHeaders });
        }
      }
      return response;
    };
    return new StreamableHTTPClientTransport(url, {
      fetch: dynamicFetch,
      ...(options?.authProvider ? { authProvider: options.authProvider } : {}),
    });
  }
  return new StreamableHTTPClientTransport(url, {
    requestInit: { headers },
    ...(options?.fetch ? { fetch: options.fetch } : {}),
    ...(options?.authProvider ? { authProvider: options.authProvider } : {}),
  });
}

export function sseTransport(
  transport: McpHttpTransport,
  headers: Record<string, string>,
  options?: HttpTransportOptions,
): Transport {
  return new SSEClientTransport(new URL(transport.url), {
    requestInit: { headers },
    ...(options?.fetch ? { fetch: options.fetch } : {}),
    ...(options?.authProvider ? { authProvider: options.authProvider } : {}),
  });
}

export function stdioTransport(
  config: McpStdioTransport,
  env: Record<string, string>,
): Transport {
  const transport = new StdioClientTransport({
    command: config.command,
    args: [...config.args],
    env,
    stderr: 'pipe',
  });
  // Drain stderr. Logging it could copy a secret the child printed.
  if (transport.stderr instanceof Readable) transport.stderr.resume();
  return transport;
}

/** The configured headers, and the ones of the call over them (case-insensitive). */
export function httpHeaders(
  server: McpServerConfig,
  transport: McpHttpTransport,
  extras: McpCredentialExtras | undefined,
  logger: LoggerService,
): Record<string, string> {
  const headers: Record<string, string> = { ...transport.headers };
  for (const [name, value] of Object.entries(extras?.headers ?? {})) {
    if (/[\r\n\0]/.test(name) || /[\r\n\0]/.test(value)) {
      logger.warn(
        `MCP server ${server.id}: ignored a header with a line break`,
      );
      continue;
    }
    const lower = name.toLowerCase();
    for (const existing of Object.keys(headers)) {
      if (existing.toLowerCase() === lower && existing !== name) {
        delete headers[existing];
      }
    }
    headers[name] = value;
  }
  return headers;
}

/** The configured environment of the child process, and the one of the call over it. */
export function stdioEnvironment(
  server: McpServerConfig,
  transport: McpStdioTransport,
  extras: McpCredentialExtras | undefined,
  logger: LoggerService,
): Record<string, string> {
  const env: Record<string, string> = { ...transport.env };
  for (const [name, value] of Object.entries(extras?.env ?? {})) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || value.includes('\0')) {
      logger.warn(`MCP server ${server.id}: ignored an environment variable`);
      continue;
    }
    env[name] = value;
  }
  return env;
}

function isSameOrigin(
  input: Parameters<FetchLike>[0],
  targetOrigin: string,
): boolean {
  const raw = typeof input === 'string' ? input : input.href;
  try {
    return new URL(raw).origin === targetOrigin;
  } catch {
    return false;
  }
}
