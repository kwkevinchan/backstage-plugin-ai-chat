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

import { createHash } from 'node:crypto';
import type { Clock, IdGenerator } from '@kwkevinchan/ai-chat-harness';
import type { Knex } from 'knex';
import type { AttachmentObjects } from './AttachmentObjects';
import { isPostgres } from './postgres';
import type { AttachmentStore, Logger } from '../../application/ports';
import {
  AttachmentInUse,
  AttachmentNotFound,
  SessionNotFound,
  TooManyPendingAttachments,
  type AttachmentMeta,
} from '../../domain';
import { batchesOf, selectInBatches } from './batches';
import {
  ATTACHMENT_META_COLUMNS,
  releaseAttachmentObjects,
  toAttachmentMeta,
  type AttachmentRow,
} from './attachmentRows';

/**
 * The most released objects one call of `deleteReleased` deletes, and the
 * most unused images one purge deletes. Under the parameters of one statement
 * of SQLite; the next purge takes the rest.
 */
const DELETE_BATCH = 500;

/**
 * The `AttachmentStore` on the `attachments` table.
 *
 * - `put` locks the row of the session first (`FOR NO KEY UPDATE`, the level
 *   an append takes), so two uploads at the same time do not both pass the
 *   check of the number of images that are in no message.
 * - The queries that need only the meta name the columns: they never read the
 *   bytes.
 * - `purgeUnused` selects the rows to delete with `FOR UPDATE SKIP LOCKED`.
 *   A transaction that marks an image as used holds its row, so the cleaning
 *   skips it instead of waiting for it (and cannot delete it).
 *
 * With `objects`, the bytes of a new image go to an object store and the row
 * keeps the key; a row that has its bytes is still read from the table. An
 * object is written before its row and deleted after its row:
 *
 * - `put` and `copy` write the object, then the row. When the row is not
 *   written, the object is deleted again.
 * - A transaction that deletes rows adds their keys to
 *   `attachment_object_deletions`. After it commits, the objects are deleted
 *   and their keys leave the list. A key whose object could not be deleted
 *   stays; `purgeUnused` tries it again.
 */
export class KnexAttachmentStore implements AttachmentStore {
  constructor(
    private readonly knex: Knex,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly store?: { objects: AttachmentObjects; logger: Logger },
  ) {}

  async put(
    input: Parameters<AttachmentStore['put']>[0],
  ): Promise<AttachmentMeta> {
    if (!this.store) return this.insertNew(input);
    const id = this.ids.next();
    const key = this.store.objects.keyOf(input.sessionId, id);
    await this.store.objects.put(key, input.bytes, input.mediaType);
    try {
      return await this.insertNew(input, { id, key });
    } catch (error) {
      await this.discard([{ id, key }]);
      throw error;
    }
  }

  private insertNew(
    input: Parameters<AttachmentStore['put']>[0],
    stored?: { id: string; key: string },
  ): Promise<AttachmentMeta> {
    return this.knex.transaction(async trx => {
      const session = await trx('sessions')
        .where({ id: input.sessionId })
        .forNoKeyUpdate()
        .first('id');
      if (!session) throw new SessionNotFound(input.sessionId);
      if (input.usedSeq === undefined) {
        const [{ n }] = await trx('attachments')
          .where({ session_id: input.sessionId })
          .whereNull('used_seq')
          .count({ n: '*' });
        if (Number(n) >= input.maxPending) {
          throw new TooManyPendingAttachments(
            input.sessionId,
            input.maxPending,
          );
        }
      }
      const row: AttachmentRow = {
        id: stored?.id ?? this.ids.next(),
        session_id: input.sessionId,
        owner_ref: input.ownerRef,
        media_type: input.mediaType,
        size: input.bytes.length,
        sha256: createHash('sha256').update(input.bytes).digest('hex'),
        name: input.name,
        bytes: stored ? null : Buffer.from(input.bytes),
        object_key: stored?.key ?? null,
        created_at: this.clock.now().toISOString(),
        used_seq: input.usedSeq ?? null,
        reserved_by: null,
      };
      await trx('attachments').insert(row);
      return toAttachmentMeta(row);
    });
  }

  async get(
    sessionId: string,
    id: string,
    opts?: { signal?: AbortSignal },
  ): Promise<{ meta: AttachmentMeta; bytes: Uint8Array }> {
    const row = await this.knex<AttachmentRow>('attachments')
      .where({ id, session_id: sessionId })
      .first(...ATTACHMENT_META_COLUMNS, 'bytes', 'object_key');
    if (!row) throw new AttachmentNotFound(id);
    const meta = toAttachmentMeta(row);
    if (row.bytes !== null) return { meta, bytes: new Uint8Array(row.bytes) };
    const bytes = await this.objectsFor(row).get(
      row.object_key as string,
      opts,
    );
    // The row was deleted after it was read: the object goes after the row.
    if (!bytes) throw new AttachmentNotFound(id);
    return { meta, bytes };
  }

  async describe(sessionId: string, ids: string[]): Promise<AttachmentMeta[]> {
    if (ids.length === 0) return [];
    const rows = await selectInBatches([...new Set(ids)], part =>
      this.knex<AttachmentRow>('attachments')
        .where({ session_id: sessionId })
        .whereIn('id', part)
        .select(...ATTACHMENT_META_COLUMNS),
    );
    const byId = new Map(rows.map(row => [row.id, row]));
    return ids.map(id => {
      const row = byId.get(id);
      if (!row) throw new AttachmentNotFound(id);
      return toAttachmentMeta(row);
    });
  }

  async copy(
    input: Parameters<AttachmentStore['copy']>[0],
  ): Promise<Map<string, AttachmentMeta>> {
    if (input.ids.length === 0) return new Map();
    if (this.store) return this.copyToObjects(input, this.store.objects);
    const copies = new Map<string, AttachmentMeta>();
    await this.knex.transaction(async trx => {
      const rows = await selectInBatches([...new Set(input.ids)], ids =>
        trx<AttachmentRow>('attachments')
          .where({ session_id: input.fromSessionId })
          .whereIn('id', ids)
          .select(...ATTACHMENT_META_COLUMNS, 'bytes', 'object_key'),
      );
      const createdAt = this.clock.now().toISOString();
      for (const row of rows) {
        // Two rows on one object: deleting one would take the bytes of both.
        if (row.bytes === null) this.objectsFor(row);
        const copy: AttachmentRow = {
          ...row,
          id: this.ids.next(),
          session_id: input.toSessionId,
          owner_ref: input.ownerRef,
          created_at: createdAt,
          used_seq: null,
          reserved_by: null,
        };
        await trx('attachments').insert(copy);
        copies.set(row.id, toAttachmentMeta(copy));
      }
    });
    return copies;
  }

  /**
   * Each copy gets its own object, also the copy of an image whose bytes are
   * in its row. An image whose object is gone is left out.
   */
  private async copyToObjects(
    input: Parameters<AttachmentStore['copy']>[0],
    objects: AttachmentObjects,
  ): Promise<Map<string, AttachmentMeta>> {
    const rows = await selectInBatches([...new Set(input.ids)], ids =>
      this.knex<AttachmentRow>('attachments')
        .where({ session_id: input.fromSessionId })
        .whereIn('id', ids)
        .select(...ATTACHMENT_META_COLUMNS, 'bytes', 'object_key'),
    );
    const createdAt = this.clock.now().toISOString();
    const written: { id: string; key: string }[] = [];
    const copies: { from: string; row: AttachmentRow }[] = [];
    try {
      for (const row of rows) {
        const id = this.ids.next();
        const key = objects.keyOf(input.toSessionId, id);
        if (row.bytes !== null) {
          await objects.put(key, new Uint8Array(row.bytes), row.media_type);
        } else if (!(await objects.copy(row.object_key as string, key))) {
          continue;
        }
        written.push({ id, key });
        copies.push({
          from: row.id,
          row: {
            ...row,
            id,
            session_id: input.toSessionId,
            owner_ref: input.ownerRef,
            bytes: null,
            object_key: key,
            created_at: createdAt,
            used_seq: null,
            reserved_by: null,
          },
        });
      }
      await this.knex.transaction(async trx => {
        for (const copy of copies) await trx('attachments').insert(copy.row);
      });
    } catch (error) {
      await this.discard(written);
      throw error;
    }
    return new Map(copies.map(copy => [copy.from, toAttachmentMeta(copy.row)]));
  }

  async deletePending(
    input: Parameters<AttachmentStore['deletePending']>[0],
  ): Promise<void> {
    const released = await this.knex.transaction(async trx => {
      const query = trx<AttachmentRow>('attachments').where({
        id: input.id,
        session_id: input.sessionId,
        owner_ref: input.ownerRef,
      });
      const row = await (isPostgres(trx) ? query.forUpdate() : query).first(
        'id',
        'used_seq',
        'reserved_by',
      );
      if (!row) throw new AttachmentNotFound(input.id);
      if (row.used_seq !== null || row.reserved_by !== null) {
        throw new AttachmentInUse(input.id);
      }
      const keys = await releaseAttachmentObjects(
        trx,
        { ids: [row.id] },
        this.clock.now(),
      );
      await trx('attachments')
        .where({ id: row.id })
        .whereNull('used_seq')
        .whereNull('reserved_by')
        .delete();
      return keys;
    });
    await this.deleteReleased(released);
  }

  async purgeUnused(olderThan: Date): Promise<number> {
    // A part of at most DELETE_BATCH rows in each transaction, until a part
    // comes back short: the statements stay small, and no transaction holds
    // the rows of a whole backlog.
    let deleted = 0;
    for (;;) {
      const { count, full } = await this.purgeUnusedBatch(olderThan);
      deleted += count;
      // The objects of this part, and also those that an earlier delete could
      // not remove and those of deleted sessions: one part of them at a time.
      await this.deleteReleased();
      if (!full || count === 0) break;
    }
    return deleted;
  }

  private async purgeUnusedBatch(
    olderThan: Date,
  ): Promise<{ count: number; full: boolean }> {
    return this.knex.transaction(async trx => {
      const candidates = trx<AttachmentRow>('attachments')
        .whereNull('used_seq')
        .whereNull('reserved_by')
        .andWhere('created_at', '<', olderThan.toISOString())
        .orderBy('id', 'asc')
        .limit(DELETE_BATCH);
      // SQLite has no row locks: its transactions go one after the other.
      const rows = await (isPostgres(trx)
        ? candidates.forUpdate().skipLocked()
        : candidates
      ).select('id');
      if (rows.length === 0) return { count: 0, full: false };
      const ids = rows.map(row => row.id);
      // The rows are held, so the keys are of the rows deleted below.
      await releaseAttachmentObjects(trx, { ids }, this.clock.now());
      // The conditions again: a row that was updated while it was selected is
      // read in its newest version, but the delete does not rely on that.
      const count: number = await trx('attachments')
        .whereIn('id', ids)
        .whereNull('used_seq')
        .whereNull('reserved_by')
        .delete();
      return { count, full: rows.length === DELETE_BATCH };
    });
  }

  /**
   * Deletes the objects in `attachment_object_deletions`: those of `keys`, or
   * without `keys` the oldest ones. A key leaves the list once its object is
   * gone; one that fails stays for the next purge. Does not throw.
   */
  async deleteReleased(keys?: string[]): Promise<void> {
    if (!this.store || keys?.length === 0) return;
    const { objects, logger } = this.store;
    try {
      const rows: { object_key: string }[] = keys
        ? await selectInBatches(keys, part =>
            this.knex('attachment_object_deletions')
              .whereIn('object_key', part)
              .select('object_key'),
          )
        : await this.knex('attachment_object_deletions')
            .orderBy('created_at', 'asc')
            .limit(DELETE_BATCH)
            .select('object_key');
      if (rows.length === 0) return;
      const wanted = rows.map(row => row.object_key);
      const gone = await objects.delete(wanted);
      for (const part of batchesOf(gone)) {
        await this.knex('attachment_object_deletions')
          .whereIn('object_key', part)
          .delete();
      }
      if (gone.length < wanted.length) {
        logger.warn(
          'Could not delete the objects of some deleted images; the next purge tries again',
          { failed: wanted.length - gone.length },
        );
      }
    } catch (error) {
      logger.warn(
        'Could not delete the objects of deleted images; the next purge tries again',
        { error: error instanceof Error ? error.message : String(error) },
      );
    }
  }

  /**
   * Deletes the objects of rows that were not written. A row that exists
   * after all (its commit was not reported) keeps its object.
   */
  private async discard(written: { id: string; key: string }[]) {
    if (!this.store || written.length === 0) return;
    const { objects, logger } = this.store;
    try {
      const kept = new Set(
        (
          await selectInBatches(
            written.map(w => w.id),
            ids =>
              this.knex<AttachmentRow>('attachments')
                .whereIn('id', ids)
                .select('id'),
          )
        ).map(row => row.id),
      );
      const keys = written.filter(w => !kept.has(w.id)).map(w => w.key);
      if (keys.length === 0) return;
      const gone = await objects.delete(keys);
      if (gone.length < keys.length) {
        logger.warn('Could not delete the objects of images not stored', {
          failed: keys.length - gone.length,
        });
      }
    } catch (error) {
      logger.warn('Could not delete the objects of images not stored', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** The object store of a row whose bytes are not in the table. */
  private objectsFor(row: Pick<AttachmentRow, 'id'>): AttachmentObjects {
    if (!this.store) {
      throw new Error(
        `The bytes of image ${row.id} are in an object store, and aiChat.attachments.store is not s3`,
      );
    }
    return this.store.objects;
  }
}
