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

import {
  modelInputOfRecord,
  type Item,
  type ItemLog,
  type ModelInput,
  type PromptOverrides,
  type SeqRange,
} from '@kwkevinchan/ai-chat-harness';
import { RunNotFound, type Principal } from '../../domain';
import type {
  AccessControl,
  ModelInputRepository,
  RunRepository,
  SessionRepository,
  ShareRepository,
  StoredModelInput,
} from '../ports';
import { authorizeOwnerRead } from '../sessionRead';

/**
 * The model input of one step, made again from the log and its record, with
 * what the budget did to it.
 */
export type StepModelInputView = {
  record: StoredModelInput;
  input: ModelInput;
  /** The calls in the input whose output was shortened to one line. */
  shortenedOutputs: number;
  /** The user messages in the input whose images were left out. */
  imagesLeftOut: number;
};

const inRanges = (ranges: readonly SeqRange[], seq: number) =>
  ranges.some(([from, to]) => seq >= from && seq <= to);

/** The smallest `seq` the records of a run read from the log. */
function firstSeqOf(records: readonly StoredModelInput[]): number {
  let first = Infinity;
  for (const { layout } of records) {
    for (const [from] of layout.items) first = Math.min(first, from);
    if (layout.summarySeq !== undefined) {
      first = Math.min(first, layout.summarySeq);
    }
  }
  return Number.isFinite(first) ? first : 1;
}

function viewOf(
  items: readonly Item[],
  record: StoredModelInput,
  prompts?: PromptOverrides,
): StepModelInputView {
  const input = modelInputOfRecord(items, record, prompts);
  const { layout } = record;
  const answered = new Set(
    input.messages.flatMap(message =>
      message.role === 'tool' ? [message.callId] : [],
    ),
  );
  let shortenedOutputs = 0;
  let imagesLeftOut = 0;
  for (const item of items) {
    if (!inRanges(layout.items, item.seq)) continue;
    if (
      item.kind === 'tool_call' &&
      answered.has(item.callId) &&
      inRanges(layout.shortened, item.seq)
    ) {
      shortenedOutputs++;
    } else if (
      item.kind === 'user_message' &&
      inRanges(layout.imagesLeftOut, item.seq) &&
      !inRanges(layout.omitted, item.seq)
    ) {
      imagesLeftOut++;
    }
  }
  return { record, input, shortenedOutputs, imagesLeftOut };
}

/**
 * The owner reads what the model got in each step of a run (D-34). A sharee
 * gets nothing of it: the use case asks for the owner, and the router answers
 * `NotSessionOwner` with 404.
 */
export class ListModelInputs {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      shares: ShareRepository;
      access: AccessControl;
      runs: RunRepository;
      items: ItemLog;
      modelInputs: ModelInputRepository;
      prompts?: PromptOverrides;
    },
  ) {}

  /**
   * Throws `NotSessionOwner`, also when the policy denies
   * `ai-chat.session.read`, and `RunNotFound` for a run of another session.
   */
  async execute(input: {
    principal: Principal;
    sessionId: string;
    runId: string;
  }): Promise<StepModelInputView[]> {
    const { runs, items, modelInputs, prompts } = this.deps;
    const session = await authorizeOwnerRead(
      this.deps,
      input.sessionId,
      input.principal,
    );
    const run = await runs.get(input.runId);
    if (run.sessionId !== session.id) throw new RunNotFound(input.runId);
    const records = await modelInputs.listOfRun(session.id, run.id);
    if (records.length === 0) return [];
    const log = await items.read(session.id, {
      afterSeq: firstSeqOf(records) - 1,
    });
    return records.map(record => viewOf(log, record, prompts));
  }
}
