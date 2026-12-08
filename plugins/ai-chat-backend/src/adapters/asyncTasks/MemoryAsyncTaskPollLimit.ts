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

/** Most user and source pairs kept before the idle ones are dropped. */
const MAX_KEYS = 10_000;

/**
 * A per-process count of status reads for one user and one source. Each
 * backend process counts for itself, so with N replicas a user may read up to
 * N times the limit in a minute. The map is cleaned of idle users and has an
 * upper bound.
 */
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
    if (this.hits.size >= MAX_KEYS && !this.hits.has(key)) this.sweep(start);
    const recent = (this.hits.get(key) ?? []).filter(at => at >= start);
    if (recent.length >= limit) {
      this.hits.delete(key);
      this.hits.set(key, recent);
      return false;
    }
    recent.push(this.now());
    this.hits.delete(key);
    this.hits.set(key, recent);
    return true;
  }

  /** Drops the pairs with no read in the last minute, then the oldest. */
  private sweep(start: number): void {
    for (const [key, times] of this.hits) {
      if ((times[times.length - 1] ?? 0) < start) this.hits.delete(key);
    }
    // Map keeps insertion order, and `take` re-inserts the key it updates.
    while (this.hits.size >= MAX_KEYS) {
      const oldest = this.hits.keys().next();
      if (oldest.done) break;
      this.hits.delete(oldest.value);
    }
  }
}
