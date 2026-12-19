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
  aiChatDelegationAutoApprovePermission,
  aiChatSessionReadPermission,
} from './permissions';

describe('aiChatSessionReadPermission', () => {
  it('is the resource permission for reading a session', () => {
    expect(aiChatSessionReadPermission).toEqual({
      type: 'resource',
      name: 'ai-chat.session.read',
      attributes: { action: 'read' },
      resourceType: 'ai-chat-session',
    });
  });
});

describe('aiChatDelegationAutoApprovePermission', () => {
  it('is the basic permission for automatic delegation approval', () => {
    expect(aiChatDelegationAutoApprovePermission).toEqual({
      type: 'basic',
      name: 'ai-chat.delegation.auto-approve',
      attributes: {},
    });
  });
});
