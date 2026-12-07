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

import type { AsyncTaskPollLimiter } from '../../application/ports/AsyncTasks';

/** A per-process count of status reads for one user and one source. */
export class MemoryAsyncTaskPollLimit implements AsyncTaskPollLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly perMinute: ReadonlyMap<string, number>,
    private readonly now: () => number = Date.now,
  ) {}

  take(userRef: string, sourceId: string): boolean {
    const limit = this.perMinute.get(sourceId) ?? 60;
    const key = `${userRef}\0${sourceId}`;
    const start = this.now() - 60_000;
    const recent = (this.hits.get(key) ?? []).filter(at => at >= start);
    if (recent.length >= limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(this.now());
    this.hits.set(key, recent);
    return true;
  }
}
