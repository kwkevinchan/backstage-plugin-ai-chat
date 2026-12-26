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

import type { Clock } from '@kwkevinchan/ai-chat-harness';
import type { ExternalThread } from '../ports';

/** Where the conversation is on the other side, as this turn knows it. */
export class ThreadPointer {
  private changed = false;

  constructor(
    private thread: ExternalThread | undefined,
    private readonly owner: { sessionId: string; runtimeId: string },
    private readonly clock: Clock,
  ) {}

  get runtimeId(): string {
    return this.owner.runtimeId;
  }

  get current(): ExternalThread | undefined {
    return this.thread;
  }

  /** The thread to store, or `undefined` when this turn did not change it. */
  get toStore(): ExternalThread | undefined {
    return this.changed ? this.thread : undefined;
  }

  update(patch: {
    externalConversationId?: string;
    externalTaskId?: string;
    awaitingInput?: boolean;
    state?: Record<string, unknown>;
  }): void {
    const before = this.thread;
    this.thread = {
      ...this.owner,
      externalConversationId:
        patch.externalConversationId ?? before?.externalConversationId,
      externalTaskId: patch.externalTaskId ?? before?.externalTaskId,
      awaitingInput: patch.awaitingInput ?? before?.awaitingInput ?? false,
      state: patch.state ?? before?.state,
      updatedAt: this.clock.now().toISOString(),
    };
    this.changed = true;
  }
}
