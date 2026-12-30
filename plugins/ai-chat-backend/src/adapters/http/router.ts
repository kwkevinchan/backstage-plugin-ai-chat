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

import express from 'express';
import Router from 'express-promise-router';
import type { Logger } from '../../application/ports';
import {
  AsyncTaskPollLimited,
  BackendBusy,
  DelegatedApprovalForbidden,
  ShuttingDown,
  type Principal,
} from '../../domain';
import type { ChatInputConfig } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  AttachmentsController,
  type AttachmentUseCases,
} from './controllers/attachments';
import {
  ExpiredSessionsController,
  type ExpiredSessionUseCases,
} from './controllers/expiredSessions';
import { QueueController, type QueueUseCases } from './controllers/queue';
import { RunsController, type RunUseCases } from './controllers/runs';
import { SharesController, type ShareUseCases } from './controllers/shares';
import {
  SessionsController,
  type SessionUseCases,
} from './controllers/sessions';
import {
  AsyncTasksController,
  type AsyncTaskUseCases,
} from './controllers/asyncTasks';
import {
  BackgroundTasksController,
  type BackgroundTaskUseCases,
} from './controllers/backgroundTasks';
import {
  DelegationsController,
  type DelegationUseCases,
} from './controllers/delegations';
import {
  McpOAuthController,
  type McpOAuthControllerService,
} from './controllers/mcpOAuth';
import { toHttpError } from './errorMapping';
import { addAsyncTaskRoutes } from './routes/asyncTasks';
import { addAttachmentRoutes } from './routes/attachments';
import { addBackgroundTaskRoutes } from './routes/backgroundTasks';
import { addDelegationRoutes } from './routes/delegations';
import { addExpiredSessionRoutes } from './routes/expiredSessions';
import { addInputOptionRoutes } from './routes/inputOptions';
import { addMcpOAuthRoutes } from './routes/mcpOAuth';
import { addQueueRoutes } from './routes/queue';
import { addRunRoutes, addStreamRoute } from './routes/runs';
import { addSessionRoutes } from './routes/sessions';
import { addShareRoutes } from './routes/shares';
import type { BrowserSignIn, RouteHandler } from './routes/types';
import {
  dispatchAuth,
  readIdpToken,
  type DispatchTrigger,
} from '../tokenExchange/context';

/**
 * The largest JSON body a route reads. The longest message the schemas allow
 * is 8000 characters with 5 text references of 4000 characters each; in a
 * language whose characters take 3 bytes in UTF-8, such as Chinese, that is
 * (8000 + 5 * 4000) * 3 = 84,000 bytes before the titles, the links, the page
 * and the JSON around them. 256 KB holds all of that with room to spare, and
 * a body over it is refused with 413 before it is parsed.
 */
const JSON_BODY_LIMIT = '256kb';

export type RouterOptions = {
  /** The signed-in user of the request. Refuses a request that has none. */
  principal(req: express.Request): Promise<Principal>;
  useCases: SessionUseCases &
    RunUseCases &
    QueueUseCases &
    AttachmentUseCases &
    ShareUseCases &
    ExpiredSessionUseCases &
    AsyncTaskUseCases &
    BackgroundTaskUseCases &
    DelegationUseCases;
  /** Optional MCP OAuth 2.1 coordinator for `/mcp/*` endpoints. */
  mcpOAuth?: McpOAuthControllerService;
  /**
   * Ties an OAuth callback to the browser that started the sign-in. Without
   * it every MCP OAuth callback is refused.
   */
  browserSignIn?: BrowserSignIn;
  /** The answer of `GET /input-config`. */
  inputConfig: ChatInputConfig;
  logger: Logger;
  /** The time between the comment lines that keep an idle stream open; 15 seconds by default. */
  keepAliveMs?: number;
};

/**
 * How long a backend that shuts down asks the client to wait. The load
 * balancer takes it out of the rotation soon; the same request sent again
 * then reaches a backend that is up.
 */
const SHUTTING_DOWN_RETRY_AFTER_SECONDS = 1;

/** The methods of the routes that change nothing. */
const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * `Retry-After` of a refusal of a full backend or of one that shuts down. A
 * frontend on another origin reads the header only when the response exposes
 * it.
 */
function retryAfter(res: express.Response, seconds: number): void {
  res.setHeader('Retry-After', String(seconds));
  const exposed = res.getHeader('Access-Control-Expose-Headers');
  res.setHeader(
    'Access-Control-Expose-Headers',
    exposed ? `${exposed}, Retry-After` : 'Retry-After',
  );
}

/**
 * The routes of the plugin (architecture, "HTTP"). A route reads the user,
 * calls its controller and answers; the error of a use case becomes the
 * error of Backstage that the backend answers with (`toHttpError`).
 */
export function createRouter(options: RouterOptions): express.Router {
  const { principal, useCases, mcpOAuth, logger, keepAliveMs, inputConfig } =
    options;
  const sessions = new SessionsController(useCases);
  const asyncTasks = new AsyncTasksController(useCases);
  const backgroundTasks = new BackgroundTasksController(useCases);
  const runs = new RunsController(useCases, logger, keepAliveMs);
  const queue = new QueueController(useCases);
  const attachments = new AttachmentsController(useCases);
  const shares = new SharesController(useCases);
  const expired = new ExpiredSessionsController(useCases);
  const delegations = new DelegationsController(useCases);
  const mcpOAuthController = new McpOAuthController(mcpOAuth);
  const router = Router();
  router.use(express.json({ limit: JSON_BODY_LIMIT }));

  /** Gives a route the principal and turns the errors of the use cases. */
  const route =
    (handler: RouteHandler) =>
    async (req: express.Request, res: express.Response) => {
      const user = await principal(req);
      try {
        // A delegated credential reads only. A new route that changes
        // something is refused to it without more code.
        if (user.delegated && !READ_METHODS.has(req.method)) {
          throw new DelegatedApprovalForbidden();
        }
        await handler(user, req, res);
      } catch (error) {
        // After the first byte the response is a stream and cannot change.
        if (res.headersSent) throw error;
        if (error instanceof BackendBusy)
          retryAfter(res, error.retryAfterSeconds);
        if (error instanceof ShuttingDown) {
          retryAfter(res, SHUTTING_DOWN_RETRY_AFTER_SECONDS);
        }
        if (error instanceof AsyncTaskPollLimited) {
          retryAfter(res, error.retryAfterSeconds);
        }
        throw toHttpError(error);
      }
    };

  /**
   * Keeps the identity-provider token of this request in memory for the run
   * the request starts or carries on. The token is not stored.
   */
  const withDispatch = (trigger: DispatchTrigger, handler: RouteHandler) =>
    route(async (user, req, res) => {
      const idpToken = readIdpToken(req, logger);
      await dispatchAuth.run({ idpToken, trigger }, () =>
        handler(user, req, res),
      );
    });

  // The first route that matches answers, so the order matters.
  const wrappers = { route, withDispatch };
  addSessionRoutes(router, wrappers, sessions);
  addAsyncTaskRoutes(router, wrappers, asyncTasks);
  addBackgroundTaskRoutes(router, wrappers, backgroundTasks);
  addShareRoutes(router, wrappers, shares);
  addExpiredSessionRoutes(router, wrappers, expired);
  addInputOptionRoutes(router, wrappers, sessions, inputConfig);
  addAttachmentRoutes(router, wrappers, attachments);
  addRunRoutes(router, wrappers, runs);
  addQueueRoutes(router, wrappers, queue, runs);
  addStreamRoute(router, wrappers, runs);
  addDelegationRoutes(router, wrappers, delegations);
  addMcpOAuthRoutes(
    router,
    wrappers,
    mcpOAuthController,
    options.browserSignIn,
  );

  return router;
}
