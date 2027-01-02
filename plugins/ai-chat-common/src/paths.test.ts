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

import { chatPaths, messageIdOfRun } from './paths';

const ID = 'a/b';
const SUB = 'c d';

describe('chatPaths', () => {
  it('gives the public routes, with each id encoded', () => {
    const routes: Array<[string, string]> = [
      [chatPaths.sessions(), '/sessions'],
      [chatPaths.inputConfig(), '/input-config'],
      [chatPaths.toolsets(), '/toolsets'],
      [chatPaths.shareRecipients(), '/share-recipients'],
      [chatPaths.expiredSessions(), '/expired-sessions'],
      [chatPaths.expiredSession(ID), '/expired-sessions/a%2Fb'],
      [chatPaths.forkExpiredSession(ID), '/expired-sessions/a%2Fb/fork'],
      [chatPaths.session(ID), '/sessions/a%2Fb'],
      [chatPaths.runs(ID), '/sessions/a%2Fb/runs'],
      [chatPaths.cancelRun(ID, SUB), '/sessions/a%2Fb/runs/c%20d/cancel'],
      [chatPaths.retryRun(ID, SUB), '/sessions/a%2Fb/runs/c%20d/retry'],
      [
        chatPaths.modelInputs(ID, SUB),
        '/sessions/a%2Fb/runs/c%20d/model-inputs',
      ],
      [chatPaths.insertMessage(ID, SUB), '/sessions/a%2Fb/runs/c%20d/messages'],
      [
        chatPaths.decision(ID, SUB),
        '/sessions/a%2Fb/tool-calls/c%20d/decision',
      ],
      [chatPaths.attachments(ID), '/sessions/a%2Fb/attachments'],
      [chatPaths.attachment(ID, SUB), '/sessions/a%2Fb/attachments/c%20d'],
      [chatPaths.queue(ID), '/sessions/a%2Fb/queue'],
      [chatPaths.queuedMessage(ID, SUB), '/sessions/a%2Fb/queue/c%20d'],
      [
        chatPaths.insertQueuedMessage(ID, SUB),
        '/sessions/a%2Fb/queue/c%20d/insert',
      ],
      [
        chatPaths.sendQueuedNow(ID, SUB),
        '/sessions/a%2Fb/queue/c%20d/send-now',
      ],
      [chatPaths.queueOrder(ID), '/sessions/a%2Fb/queue/order'],
      [chatPaths.queueResume(ID), '/sessions/a%2Fb/queue/resume'],
      [chatPaths.resume(ID), '/sessions/a%2Fb/resume'],
      [chatPaths.stream(ID), '/sessions/a%2Fb/stream'],
      [chatPaths.shares(ID), '/sessions/a%2Fb/shares'],
      [chatPaths.share(ID, SUB), '/sessions/a%2Fb/shares/c%20d'],
      [chatPaths.forkSession(ID), '/sessions/a%2Fb/fork'],
      [chatPaths.tools(ID), '/sessions/a%2Fb/tools'],
      [chatPaths.backgroundTasks(), '/background-tasks'],
      [chatPaths.asyncTasks(ID), '/sessions/a%2Fb/async-tasks'],
      [chatPaths.asyncTask(ID, SUB), '/sessions/a%2Fb/async-tasks/c%20d'],
      [
        chatPaths.reauthAsyncTask(ID, SUB),
        '/sessions/a%2Fb/async-tasks/c%20d/reauth',
      ],
      [chatPaths.delegations(ID), '/sessions/a%2Fb/delegations'],
      [chatPaths.delegationDraft(ID), '/sessions/a%2Fb/delegations/draft'],
      [chatPaths.delegationDrafts(ID), '/sessions/a%2Fb/delegations/drafts'],
      [
        chatPaths.authorizeDelegationDraft(ID, SUB),
        '/sessions/a%2Fb/delegations/drafts/c%20d/authorize',
      ],
      [
        chatPaths.confirmDelegationDraft(ID, SUB),
        '/sessions/a%2Fb/delegations/drafts/c%20d/confirm',
      ],
      [
        chatPaths.rejectDelegationDraft(ID, SUB),
        '/sessions/a%2Fb/delegations/drafts/c%20d/reject',
      ],
      [
        chatPaths.approveDelegationStep(ID, SUB),
        '/sessions/a%2Fb/delegations/c%20d/approve-step',
      ],
      [
        chatPaths.appendDelegationMessage(ID, SUB),
        '/sessions/a%2Fb/delegations/c%20d/messages',
      ],
      [
        chatPaths.stopDelegation(ID, SUB),
        '/sessions/a%2Fb/delegations/c%20d/stop',
      ],
    ];
    expect(routes.map(([path]) => path)).toEqual(
      routes.map(([, expected]) => expected),
    );
    // Every route is in the table.
    expect(routes).toHaveLength(Object.keys(chatPaths).length);
  });
});

describe('messageIdOfRun', () => {
  it('is the same id for every stream of a run', () => {
    expect(messageIdOfRun('r-1')).toBe('run_r-1');
  });
});
