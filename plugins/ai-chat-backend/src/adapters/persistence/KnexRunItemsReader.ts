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

import type { Knex } from 'knex';
import type { Item } from '@kwkevinchan/ai-chat-harness';
import type {
  AiChatRunItems,
  AiChatRunItemsReader,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { toItem, type ItemRow } from './transactions';

/**
 * Reads the items of one run from the database, only when the session of the
 * run belongs to the user. It never writes.
 */
export class KnexRunItemsReader implements AiChatRunItemsReader {
  constructor(private readonly knex: Knex) {}

  async readRunItems(input: {
    runId: string;
    userRef: string;
  }): Promise<AiChatRunItems | undefined> {
    const { runId, userRef } = input;
    if (
      typeof runId !== 'string' ||
      typeof userRef !== 'string' ||
      runId.length === 0 ||
      userRef.length === 0
    ) {
      return undefined;
    }
    const run = await this.knex('runs')
      .join('sessions', 'sessions.id', 'runs.session_id')
      .where('runs.id', runId)
      .first<{ session_id: string; owner_ref: string } | undefined>(
        'runs.session_id as session_id',
        'sessions.owner_ref as owner_ref',
      );
    if (!run || run.owner_ref !== userRef) {
      return undefined;
    }
    const rows = await this.knex<ItemRow>('items')
      .where({ session_id: run.session_id, run_id: runId })
      .orderBy('seq', 'asc');
    return {
      sessionId: run.session_id,
      runId,
      items: rows.map(row => toItem(row) as Item),
    };
  }
}

/**
 * The reader a module gets before the plugin has opened the database. Calls
 * wait until {@link DeferredRunItemsReader.connect} gives the real reader.
 */
export class DeferredRunItemsReader implements AiChatRunItemsReader {
  private reader?: AiChatRunItemsReader;
  private readonly waiting: Array<(reader: AiChatRunItemsReader) => void> = [];

  connect(reader: AiChatRunItemsReader): void {
    this.reader = reader;
    for (const resolve of this.waiting.splice(0)) {
      resolve(reader);
    }
  }

  async readRunItems(input: {
    runId: string;
    userRef: string;
  }): Promise<AiChatRunItems | undefined> {
    const reader =
      this.reader ??
      (await new Promise<AiChatRunItemsReader>(resolve => {
        this.waiting.push(resolve);
      }));
    return reader.readRunItems(input);
  }
}
