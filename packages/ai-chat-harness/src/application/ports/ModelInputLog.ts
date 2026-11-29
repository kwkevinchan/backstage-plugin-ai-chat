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

import type { ModelInputRecord } from '../../domain';
import type { RunFence } from './ItemLog';

/**
 * The record of the model input of one step of a run (D-34).
 *
 * @public
 */
export type StepModelInput = ModelInputRecord & { step: number };

/**
 * Keeps what the log cannot give again of each model input (D-34): the loop
 * gives it the record of a step before it calls the model, and waits for it.
 * What it throws ends the call as an error of the log does.
 *
 * @public
 */
export interface ModelInputLog {
  /**
   * Stores the record of step `input.step` of the run of `fence`, in place of
   * one stored for that step before. Throws `LeaseLost` when the fence is not
   * the lease holder of its run.
   */
  record(
    sessionId: string,
    input: StepModelInput,
    fence: RunFence,
  ): Promise<void>;
}
