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

import { resolvePackagePath } from '@backstage/backend-plugin-api';
import { createDb } from '../../__testUtils__';

describe('the migration of the objects of images', () => {
  const config = {
    directory: resolvePackagePath(
      '@kwkevinchan/backstage-plugin-ai-chat-backend',
      'migrations',
    ),
  };
  const NOW = '2026-01-01T00:00:00.000Z';
  const image = (id: string, extra: object = {}) => ({
    id,
    session_id: 's1',
    owner_ref: 'user:default/jane',
    media_type: 'image/png',
    size: 3,
    sha256: 'x'.repeat(64),
    name: 'a.png',
    created_at: NOW,
    ...extra,
  });

  it('keeps the images of before with their bytes, allows a row without bytes, and can be undone while no row needs it', async () => {
    const knex = await createDb();
    try {
      // The migrations before this one; later ones may follow it.
      for (;;) {
        const pending = (await knex.migrate.list(config))[1] as {
          file: string;
        }[];
        if (pending[0].file === '20260112000000_attachment_objects.js') break;
        await knex.migrate.up(config);
      }
      await knex('sessions').insert({
        id: 's1',
        owner_ref: 'user:default/jane',
        agent_id: 'default',
        enabled_toolsets: '[]',
        created_at: NOW,
        updated_at: NOW,
      });
      await knex('attachments').insert(
        image('old', { bytes: Buffer.from([1, 2, 3]) }),
      );
      await knex.migrate.up(config);

      const old = await knex('attachments')
        .where({ id: 'old' })
        .first('bytes', 'object_key');
      expect(Buffer.from(old.bytes).equals(Buffer.from([1, 2, 3]))).toBe(true);
      expect(old.object_key).toBeNull();
      await knex('attachments').insert(
        image('new', { bytes: null, object_key: 'chat/s1/new' }),
      );
      await knex('attachment_object_deletions').insert({
        object_key: 'chat/s1/gone',
        created_at: NOW,
      });
      // The foreign key still deletes the images with the session.
      await knex('sessions').where({ id: 's1' }).delete();
      expect(await knex('attachments').pluck('id')).toEqual([]);
      expect(
        await knex('attachment_object_deletions').pluck('object_key'),
      ).toEqual(['chat/s1/gone']);

      // The list of the objects to delete is empty by now.
      await knex('attachment_object_deletions').delete();
      await knex.migrate.down(config);
      expect(await knex.schema.hasTable('attachment_object_deletions')).toBe(
        false,
      );
      expect(await knex.schema.hasColumn('attachments', 'object_key')).toBe(
        false,
      );
    } finally {
      await knex.destroy();
    }
  });

  it('cannot be undone while an image has its bytes in an object store', async () => {
    const knex = await createDb();
    try {
      await knex.migrate.latest(config);
      for (;;) {
        const done = (await knex.migrate.list(config))[0] as {
          name: string;
        }[];
        if (
          done[done.length - 1].name === '20260112000000_attachment_objects.js'
        )
          break;
        await knex.migrate.down(config);
      }
      await knex('sessions').insert({
        id: 's1',
        owner_ref: 'user:default/jane',
        agent_id: 'default',
        enabled_toolsets: '[]',
        created_at: NOW,
        updated_at: NOW,
      });
      await knex('attachments').insert(
        image('new', { bytes: null, object_key: 'chat/s1/new' }),
      );
      await expect(knex.migrate.down(config)).rejects.toThrow(
        /bytes in an object store/,
      );
      expect(await knex('attachments').pluck('id')).toEqual(['new']);
    } finally {
      await knex.destroy();
    }
  });

  it('cannot be undone while an object of a deleted image is still to be deleted', async () => {
    const knex = await createDb();
    try {
      await knex.migrate.latest(config);
      for (;;) {
        const done = (await knex.migrate.list(config))[0] as {
          name: string;
        }[];
        if (
          done[done.length - 1].name === '20260112000000_attachment_objects.js'
        )
          break;
        await knex.migrate.down(config);
      }
      await knex('attachment_object_deletions').insert({
        object_key: 'chat/s1/gone',
        created_at: NOW,
      });
      await expect(knex.migrate.down(config)).rejects.toThrow(
        /attachment_object_deletions is empty/,
      );
      expect(
        await knex('attachment_object_deletions').pluck('object_key'),
      ).toEqual(['chat/s1/gone']);
      // Once the object is deleted, it can be undone.
      await knex('attachment_object_deletions').delete();
      await knex.migrate.down(config);
      expect(await knex.schema.hasTable('attachment_object_deletions')).toBe(
        false,
      );
    } finally {
      await knex.destroy();
    }
  });
});
