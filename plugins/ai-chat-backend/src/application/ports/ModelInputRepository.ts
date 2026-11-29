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
  ModelInputLog,
  StepModelInput,
} from '@kwkevinchan/ai-chat-harness';

/** The record of the model input of a step, as it was stored (D-34). */
export type StoredModelInput = StepModelInput & { createdAt: string };

/**
 * Where the records of the model inputs are kept (D-34). The loop writes them
 * (`ModelInputLog`); the owner of the session reads those of a run.
 */
export interface ModelInputRepository extends ModelInputLog {
  /** The records of the steps of run `runId` of the session, by step. */
  listOfRun(sessionId: string, runId: string): Promise<StoredModelInput[]>;
}
