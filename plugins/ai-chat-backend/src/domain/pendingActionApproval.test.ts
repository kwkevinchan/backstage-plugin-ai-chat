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

import type { CallContext } from '@kwkevinchan/ai-chat-harness';
import {
  readPendingActionApproval,
  withPendingActionApproval,
} from './pendingActionApproval';

const ctx: CallContext = {
  sessionId: 's1',
  runId: 'r1',
  principal: { userRef: 'user:default/jane' },
};

const approval = {
  actionId: 'pa-1',
  approvedBy: 'user:default/jane',
  approvedAt: '2026-01-01T00:00:00.000Z',
};

describe('pending-action approval carrier', () => {
  it('round-trips a well-formed approval on CallContext', () => {
    const wrapped = withPendingActionApproval(ctx, approval);
    expect(readPendingActionApproval(wrapped)).toEqual(approval);
    expect(readPendingActionApproval(ctx)).toBeUndefined();
  });

  it('ignores a missing carrier and a string-keyed forgery', () => {
    expect(readPendingActionApproval(ctx)).toBeUndefined();
    const forged = {
      ...ctx,
      'ai-chat.pendingActionApproval': approval,
    };
    expect(readPendingActionApproval(forged)).toBeUndefined();
  });

  it('ignores empty actionId, approvedBy, or approvedAt', () => {
    for (const broken of [
      { ...approval, actionId: '' },
      { ...approval, approvedBy: '' },
      { ...approval, approvedAt: '' },
    ]) {
      expect(
        readPendingActionApproval(withPendingActionApproval(ctx, broken)),
      ).toBeUndefined();
    }
  });
});
