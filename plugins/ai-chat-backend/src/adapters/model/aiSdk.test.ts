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
  createAnthropic,
  createAzure,
  createGoogle,
  createOpenAI,
  createOpenAICompatible,
  jsonSchema,
  streamText,
} from './aiSdk';

describe('AI SDK CJS/ESM boundary', () => {
  it('loads streamText, jsonSchema and the built-in provider creators from this CJS package', () => {
    expect(typeof streamText).toBe('function');
    expect(typeof jsonSchema).toBe('function');
    expect(typeof createOpenAICompatible).toBe('function');
    expect(typeof createOpenAI).toBe('function');
    expect(typeof createAnthropic).toBe('function');
    expect(typeof createAzure).toBe('function');
    expect(typeof createGoogle).toBe('function');

    const compatible = createOpenAICompatible({
      name: 'test',
      apiKey: 'test-key',
      baseURL: 'http://127.0.0.1:9/v1',
    });
    expect(typeof compatible.chatModel).toBe('function');
    expect(typeof createOpenAI({ apiKey: 'test-key' }).languageModel).toBe(
      'function',
    );
    expect(typeof createAnthropic({ apiKey: 'test-key' }).languageModel).toBe(
      'function',
    );
    expect(
      typeof createAzure({
        apiKey: 'test-key',
        baseURL: 'http://127.0.0.1:9/openai',
      }).languageModel,
    ).toBe('function');
    expect(typeof createGoogle({ apiKey: 'test-key' }).languageModel).toBe(
      'function',
    );
  });
});
