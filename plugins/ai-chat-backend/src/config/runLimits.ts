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

import type { Config } from '@backstage/config';
import { positiveInt } from './readers';

const DEFAULT_MAX_STEPS = 10;
const DEFAULT_CONTEXT_TOKEN_BUDGET = 100_000;
const DEFAULT_KEEP_RECENT_STEPS = 6;
const DEFAULT_MAX_TOOL_CALLS_PER_RUN = 30;
const DEFAULT_RUN_TIMEOUT_SECONDS = 300;
const DEFAULT_MAX_TOOL_CALLS_PER_STEP = 8;
const DEFAULT_READ_CONCURRENCY = 4;
const DEFAULT_TOOL_TIMEOUT_SECONDS = 60;
const DEFAULT_RUNS_PER_USER = 3;
/** See `aiChat.concurrentRunsLimit` in `config.d.ts` for how it was found. */
const DEFAULT_CONCURRENT_RUNS_LIMIT = 10;
/**
 * The shortest life that `auth.backstageTokenExpiration` allows for the token
 * of a user. A run works with the token of the request that started it or
 * continued it after an approval, so it stays within this (V-06).
 */
const MAX_RUN_TIMEOUT_SECONDS = 600;
const DEFAULT_APPROVAL_TIMEOUT_SECONDS = 86400;
const MIN_APPROVAL_TIMEOUT_SECONDS = 60;
const MAX_APPROVAL_TIMEOUT_SECONDS = 2592000;

/** How long a run may work and how much it may do. */
export type RunLimitSettings = {
  maxSteps: number;
  /** Most tool calls the model requests in one run. */
  maxToolCallsPerRun: number;
  /** Most tool calls the model requests in one step (P-05). */
  maxToolCallsPerStep: number;
  /** Read-only calls of one step that run at the same time (P-01). */
  readConcurrency: number;
  /** Seconds one tool call may take (P-02). */
  toolTimeoutSeconds: number;
  /** Runs one user may have going on at the same time (P-05). */
  runsPerUser: number;
  /** Runs this backend runs at the same time; 0 runs none (only the API). */
  concurrentRunsLimit: number;
  /** How much the model gets of a long session (H-09). */
  context: { tokenBudget: number; keepRecentSteps: number };
  /** Seconds a run may wait in `waiting_approval` before expiring. */
  approvalTimeoutSeconds: number;
};

/** Seconds of working time of one run, without the wait for approvals. */
export function readRunTimeoutSeconds(config: Config): number {
  return positiveInt(
    config,
    'runTimeoutSeconds',
    DEFAULT_RUN_TIMEOUT_SECONDS,
    1,
    MAX_RUN_TIMEOUT_SECONDS,
  );
}

export function readRunLimits(config: Config): RunLimitSettings {
  return {
    maxSteps: positiveInt(config, 'maxSteps', DEFAULT_MAX_STEPS),
    maxToolCallsPerRun: positiveInt(
      config,
      'maxToolCallsPerRun',
      DEFAULT_MAX_TOOL_CALLS_PER_RUN,
    ),
    maxToolCallsPerStep: positiveInt(
      config,
      'maxToolCallsPerStep',
      DEFAULT_MAX_TOOL_CALLS_PER_STEP,
    ),
    readConcurrency: positiveInt(
      config,
      'readConcurrency',
      DEFAULT_READ_CONCURRENCY,
    ),
    toolTimeoutSeconds: positiveInt(
      config,
      'toolTimeoutSeconds',
      DEFAULT_TOOL_TIMEOUT_SECONDS,
      1,
      MAX_RUN_TIMEOUT_SECONDS,
    ),
    runsPerUser: positiveInt(config, 'runsPerUser', DEFAULT_RUNS_PER_USER),
    concurrentRunsLimit: positiveInt(
      config,
      'concurrentRunsLimit',
      DEFAULT_CONCURRENT_RUNS_LIMIT,
      0,
    ),
    context: {
      tokenBudget: positiveInt(
        config,
        'context.tokenBudget',
        DEFAULT_CONTEXT_TOKEN_BUDGET,
      ),
      keepRecentSteps: positiveInt(
        config,
        'context.keepRecentSteps',
        DEFAULT_KEEP_RECENT_STEPS,
      ),
    },
    approvalTimeoutSeconds: positiveInt(
      config,
      'approvalTimeoutSeconds',
      DEFAULT_APPROVAL_TIMEOUT_SECONDS,
      MIN_APPROVAL_TIMEOUT_SECONDS,
      MAX_APPROVAL_TIMEOUT_SECONDS,
    ),
  };
}
