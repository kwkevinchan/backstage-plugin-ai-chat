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
import { readAiChatConfig } from './config';

const llm = { baseUrl: 'https://llm.test/v1/', model: 'm' };
const KEY = Buffer.alloc(32, 4).toString('base64url');

describe('aiChat.tokenExchange', () => {
  it('stays off and ignores extra settings when the switch is off', () => {
    const config = readAiChatConfig(
      mockServices.rootConfig({
        data: {
          aiChat: {
            llm,
            tokenExchange: { enabled: false, clientSecret: 'left-alone' },
          },
        },
      }),
    );
    expect(config.tokenExchange).toEqual({
      enabled: false,
      ticketTtlSeconds: 300,
      timeoutMs: 10000,
      temporalPluginId: 'temporal',
      reauthSignal: 'reauth',
    });
  });

  it('reads the endpoint from a base URL and realm when the switch is on', () => {
    const config = readAiChatConfig(
      mockServices.rootConfig({
        data: {
          aiChat: {
            llm,
            tokenExchange: {
              enabled: true,
              baseUrl: 'https://keycloak.example/',
              realm: 'demo realm',
              clientId: 'exchange',
              clientSecret: 'secret',
              audience: 'orchestrator',
              encryptionKey: KEY,
            },
          },
        },
      }),
    );
    expect(config.tokenExchange.enabled).toBe(true);
    expect(config.tokenExchange.tokenUrl).toBe(
      'https://keycloak.example/realms/demo%20realm/protocol/openid-connect/token',
    );
    expect(config.tokenExchange.encryptionKey).toEqual(Buffer.alloc(32, 4));
  });

  it('fails startup when a required setting is missing or the key is not 32 bytes', () => {
    const read = (tokenExchange: { [key: string]: string | boolean }) =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: { aiChat: { llm, tokenExchange } },
        }),
      );
    expect(() =>
      read({
        enabled: true,
        clientId: 'c',
        clientSecret: 's',
        audience: 'a',
        encryptionKey: KEY,
      }),
    ).toThrow(/tokenUrl/);
    expect(() =>
      read({
        enabled: true,
        tokenUrl: 'https://keycloak.example/token',
        baseUrl: 'https://keycloak.example',
        clientId: 'c',
        clientSecret: 's',
        audience: 'a',
        encryptionKey: KEY,
      }),
    ).toThrow(/cannot be combined/);
    expect(() =>
      read({
        enabled: true,
        tokenUrl: 'https://keycloak.example/token',
        clientId: 'c',
        clientSecret: 's',
        audience: 'a',
        encryptionKey: Buffer.from('short').toString('base64'),
      }),
    ).toThrow(/encryptionKey/);
  });
});
