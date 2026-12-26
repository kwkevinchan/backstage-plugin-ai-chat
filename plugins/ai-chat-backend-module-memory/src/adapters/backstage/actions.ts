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

import type { BackstageCredentials } from '@backstage/backend-plugin-api';
import type { ActionsRegistryService } from '@backstage/backend-plugin-api/alpha';
import {
  ConflictError,
  InputError,
  NotAllowedError,
  NotFoundError,
} from '@backstage/errors';
import type { MemoryStore } from '../../application/ports';
import {
  MAX_MEMORY_CONTENT_CHARS,
  normalizeMemoryContent,
  type MemoryRecord,
} from '../../domain/memory';

/**
 * Dependencies for {@link registerMemoryActions}.
 *
 * @public
 */
export interface RegisterMemoryActionsDeps {
  actionsRegistry: ActionsRegistryService;
  store: MemoryStore;
}

function requireActionUserRef(credentials: BackstageCredentials): string {
  const principal = credentials?.principal as
    | { type?: string; userEntityRef?: string }
    | undefined;
  if (
    principal?.type !== 'user' ||
    typeof principal.userEntityRef !== 'string' ||
    !principal.userEntityRef.trim()
  ) {
    throw new NotAllowedError(
      'Personal memory actions require authenticated user credentials',
    );
  }
  return principal.userEntityRef.trim();
}

function serializeActionMemory(m: MemoryRecord) {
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
  };
}

/**
 * Registers `memory.list`, `memory.save`, `memory.update`, and `memory.delete`
 * on the Backstage Actions registry.
 *
 * Every action requires an authenticated `user` principal (deriving `userRef`
 * exclusively from `credentials`, never from tool arguments) and rejects
 * unauthenticated or service principals. Write actions (`save`, `update`,
 * `delete`) are marked `readOnly: false` so AI Chat enforces explicit user
 * approval before mutating personal memories.
 *
 * @public
 */
export function registerMemoryActions(deps: RegisterMemoryActionsDeps): void {
  const memoryItemSchema = (z: any) =>
    z.object({
      id: z.string(),
      content: z.string(),
      source: z.enum(['stated', 'inferred']),
      kind: z.enum(['short_term', 'long_term']),
      pinned: z.boolean(),
      createdAt: z.string(),
      lastUsedAt: z.string(),
      expiresAt: z.string().optional(),
      useCount: z.number(),
    });

  deps.actionsRegistry.register({
    name: 'memory.list',
    title: 'List personal memories',
    description:
      'Lists the signed-in user personal memories, optionally filtered by retention kind (short_term or long_term) or keyword search query.',
    attributes: {
      readOnly: true,
      idempotent: true,
      destructive: false,
    },
    schema: {
      input: z =>
        z.object({
          kind: z
            .enum(['short_term', 'long_term'])
            .optional()
            .describe('Optional filter on memory retention kind.'),
          query: z
            .string()
            .optional()
            .describe('Optional keyword query to search personal memories.'),
          limit: z
            .number()
            .int()
            .min(1)
            .max(200)
            .optional()
            .describe('Optional maximum number of memories to return.'),
        }),
      output: z =>
        z.object({
          memories: z.array(memoryItemSchema(z)),
        }),
    },
    action: async ({ input, credentials }) => {
      const userRef = requireActionUserRef(credentials);
      const trimmedQuery = input.query?.trim();
      let records: MemoryRecord[];
      if (trimmedQuery) {
        records = await deps.store.search(userRef, trimmedQuery, {
          ...(input.kind ? { kind: input.kind } : {}),
          ...(input.limit ? { limit: input.limit } : { limit: 50 }),
        });
      } else {
        records = await deps.store.list(userRef);
        if (input.kind) {
          records = records.filter(r => r.kind === input.kind);
        }
        if (input.limit !== undefined) {
          records = records.slice(0, input.limit);
        }
      }
      return {
        output: {
          memories: records.map(serializeActionMemory),
        },
      };
    },
  });

  deps.actionsRegistry.register({
    name: 'memory.save',
    title: 'Save personal memory',
    description:
      'Saves a durable personal fact or preference for the signed-in user as a stated memory (requires user approval). Preserve the user original language.',
    attributes: {
      readOnly: false,
      destructive: false,
      idempotent: false,
    },
    schema: {
      input: z =>
        z.object({
          content: z
            .string()
            .min(1)
            .max(MAX_MEMORY_CONTENT_CHARS)
            .describe(
              `Personal memory content (1 to ${MAX_MEMORY_CONTENT_CHARS} characters) written in the user original language.`,
            ),
          kind: z
            .enum(['short_term', 'long_term'])
            .optional()
            .describe(
              'Optional retention tier (defaults to long_term for explicitly saved memories).',
            ),
          pinned: z
            .boolean()
            .optional()
            .describe(
              'Optional Core pinning flag (defaults to false; only allowed for long_term memories).',
            ),
        }),
      output: z =>
        z.object({
          memory: memoryItemSchema(z),
        }),
    },
    action: async ({ input, credentials }) => {
      const userRef = requireActionUserRef(credentials);
      const content = normalizeMemoryContent(input.content);
      const result = await deps.store.upsert(userRef, {
        content,
        source: 'stated',
        ...(input.kind !== undefined ? { kind: input.kind } : {}),
        ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
      });
      if (result.status === 'rejected_full') {
        throw new ConflictError(result.reason);
      }
      return {
        output: {
          memory: serializeActionMemory(result.memory),
        },
      };
    },
  });

  deps.actionsRegistry.register({
    name: 'memory.update',
    title: 'Update personal memory',
    description:
      'Updates the content, retention kind, and/or Core pinned status of an existing personal memory owned by the signed-in user (requires user approval).',
    attributes: {
      readOnly: false,
      idempotent: true,
      destructive: false,
    },
    schema: {
      input: z =>
        z.object({
          id: z
            .string()
            .min(1)
            .describe('ID of the personal memory to update.'),
          content: z
            .string()
            .min(1)
            .max(MAX_MEMORY_CONTENT_CHARS)
            .optional()
            .describe(
              `Updated memory content (1 to ${MAX_MEMORY_CONTENT_CHARS} characters).`,
            ),
          kind: z
            .enum(['short_term', 'long_term'])
            .optional()
            .describe(
              'Updated retention tier (setting long_term clears any expiration timestamp; setting short_term clears pinned).',
            ),
          pinned: z
            .boolean()
            .optional()
            .describe(
              'Updated Core pinning flag (only allowed for long_term memories).',
            ),
        }),
      output: z =>
        z.object({
          memory: memoryItemSchema(z),
        }),
    },
    action: async ({ input, credentials }) => {
      const userRef = requireActionUserRef(credentials);
      if (
        input.content === undefined &&
        input.kind === undefined &&
        input.pinned === undefined
      ) {
        throw new InputError(
          'memory.update requires at least one of content, kind, or pinned',
        );
      }
      const content =
        input.content !== undefined
          ? normalizeMemoryContent(input.content)
          : undefined;
      const updated = await deps.store.update(userRef, input.id, {
        ...(content !== undefined ? { content } : {}),
        ...(input.kind !== undefined ? { kind: input.kind } : {}),
        ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
      });
      if (!updated) {
        throw new NotFoundError('Memory not found');
      }
      return {
        output: {
          memory: serializeActionMemory(updated),
        },
      };
    },
  });

  deps.actionsRegistry.register({
    name: 'memory.delete',
    title: 'Delete personal memory',
    description:
      'Permanently deletes one of the signed-in user personal memories by ID (requires user approval).',
    attributes: {
      readOnly: false,
      destructive: true,
      idempotent: false,
    },
    schema: {
      input: z =>
        z.object({
          id: z
            .string()
            .min(1)
            .describe('ID of the personal memory to delete.'),
        }),
      output: z =>
        z.object({
          deleted: z.boolean(),
          id: z.string(),
        }),
    },
    action: async ({ input, credentials }) => {
      const userRef = requireActionUserRef(credentials);
      const deleted = await deps.store.delete(userRef, input.id);
      if (!deleted) {
        throw new NotFoundError('Memory not found');
      }
      return {
        output: {
          deleted: true,
          id: input.id,
        },
      };
    },
  });
}
