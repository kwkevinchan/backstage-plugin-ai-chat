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
  DiscoveryService,
  LoggerService,
} from '@backstage/backend-plugin-api';
import express, {
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import {
  type ActionAttributesResolver,
  type ActionLookupResult,
  classifyActionAttributes,
  HttpActionAttributesResolver,
} from './actionAttributes';
import type { ActionScopeCategory, ActionScopeGatewayConfig } from './config';
import { inspectAuthorizationHeader } from './tokenInspection';

const INVOKE_PATH_RE =
  /^\/api\/([^/]+)\/\.backstage\/actions\/v[12]\/actions\/([^/]+)\/invoke\/?$/i;

/**
 * Options for {@link createActionScopeGatewayMiddleware}.
 *
 * @public
 */
export interface ActionScopeGatewayMiddlewareOptions {
  config: ActionScopeGatewayConfig;
  logger: LoggerService;
  /**
   * Backstage discovery service used to resolve plugin base URLs for
   * `/.backstage/actions/v1/actions` metadata lookups (required unless
   * `actionAttributesResolver` is provided).
   */
  discovery?: DiscoveryService;
  /** Optional custom resolver for testing or custom deployments. */
  actionAttributesResolver?: ActionAttributesResolver;
}

function sendForbidden(res: Response, message: string): void {
  res.status(403).json({
    error: {
      name: 'NotAllowedError',
      message,
    },
  });
}

function isMcpPath(path: string, mcpPathPrefix: string): boolean {
  const lowerPath = path.toLowerCase();
  const lowerPrefix = mcpPathPrefix.toLowerCase();
  return lowerPath === lowerPrefix || lowerPath.startsWith(`${lowerPrefix}/`);
}

function extractMcpToolCallNames(body: unknown): string[] {
  const messages = Array.isArray(body) ? body : [body];
  const toolNames: string[] = [];
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    const rec = msg as Record<string, unknown>;
    if (rec.method !== 'tools/call') continue;
    const params = rec.params;
    if (params && typeof params === 'object') {
      const name = (params as Record<string, unknown>).name;
      if (typeof name === 'string') {
        toolNames.push(name);
      } else {
        toolNames.push('');
      }
    } else {
      toolNames.push('');
    }
  }
  return toolNames;
}

function hasRequiredScope(
  tokenScopes: Set<string>,
  requiredScopes: string[],
): boolean {
  if (requiredScopes.length === 0) {
    return false;
  }
  return requiredScopes.some(scope => tokenScopes.has(scope));
}

function checkLookupAgainstScopes(
  lookup: ActionLookupResult,
  targetLabel: string,
  tokenScopes: Set<string>,
  config: ActionScopeGatewayConfig,
):
  | { allow: true }
  | { allow: false; message: string; category?: ActionScopeCategory } {
  if (lookup.status === 'unauthenticated') {
    // Let downstream Backstage httpAuth return the standard 401 response.
    return { allow: true };
  }
  if (lookup.status === 'error') {
    return {
      allow: false,
      message: `Unable to verify action attributes for "${targetLabel}": ${lookup.message}`,
    };
  }
  if (lookup.status === 'not-found') {
    // Unknown action: fail closed for scoped tokens rather than assuming readOnly.
    return {
      allow: false,
      message: `Action "${targetLabel}" was not found or its attributes could not be verified`,
    };
  }

  const category = classifyActionAttributes(lookup.attributes);
  const override = config.actionScopes?.[lookup.actionId];
  const required = override ?? config.scopes[category];
  if (hasRequiredScope(tokenScopes, required)) {
    return { allow: true };
  }
  const requiredText =
    required.length > 0
      ? required.join(' or ')
      : `<none configured for ${category}>`;
  return {
    allow: false,
    category,
    message: `Scope ${requiredText} is required for ${category} action "${lookup.actionId}"`,
  };
}

function parseJsonIfNeeded(
  jsonParser: RequestHandler,
  req: Request,
  res: Response,
): Promise<void> {
  if (req.body !== undefined) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    jsonParser(req, res, (err?: unknown) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

/** Matches a tool name or action id against a list of denied action ids. */
function deniedMatcher(
  actionIds: readonly string[] | undefined,
): (candidate: string) => boolean {
  const denied = new Set<string>();
  for (const id of actionIds ?? []) {
    const lower = id.trim().toLowerCase();
    if (!lower) continue;
    denied.add(lower);
    denied.add(lower.replace(/:/g, '.'));
  }
  return candidate => {
    const lower = candidate.trim().toLowerCase();
    if (!lower) return false;
    return denied.has(lower) || denied.has(lower.replace(/:/g, '.'));
  };
}

/**
 * Creates the root HTTP router Express middleware that enforces OAuth2 scopes
 * on delegated Backstage user tokens across both:
 *
 * - Direct Actions Invoke APIs (`POST /api/<pluginId>/.backstage/actions/v1|v2/actions/:actionId/invoke`)
 * - MCP Actions (`POST /api/mcp-actions/...` JSON-RPC `tools/call`)
 *
 * Service-to-service tokens (`vnd.backstage.plugin`, static `externalAccess`),
 * interactive browser user tokens (no configured action scope and no
 * `delegated: true`), and non-invoke endpoints pass through untouched.
 *
 * @public
 */
export function createActionScopeGatewayMiddleware(
  options: ActionScopeGatewayMiddlewareOptions,
): RequestHandler {
  const { config, logger } = options;
  if (!options.actionAttributesResolver && !options.discovery) {
    throw new Error(
      'createActionScopeGatewayMiddleware requires either discovery or actionAttributesResolver',
    );
  }
  const resolver =
    options.actionAttributesResolver ??
    new HttpActionAttributesResolver({
      discovery: options.discovery!,
      cacheTtlMs: config.actionCacheTtlMs,
      pluginSources: config.pluginSources,
    });
  const configuredScopes = new Set<string>([
    ...config.scopes.read,
    ...config.scopes.write,
    ...config.scopes.destructive,
    ...Object.values(config.actionScopes ?? {}).flat(),
  ]);
  const isMcpDenied = deniedMatcher(config.mcpDeniedActions);
  const isDelegatedMcpDenied = deniedMatcher(config.delegatedMcpDeniedActions);
  const jsonParser = express.json();

  return (req, res, next) => {
    if (!config.enabled || req.method.toUpperCase() !== 'POST') {
      next();
      return;
    }

    const reqPath = req.path;
    const invokeMatch = INVOKE_PATH_RE.exec(reqPath);
    const mcpMatch = !invokeMatch && isMcpPath(reqPath, config.mcpPathPrefix);
    if (!invokeMatch && !mcpMatch) {
      next();
      return;
    }

    const authHeader = req.header('authorization');
    const token = inspectAuthorizationHeader(authHeader, configuredScopes);
    if (!mcpMatch && token.kind === 'pass-through') {
      next();
      return;
    }

    const handleAsync = async () => {
      if (mcpMatch) {
        try {
          await parseJsonIfNeeded(jsonParser, req, res);
        } catch {
          // Malformed JSON body: let downstream mcp-actions handle standard error response.
          next();
          return;
        }
        const toolNames = extractMcpToolCallNames(req.body);
        if (toolNames.length === 0) {
          // Non-tools/call MCP requests (initialize, tools/list, notifications) pass through.
          next();
          return;
        }

        for (const toolName of toolNames) {
          if (isMcpDenied(toolName)) {
            logger.warn(
              `Action scope gateway denied MCP tools/call "${toolName}" because it is blocked on MCP`,
            );
            sendForbidden(res, `Action "${toolName}" is not allowed via MCP`);
            return;
          }
        }

        if (token.kind === 'pass-through') {
          next();
          return;
        }

        const delegatedDenied = toolNames.find(isDelegatedMcpDenied);
        if (delegatedDenied !== undefined) {
          logger.warn(
            `Action scope gateway denied MCP tools/call "${delegatedDenied}" because it is blocked on MCP for delegated tokens`,
          );
          sendForbidden(
            res,
            `Action "${delegatedDenied}" is not allowed via MCP for a delegated token`,
          );
          return;
        }

        if (token.kind === 'delegated-without-scope') {
          if (config.enforceDelegatedScope) {
            logger.warn(
              `Blocking delegated MCP tools/call without action scope (sub=${
                token.sub ?? 'unknown'
              }, tools=${toolNames.join(',')})`,
            );
            sendForbidden(
              res,
              'Delegated token is missing a configured action scope claim and actionScopeGateway.enforceDelegatedScope is enabled',
            );
            return;
          }
          logger.warn(
            `Allowing delegated MCP tools/call without action scope because actionScopeGateway.enforceDelegatedScope is false (sub=${
              token.sub ?? 'unknown'
            }, tools=${toolNames.join(',')})`,
          );
          next();
          return;
        }

        for (const toolName of toolNames) {
          const lookup = await resolver.resolveMcpTool({
            toolName,
            authorizationHeader: authHeader!,
          });
          if (
            lookup.status === 'found' &&
            (isMcpDenied(lookup.actionId) ||
              isDelegatedMcpDenied(lookup.actionId))
          ) {
            logger.warn(
              `Action scope gateway denied MCP tools/call "${toolName}" (${lookup.actionId}) because it is blocked on MCP`,
            );
            sendForbidden(
              res,
              `Action "${lookup.actionId}" is not allowed via MCP`,
            );
            return;
          }
          const decision = checkLookupAgainstScopes(
            lookup,
            toolName || '<empty>',
            token.scopes,
            config,
          );
          if (!decision.allow) {
            logger.warn(
              `Action scope gateway denied MCP tools/call "${toolName}" for ${
                token.sub ?? 'unknown'
              }: ${decision.message}`,
            );
            sendForbidden(res, decision.message);
            return;
          }
        }

        next();
        return;
      }

      // Direct invoke API: POST /api/<pluginId>/.backstage/actions/v1|v2/actions/:actionId/invoke
      const pluginId = decodeURIComponent(invokeMatch![1]);
      const actionId = decodeURIComponent(invokeMatch![2]);

      if (token.kind === 'pass-through') {
        next();
        return;
      }

      if (token.kind === 'delegated-without-scope') {
        if (config.enforceDelegatedScope) {
          logger.warn(
            `Blocking delegated action invoke without action scope (sub=${
              token.sub ?? 'unknown'
            }, actionId=${actionId})`,
          );
          sendForbidden(
            res,
            'Delegated token is missing a configured action scope claim and actionScopeGateway.enforceDelegatedScope is enabled',
          );
          return;
        }
        logger.warn(
          `Allowing delegated action invoke without action scope because actionScopeGateway.enforceDelegatedScope is false (sub=${
            token.sub ?? 'unknown'
          }, actionId=${actionId})`,
        );
        next();
        return;
      }

      const lookup = await resolver.resolveInvokeAction({
        pluginId,
        actionId,
        authorizationHeader: authHeader!,
      });
      const decision = checkLookupAgainstScopes(
        lookup,
        actionId,
        token.scopes,
        config,
      );
      if (!decision.allow) {
        logger.warn(
          `Action scope gateway denied invoke "${actionId}" for ${
            token.sub ?? 'unknown'
          }: ${decision.message}`,
        );
        sendForbidden(res, decision.message);
        return;
      }

      next();
    };

    handleAsync().catch(next);
  };
}
