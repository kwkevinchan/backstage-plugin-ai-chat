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

import type { ExecutionPlan } from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** The single definition of done of a proactive report. */
export const PROACTIVE_REPORT_DOD =
  'Report the result of this asynchronous task to the user.';

/** Id of the single step of a proactive-report plan. */
export const PROACTIVE_REPORT_STEP_ID = 'report';

/** Fixed budget of a proactive report: one read, one reply. */
export const PROACTIVE_REPORT_BUDGET = {
  maxTotalTokens: 20_000,
  maxToolCalls: 3,
  maxSteps: 1,
  maxWallClockSeconds: 600,
} as const;

/** Tool input bound to one task: only primitive values, never nested data. */
export type BoundStatusInput = Readonly<
  Record<string, string | number | boolean>
>;

/**
 * Builds the fixed execution plan of a proactive report. It has one step, may
 * call only the read-only status action of the task's source, and has no write
 * tools. It is not drafted by a model.
 */
export function buildProactiveReportPlan(input: {
  statusToolId: string;
  taskId: string;
  ttlSeconds: number;
  expiresAt: string;
}): ExecutionPlan {
  return {
    goal: `Report the result of asynchronous task ${input.taskId}`.slice(
      0,
      500,
    ),
    steps: [
      {
        id: PROACTIVE_REPORT_STEP_ID,
        title: 'Report the task result',
        dod: PROACTIVE_REPORT_DOD,
      },
    ],
    allowedTools: [input.statusToolId],
    directWriteTools: [],
    budget: { ...PROACTIVE_REPORT_BUDGET },
    ttlSeconds: input.ttlSeconds,
    expiresAt: input.expiresAt,
  };
}

/**
 * Whether a call's input is exactly the input bound to a proactive report's
 * task: every bound key with the same value and no other keys. This keeps a
 * report run from reading any task other than the one it reports on.
 */
export function matchesBoundStatusInput(
  callInput: Readonly<Record<string, unknown>>,
  bound: BoundStatusInput,
): boolean {
  const callKeys = Object.keys(callInput);
  const boundKeys = Object.keys(bound);
  if (callKeys.length !== boundKeys.length) return false;
  return boundKeys.every(key => callInput[key] === bound[key]);
}
