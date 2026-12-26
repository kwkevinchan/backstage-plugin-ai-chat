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
  ActionsRegistryActionOptions,
  ActionsRegistryService,
} from '@backstage/backend-plugin-api/alpha';
import { mockCredentials } from '@backstage/backend-test-utils';
import {
  ConflictError,
  InputError,
  NotAllowedError,
  NotFoundError,
} from '@backstage/errors';
import { registerMemoryActions } from './actions';
import { MemoryMemoryStore } from '../inMemory/MemoryMemoryStore';

function createSchemaSpy() {
  const chain: any = {
    min: () => chain,
    max: () => chain,
    int: () => chain,
    optional: () => chain,
    describe: () => chain,
  };
  return {
    object: (shape: Record<string, unknown>) => ({ keys: Object.keys(shape) }),
    array: () => chain,
    string: () => chain,
    number: () => chain,
    boolean: () => chain,
    enum: () => chain,
  };
}

describe('registerMemoryActions', () => {
  const aliceCreds = mockCredentials.user('user:default/alice');
  const bobCreds = mockCredentials.user('user:default/bob');
  const serviceCreds = mockCredentials.service();
  const noneCreds = mockCredentials.none();

  function setup(maxMemoriesPerUser?: number) {
    const store = new MemoryMemoryStore(
      maxMemoriesPerUser ? { maxMemoriesPerUser } : undefined,
    );
    const registered = new Map<
      string,
      ActionsRegistryActionOptions<any, any, any>
    >();
    const actionsRegistry: ActionsRegistryService = {
      register: options => {
        registered.set(options.name, options as any);
      },
    };
    registerMemoryActions({ actionsRegistry, store });
    return { store, registered };
  }

  it('registers all four memory.* actions with expected attributes and never accepts userRef as input', () => {
    const { registered } = setup();
    expect(Array.from(registered.keys()).sort()).toEqual([
      'memory.delete',
      'memory.list',
      'memory.save',
      'memory.update',
    ]);

    expect(registered.get('memory.list')!.attributes).toMatchObject({
      readOnly: true,
    });
    expect(registered.get('memory.save')!.attributes).toMatchObject({
      readOnly: false,
      destructive: false,
    });
    expect(registered.get('memory.update')!.attributes).toMatchObject({
      readOnly: false,
      idempotent: true,
    });
    expect(registered.get('memory.delete')!.attributes).toMatchObject({
      readOnly: false,
      destructive: true,
    });

    const spyZ = createSchemaSpy();
    for (const [name, opts] of registered.entries()) {
      const parsed = opts.schema!.input(spyZ as any) as unknown as {
        keys: string[];
      };
      expect(parsed.keys).not.toContain('userRef');
      expect(name).toMatch(/^memory\./);
    }
  });

  it('rejects unauthenticated and service principals on all four actions', async () => {
    const { registered } = setup();
    const cases: Array<[string, Record<string, unknown>]> = [
      ['memory.list', {}],
      ['memory.save', { content: 'Test memory' }],
      ['memory.update', { id: 'm1', content: 'Updated' }],
      ['memory.delete', { id: 'm1' }],
    ];

    for (const [name, input] of cases) {
      const action = registered.get(name)!.action;
      await expect(
        action({
          input,
          credentials: serviceCreds,
          logger: {} as any,
          secrets: undefined,
        }),
      ).rejects.toThrow(NotAllowedError);
      await expect(
        action({
          input,
          credentials: noneCreds,
          logger: {} as any,
          secrets: undefined,
        }),
      ).rejects.toThrow(NotAllowedError);
    }
  });

  it('supports save, list (with kind & query filters), update, delete, and strict cross-user isolation', async () => {
    const { registered } = setup();
    const listAction = registered.get('memory.list')!.action;
    const saveAction = registered.get('memory.save')!.action;
    const updateAction = registered.get('memory.update')!.action;
    const deleteAction = registered.get('memory.delete')!.action;

    // Alice saves two memories (one default long_term, one explicit short_term).
    const savedLong = (await saveAction({
      input: { content: '我偏好用繁體中文回覆' },
      credentials: aliceCreds,
      logger: {} as any,
      secrets: undefined,
    })) as { output: { memory: { id: string; kind: string; source: string } } };
    expect(savedLong.output.memory).toMatchObject({
      content: '我偏好用繁體中文回覆',
      source: 'stated',
      kind: 'long_term',
    });

    const savedShort = (await saveAction({
      input: { content: '正在處理 checkout 延遲告警', kind: 'short_term' },
      credentials: aliceCreds,
      logger: {} as any,
      secrets: undefined,
    })) as {
      output: {
        memory: { id: string; kind: string; expiresAt?: string };
      };
    };
    expect(savedShort.output.memory.kind).toBe('short_term');
    expect(savedShort.output.memory.expiresAt).toBeDefined();

    // Bob saves his own memory.
    const bobSaved = (await saveAction({
      input: { content: 'Bob prefers Rust' },
      credentials: bobCreds,
      logger: {} as any,
      secrets: undefined,
    })) as { output: { memory: { id: string } } };

    // Alice lists all, filtered by kind, and filtered by query (never sees Bob's).
    const allAlice = (await listAction({
      input: {},
      credentials: aliceCreds,
      logger: {} as any,
      secrets: undefined,
    })) as { output: { memories: Array<{ id: string }> } };
    expect(allAlice.output.memories).toHaveLength(2);
    expect(allAlice.output.memories.map(m => m.id)).not.toContain(
      bobSaved.output.memory.id,
    );

    const onlyShort = (await listAction({
      input: { kind: 'short_term' },
      credentials: aliceCreds,
      logger: {} as any,
      secrets: undefined,
    })) as { output: { memories: Array<{ id: string }> } };
    expect(onlyShort.output.memories.map(m => m.id)).toEqual([
      savedShort.output.memory.id,
    ]);

    const searched = (await listAction({
      input: { query: 'checkout' },
      credentials: aliceCreds,
      logger: {} as any,
      secrets: undefined,
    })) as { output: { memories: Array<{ id: string }> } };
    expect(searched.output.memories.map(m => m.id)).toEqual([
      savedShort.output.memory.id,
    ]);

    // Alice cannot update or delete Bob's memory -> NotFoundError.
    await expect(
      updateAction({
        input: { id: bobSaved.output.memory.id, content: 'Tampered' },
        credentials: aliceCreds,
        logger: {} as any,
        secrets: undefined,
      }),
    ).rejects.toThrow(NotFoundError);
    await expect(
      deleteAction({
        input: { id: bobSaved.output.memory.id },
        credentials: aliceCreds,
        logger: {} as any,
        secrets: undefined,
      }),
    ).rejects.toThrow(NotFoundError);

    // Alice updates her short-term memory and promotes it to long_term.
    const updated = (await updateAction({
      input: {
        id: savedShort.output.memory.id,
        content: 'checkout 服務的 oncall runbook 在 TechDocs',
        kind: 'long_term',
      },
      credentials: aliceCreds,
      logger: {} as any,
      secrets: undefined,
    })) as {
      output: { memory: { content: string; kind: string; expiresAt?: string } };
    };
    expect(updated.output.memory).toMatchObject({
      content: 'checkout 服務的 oncall runbook 在 TechDocs',
      kind: 'long_term',
    });
    expect(updated.output.memory.expiresAt).toBeUndefined();

    // Empty update patch throws InputError.
    await expect(
      updateAction({
        input: { id: savedShort.output.memory.id },
        credentials: aliceCreds,
        logger: {} as any,
        secrets: undefined,
      }),
    ).rejects.toThrow(InputError);

    // Alice deletes her memory -> deleted: true, second delete -> NotFoundError.
    const deleted = (await deleteAction({
      input: { id: savedShort.output.memory.id },
      credentials: aliceCreds,
      logger: {} as any,
      secrets: undefined,
    })) as { output: { deleted: boolean; id: string } };
    expect(deleted.output).toEqual({
      deleted: true,
      id: savedShort.output.memory.id,
    });
    await expect(
      deleteAction({
        input: { id: savedShort.output.memory.id },
        credentials: aliceCreds,
        logger: {} as any,
        secrets: undefined,
      }),
    ).rejects.toThrow(NotFoundError);
  });

  it('enforces content length cap and per-user memory limit on memory.save', async () => {
    const { registered } = setup(1);
    const saveAction = registered.get('memory.save')!.action;

    await expect(
      saveAction({
        input: { content: 'x'.repeat(501) },
        credentials: aliceCreds,
        logger: {} as any,
        secrets: undefined,
      }),
    ).rejects.toThrow(InputError);

    await saveAction({
      input: { content: 'First long-term memory' },
      credentials: aliceCreds,
      logger: {} as any,
      secrets: undefined,
    });

    await expect(
      saveAction({
        input: { content: 'Second exceeds limit' },
        credentials: aliceCreds,
        logger: {} as any,
        secrets: undefined,
      }),
    ).rejects.toThrow(ConflictError);
  });
});
