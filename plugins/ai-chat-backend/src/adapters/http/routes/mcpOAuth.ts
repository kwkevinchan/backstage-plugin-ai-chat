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

import type { Router } from 'express';
import type { McpOAuthController } from '../controllers/mcpOAuth';
import { toHttpError } from '../errorMapping';
import type { BrowserSignIn, RouteWrappers } from './types';

/** Personal MCP OAuth 2.1 server status, authorization start, callback, and disconnect routes. */
export function addMcpOAuthRoutes(
  router: Router,
  { route }: RouteWrappers,
  mcpOAuth: McpOAuthController,
  browser?: BrowserSignIn,
): void {
  router.get(
    '/mcp/servers',
    route(async (user, _req, res) => {
      res.json(await mcpOAuth.listServers(user));
    }),
  );

  router.post(
    '/mcp/servers/:serverId/oauth/start',
    route(async (user, req, res) => {
      await browser?.remember(res);
      res.json(await mcpOAuth.startOAuth(user, req.params.serverId, req.body));
    }),
  );

  router.get('/mcp/oauth/callback', async (req, res) => {
    try {
      const result = await mcpOAuth.completeCallback(
        {
          state: req.query.state,
          code: req.query.code,
          iss: req.query.iss,
          error: req.query.error,
        },
        await browser?.userRef(req),
      );
      res.redirect(302, result.redirectUrl);
    } catch (error) {
      throw toHttpError(error);
    }
  });

  router.delete(
    '/mcp/servers/:serverId/oauth',
    route(async (user, req, res) => {
      await mcpOAuth.disconnect(user, req.params.serverId);
      res.status(204).end();
    }),
  );
}
