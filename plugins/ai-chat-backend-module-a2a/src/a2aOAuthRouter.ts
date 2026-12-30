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
import type { HttpAuthService } from '@backstage/backend-plugin-api';
import {
  AuthenticationError,
  InputError,
  NotAllowedError,
} from '@backstage/errors';
import { isDelegatedRequest } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { assertValidTargetId, type A2AOAuthManager } from './A2AOAuthManager';

type A2AOAuthRouterDeps = {
  httpAuth: HttpAuthService;
  manager: A2AOAuthManager;
  /** True when `auth.omitIdentityTokenOwnershipClaim` is explicitly false. */
  requireOwnershipClaim?: boolean;
};

async function requireUserRef(
  { httpAuth, requireOwnershipClaim }: A2AOAuthRouterDeps,
  req: express.Request,
): Promise<string> {
  const credentials = await httpAuth.credentials(req, {
    allow: ['user'],
  });
  const principal = credentials.principal as {
    type?: string;
    userEntityRef?: string;
  };
  if (principal.type !== 'user' || !principal.userEntityRef) {
    throw new NotAllowedError(
      'A2A OAuth routes require signed-in user credentials',
    );
  }
  // A delegated credential reads only, as on the routes of the plugin.
  if (
    req.method !== 'GET' &&
    isDelegatedRequest(req, credentials, { requireOwnershipClaim })
  ) {
    throw Object.assign(
      new NotAllowedError(
        'Delegated credentials cannot change data, confirm plans or approve actions',
      ),
      { name: 'DelegatedApprovalForbidden', statusCode: 403 },
    );
  }
  return principal.userEntityRef;
}

/** The user of the cookie of the browser; the redirect carries no token. */
async function browserUserRef(
  httpAuth: HttpAuthService,
  req: express.Request,
): Promise<string | undefined> {
  try {
    const credentials = await httpAuth.credentials(req, {
      allow: ['user'],
      allowLimitedAccess: true,
    });
    return credentials.principal.userEntityRef;
  } catch {
    return undefined;
  }
}

function readOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new InputError(`${field} must be a string`);
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Mounts the per-user A2A OAuth 2.1 HTTP routes under `/api/ai-chat`:
 * - `GET /a2a/targets`
 * - `POST /a2a/targets/:targetId/oauth/start`
 * - `GET /a2a/oauth/callback` (no token; validated by single-use PKCE state,
 *   `iss` and the user cookie that the start of the flow set)
 * - `DELETE /a2a/targets/:targetId/oauth`
 */
export function createA2AOAuthRouter(deps: A2AOAuthRouterDeps): express.Router {
  const router = express.Router();
  router.use('/a2a', express.json({ limit: '16kb' }));

  router.get('/a2a/targets', async (req, res, next) => {
    try {
      const userRef = await requireUserRef(deps, req);
      const targets = await deps.manager.listTargets(userRef);
      res.status(200).json({ targets });
    } catch (error) {
      next(error);
    }
  });

  router.post('/a2a/targets/:targetId/oauth/start', async (req, res, next) => {
    try {
      const userRef = await requireUserRef(deps, req);
      const targetId = assertValidTargetId(req.params.targetId);
      const body =
        req.body && typeof req.body === 'object' && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : {};
      const redirectAfter = readOptionalString(
        body.redirectAfter,
        'redirectAfter',
      );
      const sessionId = readOptionalString(body.sessionId, 'sessionId');
      const externalTaskId = readOptionalString(
        body.externalTaskId,
        'externalTaskId',
      );
      await deps.httpAuth.issueUserCookie(res);
      const result = await deps.manager.startAuthorization(targetId, userRef, {
        ...(redirectAfter ? { redirectAfter } : {}),
        ...(sessionId ? { sessionId } : {}),
        ...(externalTaskId ? { externalTaskId } : {}),
      });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get('/a2a/oauth/callback', async (req, res, next) => {
    try {
      const query = req.query as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
      const result = await deps.manager.handleCallback(
        {
          state: str(query.state),
          code: str(query.code),
          iss: str(query.iss),
          error: str(query.error),
        },
        await browserUserRef(deps.httpAuth, req),
      );
      res.redirect(302, result.redirectUrl);
    } catch (error) {
      next(error);
    }
  });

  router.delete('/a2a/targets/:targetId/oauth', async (req, res, next) => {
    try {
      const userRef = await requireUserRef(deps, req);
      const targetId = assertValidTargetId(req.params.targetId);
      await deps.manager.disconnect(targetId, userRef);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  // Translate Backstage AuthenticationError cleanly if not handled upstream.
  router.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (err instanceof AuthenticationError) {
        res.status(401).json({
          error: { name: err.name, message: err.message },
        });
        return;
      }
      next(err);
    },
  );

  return router;
}
