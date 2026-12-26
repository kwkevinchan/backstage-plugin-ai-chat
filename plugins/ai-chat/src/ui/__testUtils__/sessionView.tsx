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

import { screen } from '@testing-library/react';
import { renderInTestApp } from '@backstage/test-utils';
import {
  answer,
  call,
  detail,
  items,
  mockApi,
  openStream,
  run,
  streamResponse,
  user,
} from '../../testData';
import { SessionView } from '../SessionView';

export const queued = (id: string, text: string, position = 1) => ({
  id,
  position,
  text,
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
});

export const running = () =>
  detail({ run: run('running'), items: items(user('start the work')) });
export const waiting = () =>
  detail({
    run: run('waiting_approval'),
    awaitingDecision: ['c1'],
    items: items(user('restart payments'), call('c1')),
  });
export const paused = () =>
  detail({
    items: items(user('first'), answer('stopped', 1)),
    queue: {
      items: [queued('q1', 'send this next'), queued('q2', 'and then this', 2)],
      paused: true,
    },
  });

export async function open(
  api: ReturnType<typeof mockApi>,
  d: ReturnType<typeof detail>,
) {
  // A run that goes on is followed through a stream that stays open.
  if (d.run?.status === 'running') {
    api.follow.mockResolvedValue(openStream().response);
  }
  await renderInTestApp(<SessionView api={api} detail={d} toolsets={[]} />, {
    routeEntries: ['/ai-chat/s-1'],
  });
  return screen.getByLabelText('Message');
}

/** Object URLs in jsdom, which has none: each is `blob:<n>`, and revokes are recorded. */
export function stubObjectUrls() {
  let next = 0;
  const create = jest.fn(() => {
    next += 1;
    return `blob:${next}`;
  });
  const revoke = jest.fn();
  Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
  return { create, revoke };
}

export const answerStream = () =>
  streamResponse([
    { type: 'start', messageId: 'run_r-2' },
    { type: 'finish', finishReason: 'stop' },
  ]);
