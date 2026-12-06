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

import { aiChatHarnessExtensionPoint } from './extensionPoint';
import { DEFAULT_MODEL_PROVIDER } from './modelProvider';

describe('aiChatHarnessExtensionPoint', () => {
  it('is the extension point ai-chat.harness', () => {
    expect(String(aiChatHarnessExtensionPoint)).toBe(
      'extensionPoint{ai-chat.harness}',
    );
  });

  it('names the built-in model provider openai-compatible', () => {
    expect(DEFAULT_MODEL_PROVIDER).toBe('openai-compatible');
  });
});
