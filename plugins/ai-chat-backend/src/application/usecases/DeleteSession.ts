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
  DelegationAlreadyActive,
  RunAlreadyActive,
  type Principal,
} from '../../domain';
import { assertOwnerCanRead } from '../sessionRead';
import type { AccessControl, RunRepository, SessionRepository } from '../ports';

/**
 * Deletes a session of the signed-in user with its runs, items, queued
 * messages and images. A session with an active run (`RunAlreadyActive`) or an
 * active delegation (`DelegationAlreadyActive`) is refused.
 */
export class DeleteSession {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      access: Pick<AccessControl, 'canReadSession'>;
      runs: RunRepository;
      hasActiveDelegation?: (sessionId: string) => Promise<boolean>;
    },
  ) {}

  async execute(input: {
    principal: Principal;
    sessionId: string;
  }): Promise<void> {
    const { sessions, runs } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    if (await runs.findActive(input.sessionId)) {
      throw new RunAlreadyActive(input.sessionId);
    }
    if (
      this.deps.hasActiveDelegation &&
      (await this.deps.hasActiveDelegation(input.sessionId))
    ) {
      throw new DelegationAlreadyActive(input.sessionId);
    }
    await sessions.delete(input.sessionId);
  }
}
