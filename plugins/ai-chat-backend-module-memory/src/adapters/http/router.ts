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
  HttpAuthService,
  LoggerService,
} from '@backstage/backend-plugin-api';
import {
  ConflictError,
  InputError,
  NotAllowedError,
  NotFoundError,
} from '@backstage/errors';
import { isDelegatedRequest } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import express from 'express';
import {
  MemoryOrganizeUnavailableError,
  type MemoryOrganizer,
} from '../../application/organizeMemories';
import type { MemoryStore } from '../../application/ports';
import {
  DEFAULT_CORE_MAX_CHARS,
  selectCoreMemories,
} from '../../domain/injection';
import {
  DEFAULT_MAX_MEMORIES_PER_USER,
  assertOptionalBoolean,
  assertOptionalMemoryKind,
  normalizeMemoryContent,
  type MemoryRecord,
} from '../../domain/memory';
import { validateOrganizationChanges } from '../../domain/organization';

/**
 * Dependencies for {@link createMemoryRouter}.
 *
 * @public
 */
export interface CreateMemoryRouterDeps {
  store: MemoryStore;
  httpAuth: Pick<HttpAuthService, 'credentials'>;
  organizer?: MemoryOrganizer;
  maxMemoriesPerUser?: number;
  coreMaxChars?: number;
  logger?: Pick<LoggerService, 'warn'>;
  /** True when `auth.omitIdentityTokenOwnershipClaim` is explicitly false. */
  requireOwnershipClaim?: boolean;
}

function serializeMemory(m: MemoryRecord) {
  return {
    id: m.id,
    content: m.content,
    source: m.source,
    kind: m.kind,
    pinned: m.pinned,
    createdAt: m.createdAt.toISOString(),
    lastUsedAt: m.lastUsedAt.toISOString(),
    ...(m.expiresAt ? { expiresAt: m.expiresAt.toISOString() } : {}),
    useCount: m.useCount,
    ...(m.sourceSessionId ? { sourceSessionId: m.sourceSessionId } : {}),
    ...(m.sourceRunId ? { sourceRunId: m.sourceRunId } : {}),
  };
}

function assertObjectBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new InputError('Request body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

function causeErrorName(cause: unknown): string | undefined {
  if (cause === undefined) return undefined;
  return cause instanceof Error ? cause.name : typeof cause;
}

/**
 * Creates the Express router mounted at `/memories` on the `ai-chat` backend:
 * - `GET /`: lists the authenticated user's own personal memories along with
 *   usage metadata (`limit`, `longTermCount`, `longTermInjectedCount`,
 *   `pinnedCount`, `coreUsedChars`, `coreMaxChars`, `organizeEnabled`).
 * - `POST /`: creates a `stated` personal memory (`{ content, kind?, pinned? }`)
 *   for the authenticated user and returns `201` with `{ memory }`.
 * - `PATCH /:id`: updates `content`, `kind`, and/or `pinned` on one of the
 *   authenticated user's own memories and returns `200` with `{ memory }`
 *   (`404` when not found or owned by another user).
 * - `DELETE /:id`: deletes one of the authenticated user's own memories
 *   (returns 404 when not found or owned by another user).
 * - `POST /organize/preview`: asks the configured model to propose merges,
 *   rewrites, and deletions without modifying storage (`200` preview, `503` if
 *   unavailable or model output is invalid).
 * - `POST /organize/apply`: atomically validates optimistic-concurrency
 *   revisions and applies user-approved changes (`200` updated list + usage,
 *   `400` invalid input, `409` with `conflictIndices`, `503` if unavailable).
 *
 * Non-user principals (service tokens, unauthenticated callers) are rejected.
 * A delegated credential reads only: the other routes return `403`
 * `DelegatedApprovalForbidden`.
 * Deletion removes the memory from storage and search immediately, but does
 * not retroactively modify historical model input logs stored on sessions.
 *
 * @public
 */
export function createMemoryRouter(
  deps: CreateMemoryRouterDeps,
): express.Router {
  const router = express.Router();
  const defaultJsonParser = express.json({ limit: '64kb' });
  const applyJsonParser = express.json({ limit: '1mb' });

  const maxMemoriesPerUser =
    deps.maxMemoriesPerUser ?? DEFAULT_MAX_MEMORIES_PER_USER;
  const coreMaxChars = deps.coreMaxChars ?? DEFAULT_CORE_MAX_CHARS;
  const organizeEnabled = Boolean(
    deps.organizer && typeof deps.store.applyOrganization === 'function',
  );

  async function requireUserRef(req: express.Request): Promise<string> {
    const credentials = await deps.httpAuth.credentials(req, {
      allow: ['user'],
    });
    const userRef = credentials.principal.userEntityRef;
    if (!userRef) {
      throw new NotAllowedError('User credentials are required');
    }
    // A delegated credential reads only, as on the routes of the plugin.
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
      isDelegatedRequest(req, credentials, {
        requireOwnershipClaim: deps.requireOwnershipClaim,
      })
    ) {
      throw Object.assign(
        new NotAllowedError(
          'Delegated credentials cannot change data, confirm plans or approve actions',
        ),
        { name: 'DelegatedApprovalForbidden', statusCode: 403 },
      );
    }
    return userRef;
  }

  function buildListPayload(memories: readonly MemoryRecord[]) {
    const longTerm = memories.filter(m => m.kind === 'long_term');
    const pinnedMemories = longTerm.filter(m => m.pinned);
    const coreInjected = selectCoreMemories(memories, coreMaxChars);
    const coreUsedChars = coreInjected.reduce(
      (sum, m) => sum + `- ${m.content}\n`.length,
      0,
    );
    return {
      memories: memories.map(serializeMemory),
      limit: maxMemoriesPerUser,
      longTermCount: longTerm.length,
      longTermInjectedCount: coreInjected.length,
      pinnedCount: pinnedMemories.length,
      coreUsedChars,
      coreMaxChars,
      organizeEnabled,
    };
  }

  router.get('/', async (req, res, next) => {
    try {
      const userRef = await requireUserRef(req);
      const memories = await deps.store.list(userRef);
      res.json(buildListPayload(memories));
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/organize/preview',
    defaultJsonParser,
    async (req, res, next) => {
      const controller = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) {
          controller.abort();
        }
      };
      res.on('close', onClose);

      try {
        const userRef = await requireUserRef(req);
        if (!organizeEnabled || !deps.organizer) {
          if (!res.writableEnded && !res.destroyed) {
            res.status(503).json({
              error: 'Memory organization is not available.',
            });
          }
          return;
        }

        const memories = await deps.store.list(userRef);
        const preview = await deps.organizer.preview(memories, {
          signal: controller.signal,
        });
        if (!res.writableEnded && !res.destroyed) {
          res.status(200).json(preview);
        }
      } catch (err) {
        if (err instanceof MemoryOrganizeUnavailableError) {
          const causeName = causeErrorName(
            (err as Error & { cause?: unknown }).cause,
          );
          deps.logger?.warn('Memory organization preview unavailable', {
            reason: err.reason ?? 'unknown',
            ...(causeName !== undefined && { errorName: causeName }),
          });
          if (!res.writableEnded && !res.destroyed) {
            res.status(503).json({ error: err.message });
          }
          return;
        }
        if (!res.writableEnded && !res.destroyed) {
          next(err);
        }
      } finally {
        res.off('close', onClose);
      }
    },
  );

  router.post('/organize/apply', applyJsonParser, async (req, res, next) => {
    try {
      const userRef = await requireUserRef(req);
      if (
        !organizeEnabled ||
        typeof deps.store.applyOrganization !== 'function'
      ) {
        res.status(503).json({
          error: 'Memory organization is not available.',
        });
        return;
      }

      const body = assertObjectBody(req.body);
      const validatedChanges = validateOrganizationChanges(
        body.changes as readonly unknown[],
      );
      const result = await deps.store.applyOrganization(
        userRef,
        validatedChanges,
      );
      if (result.status === 'conflict') {
        res.status(409).json({
          error:
            'Some memories changed since preview. Review the affected items and try again.',
          conflictIndices: result.conflictIndices,
        });
        return;
      }

      const memories = await deps.store.list(userRef);
      res.status(200).json(buildListPayload(memories));
    } catch (err) {
      next(err);
    }
  });

  router.post('/', defaultJsonParser, async (req, res, next) => {
    try {
      const userRef = await requireUserRef(req);
      const body = assertObjectBody(req.body);
      const content = normalizeMemoryContent(body.content);
      const kind = assertOptionalMemoryKind(body.kind);
      const pinned = assertOptionalBoolean(body.pinned, 'pinned');

      const result = await deps.store.upsert(userRef, {
        content,
        source: 'stated',
        ...(kind !== undefined ? { kind } : {}),
        ...(pinned !== undefined ? { pinned } : {}),
      });
      if (result.status === 'rejected_full') {
        throw Object.assign(new ConflictError(result.reason), {
          code: 'MEMORY_FULL',
          ...(result.limit !== undefined && {
            params: { limit: result.limit },
          }),
        });
      }
      res.status(201).json({ memory: serializeMemory(result.memory) });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', defaultJsonParser, async (req, res, next) => {
    try {
      const userRef = await requireUserRef(req);
      const body = assertObjectBody(req.body);
      if (
        body.content === undefined &&
        body.kind === undefined &&
        body.pinned === undefined
      ) {
        throw new InputError(
          'Request body must specify at least one of content, kind, or pinned',
        );
      }
      const content =
        body.content !== undefined
          ? normalizeMemoryContent(body.content)
          : undefined;
      const kind = assertOptionalMemoryKind(body.kind);
      const pinned = assertOptionalBoolean(body.pinned, 'pinned');

      const updated = await deps.store.update(userRef, req.params.id, {
        ...(content !== undefined ? { content } : {}),
        ...(kind !== undefined ? { kind } : {}),
        ...(pinned !== undefined ? { pinned } : {}),
      });
      if (!updated) {
        throw new NotFoundError('Memory not found');
      }
      res.status(200).json({ memory: serializeMemory(updated) });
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
