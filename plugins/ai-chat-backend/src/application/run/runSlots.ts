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

import { BackendBusy } from '../../domain';
import type { RunTelemetry } from '../RunTelemetry';

/**
 * A place for one run on this backend (`RunSupervisor.reserve`). The run that
 * `launch` starts with it holds it until its status is written. A caller that
 * does not launch gives it back with `release`; after `launch`, `release` does
 * nothing.
 */
export interface RunSlot {
  release(): void;
}

/** The seconds a client waits before it asks again when this backend is full. */
export const BUSY_RETRY_AFTER_SECONDS = 3;

export class Slot implements RunSlot {
  private state: 'reserved' | 'launched' | 'free' = 'reserved';

  constructor(private readonly onFree: () => void) {}

  release(): void {
    if (this.state === 'reserved') this.free();
  }

  /** `launch` takes the place over; the loop frees it. */
  take(): void {
    if (this.state !== 'reserved') {
      throw new Error('A place for a run can start one run only');
    }
    this.state = 'launched';
  }

  free(): void {
    if (this.state === 'free') return;
    this.state = 'free';
    this.onFree();
  }
}

/**
 * The places of this backend (`aiChat.concurrentRunsLimit`). A place is taken
 * in the same turn as the count, so requests that come in at the same time
 * never take more places than there are.
 */
export class RunSlots {
  /** The places that are taken: reserved, or held by a loop. */
  private taken = 0;

  constructor(
    /** 0 gives no place. No limit when `undefined`. */
    private readonly limit: number | undefined,
    private readonly telemetry?: Pick<RunTelemetry, 'runPlace' | 'runRefused'>,
  ) {}

  /** Throws `BackendBusy` when every place is taken. */
  reserve(): Slot {
    if (this.limit !== undefined && this.taken >= this.limit) {
      this.telemetry?.runRefused();
      throw new BackendBusy(BUSY_RETRY_AFTER_SECONDS);
    }
    this.taken += 1;
    this.telemetry?.runPlace(1);
    return new Slot(() => {
      this.taken -= 1;
      this.telemetry?.runPlace(-1);
    });
  }
}
