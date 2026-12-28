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

import { mockServices } from '@backstage/backend-test-utils';
import { InputError } from '@backstage/errors';
import { readA2ATargetsFromConfig } from './actions';
import { readA2AAgentsFromConfig } from './config';

const options = {
  agentCardUrl: 'https://agent.example.com',
  auth: { type: 'oauth2-token-exchange', audience: 'bot' },
};

describe('oauth2-token-exchange', () => {
  it('is refused at startup for an action target', () => {
    const config = mockServices.rootConfig({
      data: { aiChat: { a2a: { targets: { bot: options } } } },
    });
    expect(() => readA2ATargetsFromConfig(config)).toThrow(InputError);
    expect(() => readA2ATargetsFromConfig(config)).toThrow(
      /aiChat\.a2a\.targets\.bot\.auth\.type "oauth2-token-exchange" is not supported/,
    );
  });

  it('is accepted for an agent with runtime a2a', () => {
    const config = mockServices.rootConfig({
      data: {
        aiChat: {
          agents: { bot: { runtime: 'a2a', runtimeOptions: options } },
        },
      },
    });
    expect(readA2AAgentsFromConfig(config).bot.auth).toEqual(options.auth);
  });
});
