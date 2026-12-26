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

import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { screen } from '@testing-library/react';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { aiChatApiRef } from '../../api';
import { call, detail, items, mockApi, run, user } from '../../testData';
import { ChatPageContent } from '../ChatPage';

export function Where() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="where">{`${location.pathname}${location.search}`}</div>
      <button type="button" onClick={() => navigate(-1)}>
        Browser back
      </button>
    </>
  );
}

export function renderPage(
  api: ReturnType<typeof mockApi>,
  entry = '/ai-chat',
  more: Array<readonly [never, never]> = [],
) {
  return renderInTestApp(
    <TestApiProvider apis={[[aiChatApiRef, api], ...more]}>
      <Routes>
        <Route
          path="/ai-chat/*"
          element={
            <>
              <ChatPageContent />
              <Where />
            </>
          }
        />
      </Routes>
    </TestApiProvider>,
    { routeEntries: [entry] },
  );
}

export const where = () => screen.getByTestId('where').textContent;
export const tools = [
  { id: 'read', title: 'Read', default: true, egress: false },
  { id: 'write', title: 'Write', default: false, egress: true },
];

export const waitingDetail = detail({
  run: run('waiting_approval'),
  awaitingDecision: ['c1'],
  items: items(
    user('restart payments'),
    { kind: 'agent_message', text: 'I will restart it.' },
    call('c1'),
  ),
});
