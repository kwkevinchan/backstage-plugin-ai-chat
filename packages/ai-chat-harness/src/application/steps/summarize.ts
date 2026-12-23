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
  buildSummaryInput,
  sizeOfModelInput,
  type Item,
  type RunUsage,
  type SummaryPlan,
} from '../../domain';
import type { HarnessEvent } from '../events';
import type { ModelFinishReason } from '../ports/ModelClient';
import type { ModelCallOutcome } from '../ports/RunObserver';
import type { AdvanceRunDeps, AdvanceRunRequest } from '../types';
import { untilAborted } from './abortable';
import {
  abortedOutcome,
  countTokens,
  errorStatusOf,
  msSince,
  observeModelCall,
  usageOf,
} from './observe';

/**
 * How the summary step ended: the `summary` item is written (`written`, with
 * the item), the model call failed or gave no text (`failed`, nothing is
 * written), or the signal aborted (`aborted`, nothing is written).
 */
export type SummarizeResult =
  | { status: 'written'; item: Item }
  | { status: 'failed' }
  | { status: 'aborted' };

/**
 * The longest summary that is written, in characters. A model that does not
 * keep to the length would otherwise make every step need a new summary.
 */
export const SUMMARY_MAX_CHARS = 4000;

/**
 * Makes the summary of the old steps in `plan` with a model call (H-09) and
 * writes it as a `summary` item: a new item at the end of the log, so the
 * items it covers stay as they are (A-05).
 *
 * The call uses the model of the run with no tools, the signal of the run (so
 * the deadline ends it) and the same budget as the steps. A failure of the
 * call, or an answer with no text, does not fail the run: the step reports
 * `summary.failed`, and the caller goes on without a summary. An abort ends
 * the step without a trace in the log. Errors of the log (`LeaseLost`) are
 * thrown, as everywhere in the loop. The call is measured as the summary
 * before `step`, and the tokens it reported are added to `usage`.
 */
export async function* summarize(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  plan: SummaryPlan,
  step: number,
  usage: RunUsage,
): AsyncGenerator<HarnessEvent, SummarizeResult> {
  yield { type: 'summary.started', coversUpToSeq: plan.coversUpToSeq };

  const input = buildSummaryInput(plan, req.budget, deps.prompts);
  const startedAt = deps.clock.now().getTime();
  let reported: { inputTokens: number; outputTokens: number } | undefined;
  let finishReason: ModelFinishReason | undefined;
  const observe = (outcome: ModelCallOutcome, errorStatus?: number) => {
    countTokens(usage, reported);
    observeModelCall(deps, req, {
      purpose: 'summary',
      step,
      durationMs: msSince(deps, startedAt),
      outcome,
      ...(finishReason !== undefined && { finishReason }),
      ...(errorStatus !== undefined && { errorStatus }),
      ...reported,
      toolCallsRequested: 0,
      context: sizeOfModelInput(input, req.budget),
    });
  };
  let text = '';
  try {
    for await (const chunk of untilAborted(
      req.model.stream(input, {
        signal: req.signal,
        sessionId: req.ctx.sessionId,
        runId: req.ctx.runId,
      }),
      req.signal,
    )) {
      // The request offers no tools, so a call in the answer is ignored.
      // A `length` finish is not a failure: the text is kept, cut to
      // SUMMARY_MAX_CHARS. An `interrupted` failure throws and is caught below.
      if (chunk.type === 'text') text += chunk.text;
      else if (chunk.type === 'usage') reported = usageOf(chunk) ?? reported;
      else if (chunk.type === 'finish') finishReason = chunk.reason;
    }
  } catch (error) {
    if (req.signal.aborted) {
      observe(abortedOutcome(req.signal));
      return { status: 'aborted' };
    }
    observe('failed', errorStatusOf(error));
    yield { type: 'summary.failed', cause: error };
    return { status: 'failed' };
  }
  if (req.signal.aborted) {
    observe(abortedOutcome(req.signal));
    return { status: 'aborted' };
  }

  const summary = text.trim().slice(0, SUMMARY_MAX_CHARS);
  observe(summary.length === 0 ? 'empty' : 'ok');
  if (summary.length === 0) {
    yield { type: 'summary.failed' };
    return { status: 'failed' };
  }

  const [item] = await deps.items.append(
    req.ctx.sessionId,
    [{ kind: 'summary', coversUpToSeq: plan.coversUpToSeq, text: summary }],
    req.fence,
  );
  yield { type: 'item.completed', item };
  return { status: 'written', item };
}
