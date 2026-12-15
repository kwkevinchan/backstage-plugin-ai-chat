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

import type { HttpAuthService } from '@backstage/backend-plugin-api';
import { NotAllowedError, NotFoundError } from '@backstage/errors';
import express from 'express';
import type { MemoryStore } from './store/MemoryStore';

/**
 * Dependencies for {@link createMemoryRouter}.
 *
 * @public
 */
export interface CreateMemoryRouterDeps {
  store: MemoryStore;
  httpAuth: Pick<HttpAuthService, 'credentials'>;
}

/**
 * Creates the Express router mounted at `/memories` on the `ai-chat` backend:
 * - `GET /`: lists the authenticated user's own personal memories.
 * - `DELETE /:id`: deletes one of the authenticated user's own memories
 *   (returns 404 when not found or owned by another user).
 *
 * Non-user principals (service tokens, unauthenticated callers) are rejected.
 * Deletion removes the memory from storage and search immediately, but does
 * not retroactively modify historical model input logs stored on sessions.
 *
 * @public
 */
export function createMemoryRouter(
  deps: CreateMemoryRouterDeps,
): express.Router {
  const router = express.Router();

  async function requireUserRef(req: express.Request): Promise<string> {
    const credentials = await deps.httpAuth.credentials(req, {
      allow: ['user'],
    });
    const userRef = credentials.principal.userEntityRef;
    if (!userRef) {
      throw new NotAllowedError('User credentials are required');
    }
    return userRef;
  }

  router.get('/', async (req, res, next) => {
    try {
      const userRef = await requireUserRef(req);
      const memories = await deps.store.list(userRef);
      res.json({
        memories: memories.map(m => ({
          id: m.id,
          content: m.content,
          source: m.source,
          kind: m.kind,
          createdAt: m.createdAt.toISOString(),
          lastUsedAt: m.lastUsedAt.toISOString(),
          ...(m.expiresAt ? { expiresAt: m.expiresAt.toISOString() } : {}),
          useCount: m.useCount,
          ...(m.sourceSessionId ? { sourceSessionId: m.sourceSessionId } : {}),
          ...(m.sourceRunId ? { sourceRunId: m.sourceRunId } : {}),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', async (req, res, next) => {
    try {
      const userRef = await requireUserRef(req);
      const deleted = await deps.store.delete(userRef, req.params.id);
      if (!deleted) {
        throw new NotFoundError('Memory not found');
      }
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
