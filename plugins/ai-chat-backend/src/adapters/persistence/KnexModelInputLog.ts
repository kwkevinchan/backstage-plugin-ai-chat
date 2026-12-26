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
import {
  LeaseLost,
  type Clock,
  type ModelInputLayout,
  type RunFence,
  type StepModelInput,
  type ToolDescriptor,
} from '@kwkevinchan/ai-chat-harness';
import type { Knex } from 'knex';
import type {
  ModelInputRepository,
  StoredModelInput,
} from '../../application/ports';

type PartKind = 'system' | 'instructions' | 'tools';

type ModelInputRow = {
  step: number;
  provided: string | null;
  layout: string;
  created_at: string;
  system: string;
  instructions: string;
  tools: string;
};

function hashOf(kind: PartKind, content: string): string {
  return createHash('sha256').update(`${kind}\n${content}`).digest('hex');
}

/**
 * The records of the model inputs in the tables `model_input_parts` and
 * `model_inputs` (D-34).
 *
 * A record is written in one transaction, in the order `runs`,
 * `model_input_parts`, `model_inputs`, the order in which deleting a
 * session locks the runs first:
 *
 * 1. It reads the run of the fence with a shared lock: the run belongs to the
 *    session, is `running` and is held by the owner of the fence (else
 *    `LeaseLost`).
 * 2. The system prompt, the instructions and the tools are each stored once
 *    per session, by a hash of their kind and content; a part that is there
 *    already is left as it is.
 * 3. The row of the step replaces one written for the same step before: a
 *    backend that takes the run over and makes the step again leaves what it
 *    sent last.
 */
export class KnexModelInputLog implements ModelInputRepository {
  constructor(private readonly knex: Knex, private readonly clock: Clock) {}

  async record(
    sessionId: string,
    input: StepModelInput,
    fence: RunFence,
  ): Promise<void> {
    const now = this.clock.now().toISOString();
    const parts: [PartKind, string][] = [
      ['system', input.system],
      ['instructions', JSON.stringify(input.instructions)],
      ['tools', JSON.stringify(input.tools)],
    ];
    const hashes = parts.map(([kind, content]) => hashOf(kind, content));
    await this.knex.transaction(async trx => {
      const run = await trx('runs')
        .where({ id: fence.runId })
        .forShare()
        .first<{
          session_id: string;
          status: string;
          lease_owner: string | null;
        }>('session_id', 'status', 'lease_owner');
      if (
        !run ||
        run.session_id !== sessionId ||
        run.status !== 'running' ||
        run.lease_owner !== fence.leaseOwner
      ) {
        throw new LeaseLost(fence.runId);
      }
      await trx('model_input_parts')
        .insert(
          parts.map(([kind, content], i) => ({
            session_id: sessionId,
            hash: hashes[i],
            kind,
            content,
            created_at: now,
          })),
        )
        .onConflict(['session_id', 'hash'])
        .ignore();
      const persistedLayout: ModelInputLayout & {
        boundaryNonce?: string;
        prefixProvided?: string;
      } = {
        ...input.layout,
        ...(input.boundaryNonce !== undefined && {
          boundaryNonce: input.boundaryNonce,
        }),
        ...(input.prefixProvided !== undefined && {
          prefixProvided: input.prefixProvided,
        }),
      };
      await trx('model_inputs')
        .insert({
          session_id: sessionId,
          run_id: fence.runId,
          step: input.step,
          system_hash: hashes[0],
          instructions_hash: hashes[1],
          tools_hash: hashes[2],
          provided: input.provided ?? null,
          layout: JSON.stringify(persistedLayout),
          created_at: now,
        })
        .onConflict(['run_id', 'step'])
        .merge();
    });
  }

  async listOfRun(
    sessionId: string,
    runId: string,
  ): Promise<StoredModelInput[]> {
    const part = (alias: string, column: string) =>
      function joinPart(this: Knex.JoinClause) {
        this.on(`${alias}.session_id`, '=', 'model_inputs.session_id').andOn(
          `${alias}.hash`,
          '=',
          `model_inputs.${column}`,
        );
      };
    const rows: ModelInputRow[] = await this.knex('model_inputs')
      .join('model_input_parts as s', part('s', 'system_hash'))
      .join('model_input_parts as i', part('i', 'instructions_hash'))
      .join('model_input_parts as t', part('t', 'tools_hash'))
      .where({
        'model_inputs.session_id': sessionId,
        'model_inputs.run_id': runId,
      })
      .orderBy('model_inputs.step', 'asc')
      .select(
        'model_inputs.step',
        'model_inputs.provided',
        'model_inputs.layout',
        'model_inputs.created_at',
        's.content as system',
        'i.content as instructions',
        't.content as tools',
      );
    return rows.map(row => {
      const { boundaryNonce, prefixProvided, ...layout } = JSON.parse(
        row.layout,
      ) as ModelInputLayout & {
        boundaryNonce?: string;
        prefixProvided?: string;
      };
      return {
        step: row.step,
        system: row.system,
        instructions: JSON.parse(row.instructions) as string[],
        ...(typeof prefixProvided === 'string' && { prefixProvided }),
        ...(row.provided !== null && { provided: row.provided }),
        ...(typeof boundaryNonce === 'string' && { boundaryNonce }),
        tools: JSON.parse(row.tools) as ToolDescriptor[],
        layout,
        createdAt: row.created_at,
      };
    });
  }
}
