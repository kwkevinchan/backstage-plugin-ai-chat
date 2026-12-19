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

import { ConfigReader } from '@backstage/config';
import { readDelegationConfig } from './delegationConfig';
import { readTokenExchange } from './tokenExchangeConfig';

const ORCHESTRATOR_KEY = Buffer.alloc(32, 0x11).toString('base64');
const DELEGATION_KEY = Buffer.alloc(32, 0x22).toString('base64');

function orchestratorEnabledConfig() {
  return {
    enabled: true,
    tokenUrl:
      'https://kc.example.com/realms/demo/protocol/openid-connect/token',
    clientId: 'orchestrator',
    clientSecret: 'orch-secret',
    audience: 'orchestrator',
    encryptionKey: ORCHESTRATOR_KEY,
  };
}

describe('readDelegationConfig', () => {
  it('defaults to disabled and inactive when omitted', () => {
    const root = new ConfigReader({ aiChat: {} });
    const te = readTokenExchange(root);
    const cfg = readDelegationConfig(root, te);
    expect(cfg.enabled).toBe(false);
    expect(cfg.active).toBe(false);
    expect(cfg.tokenExchange).toBeUndefined();
    expect(cfg.maxChainsPerUser).toBe(2);
    expect(cfg.maxDepth).toBe(2);
    expect(cfg.maxStepsPerChain).toBe(10);
    expect(cfg.renewal).toEqual({
      intervalSeconds: 600,
      renewBeforeIdleSeconds: 900,
    });
    expect(cfg.backstageTokenBufferSeconds).toBe(30);
  });

  it('stays inactive with a safe warning reason when aiChat.tokenExchange is disabled', () => {
    const root = new ConfigReader({
      aiChat: {
        delegation: {
          enabled: true,
          tokenExchange: {
            tokenUrl:
              'https://kc.example.com/realms/demo/protocol/openid-connect/token',
            clientId: 'ai-chat-delegation',
            clientSecret: 'del-secret',
            audience: 'ai-chat-delegation',
            encryptionKey: DELEGATION_KEY,
          },
        },
      },
    });
    const te = readTokenExchange(root);
    const cfg = readDelegationConfig(root, te);
    expect(cfg.enabled).toBe(true);
    expect(cfg.active).toBe(false);
    expect(cfg.disabledReason).toContain('aiChat.tokenExchange.enabled');
    expect(cfg.tokenExchange).toBeUndefined();
  });

  it('stays inactive when delegation.tokenExchange is omitted', () => {
    const root = new ConfigReader({
      aiChat: {
        tokenExchange: orchestratorEnabledConfig(),
        delegation: { enabled: true },
      },
    });
    const te = readTokenExchange(root);
    const cfg = readDelegationConfig(root, te);
    expect(cfg.enabled).toBe(true);
    expect(cfg.active).toBe(false);
    expect(cfg.disabledReason).toContain('aiChat.delegation.tokenExchange');
  });

  it('stays inactive when clientId matches aiChat.tokenExchange.clientId', () => {
    const root = new ConfigReader({
      aiChat: {
        tokenExchange: orchestratorEnabledConfig(),
        delegation: {
          enabled: true,
          tokenExchange: {
            tokenUrl:
              'https://kc.example.com/realms/demo/protocol/openid-connect/token',
            clientId: 'orchestrator',
            clientSecret: 'del-secret',
            audience: 'orchestrator',
            encryptionKey: DELEGATION_KEY,
          },
        },
      },
    });
    const te = readTokenExchange(root);
    const cfg = readDelegationConfig(root, te);
    expect(cfg.enabled).toBe(true);
    expect(cfg.active).toBe(false);
    expect(cfg.disabledReason).toContain('clientId');
    expect(cfg.disabledReason).not.toContain('del-secret');
  });

  it('stays inactive when encryptionKey matches aiChat.tokenExchange.encryptionKey', () => {
    const root = new ConfigReader({
      aiChat: {
        tokenExchange: orchestratorEnabledConfig(),
        delegation: {
          enabled: true,
          tokenExchange: {
            tokenUrl:
              'https://kc.example.com/realms/demo/protocol/openid-connect/token',
            clientId: 'ai-chat-delegation',
            clientSecret: 'del-secret',
            audience: 'ai-chat-delegation',
            encryptionKey: ORCHESTRATOR_KEY,
          },
        },
      },
    });
    const te = readTokenExchange(root);
    const cfg = readDelegationConfig(root, te);
    expect(cfg.enabled).toBe(true);
    expect(cfg.active).toBe(false);
    expect(cfg.disabledReason).toContain('encryptionKey');
    expect(cfg.disabledReason).not.toContain(ORCHESTRATOR_KEY);
  });

  it('stays inactive when subDelegation.clientId matches aiChat.tokenExchange.clientId', () => {
    const root = new ConfigReader({
      aiChat: {
        tokenExchange: orchestratorEnabledConfig(),
        delegation: {
          enabled: true,
          tokenExchange: {
            tokenUrl:
              'https://kc.example.com/realms/demo/protocol/openid-connect/token',
            clientId: 'ai-chat-delegation',
            clientSecret: 'del-secret',
            audience: 'ai-chat-delegation',
            encryptionKey: DELEGATION_KEY,
          },
          subDelegation: {
            clientId: 'orchestrator',
            clientSecret: 'sub-secret',
            audience: 'orchestrator',
          },
        },
      },
    });
    const te = readTokenExchange(root);
    const cfg = readDelegationConfig(root, te);
    expect(cfg.active).toBe(false);
    expect(cfg.disabledReason).toContain('subDelegation.clientId');
  });

  it('activates with an independent client and derives revocationUrl from baseUrl + realm', () => {
    const root = new ConfigReader({
      aiChat: {
        tokenExchange: orchestratorEnabledConfig(),
        delegation: {
          enabled: true,
          maxDepth: 2,
          maxStepsPerChain: 8,
          tokenExchange: {
            baseUrl: 'https://kc.example.com/',
            realm: 'demo',
            clientId: 'ai-chat-delegation',
            clientSecret: 'del-secret',
            audience: 'ai-chat-delegation',
            encryptionKey: DELEGATION_KEY,
          },
          subDelegation: {
            scopes: ['email', 'profile'],
          },
          renewal: {
            intervalSeconds: 300,
            renewBeforeIdleSeconds: 600,
          },
          backstageTokenBufferSeconds: 45,
        },
      },
    });
    const te = readTokenExchange(root);
    const cfg = readDelegationConfig(root, te);
    expect(cfg.enabled).toBe(true);
    expect(cfg.active).toBe(true);
    expect(cfg.disabledReason).toBeUndefined();
    expect(cfg.maxDepth).toBe(2);
    expect(cfg.maxStepsPerChain).toBe(8);
    expect(cfg.tokenExchange).toMatchObject({
      tokenUrl:
        'https://kc.example.com/realms/demo/protocol/openid-connect/token',
      revocationUrl:
        'https://kc.example.com/realms/demo/protocol/openid-connect/revoke',
      clientId: 'ai-chat-delegation',
      clientSecret: 'del-secret',
      audience: 'ai-chat-delegation',
      timeoutMs: 10_000,
    });
    expect(cfg.tokenExchange?.encryptionKey.length).toBe(32);
    expect(cfg.subDelegation).toEqual({ scopes: ['email', 'profile'] });
    expect(cfg.renewal).toEqual({
      intervalSeconds: 300,
      renewBeforeIdleSeconds: 600,
    });
    expect(cfg.backstageTokenBufferSeconds).toBe(45);
  });

  it('rejects maxDepth > 2 and maxStepsPerChain > 10 hard ceilings', () => {
    const tooDeep = new ConfigReader({
      aiChat: {
        tokenExchange: orchestratorEnabledConfig(),
        delegation: { enabled: true, maxDepth: 3 },
      },
    });
    expect(() =>
      readDelegationConfig(tooDeep, readTokenExchange(tooDeep)),
    ).toThrow(/maxDepth/);

    const tooManySteps = new ConfigReader({
      aiChat: {
        tokenExchange: orchestratorEnabledConfig(),
        delegation: { enabled: true, maxStepsPerChain: 11 },
      },
    });
    expect(() =>
      readDelegationConfig(tooManySteps, readTokenExchange(tooManySteps)),
    ).toThrow(/maxStepsPerChain/);
  });

  it('reads defaults for scheduler, plan TTL, upperBound, autoApprove, circuitBreaker, and pendingActions', () => {
    const root = new ConfigReader({ aiChat: {} });
    const cfg = readDelegationConfig(root, readTokenExchange(root));
    expect(cfg.scheduler).toEqual({ dispatchIntervalSeconds: 15 });
    expect(cfg.defaults).toEqual({ planTtlSeconds: 7200 });
    expect(cfg.circuitBreaker).toEqual({
      maxBlockedCalls: 3,
      autoApproveCooldownHours: 24,
    });
    expect(cfg.pendingActions).toEqual({ ttlSeconds: 86_400 });
    expect(cfg.proactiveReport).toEqual({
      enabled: false,
      ssoSessionMaxSeconds: 36_000,
    });
    expect(cfg.upperBound.budget.maxSteps).toBe(10);
    expect(cfg.autoApprove.allowedTools).toEqual([]);
    expect(cfg.autoApprove.directWriteTools).toEqual([]);
  });

  it('rejects wildcards in autoApprove.allowedTools and autoApprove.directWriteTools', () => {
    const wildcardAllowed = new ConfigReader({
      aiChat: {
        delegation: {
          enabled: true,
          autoApprove: { allowedTools: ['github:*'] },
        },
      },
    });
    expect(() =>
      readDelegationConfig(wildcardAllowed, readTokenExchange(wildcardAllowed)),
    ).toThrow(/wildcard|\*/i);

    const wildcardDirect = new ConfigReader({
      aiChat: {
        delegation: {
          enabled: true,
          autoApprove: { directWriteTools: ['*'] },
        },
      },
    });
    expect(() =>
      readDelegationConfig(wildcardDirect, readTokenExchange(wildcardDirect)),
    ).toThrow(/wildcard|\*/i);
  });

  it('rejects untagged tools and merge/deploy/permission categories in autoApprove.directWriteTools', () => {
    const untagged = new ConfigReader({
      aiChat: {
        delegation: {
          enabled: true,
          autoApprove: {
            directWriteTools: ['jira:create-issue'],
          },
        },
      },
    });
    expect(() =>
      readDelegationConfig(untagged, readTokenExchange(untagged)),
    ).toThrow(/toolCategories|category/i);

    for (const forbidden of ['merge', 'deploy', 'permission']) {
      const cfg = new ConfigReader({
        aiChat: {
          delegation: {
            enabled: true,
            toolCategories: { 'tool:danger': forbidden },
            autoApprove: {
              directWriteTools: ['tool:danger'],
            },
          },
        },
      });
      expect(() => readDelegationConfig(cfg, readTokenExchange(cfg))).toThrow(
        new RegExp(forbidden, 'i'),
      );
    }

    const allowedForbidden = new ConfigReader({
      aiChat: {
        delegation: {
          enabled: true,
          toolCategories: { 'github:merge-pr': 'merge' },
          autoApprove: {
            allowedTools: ['github:merge-pr'],
          },
        },
      },
    });
    expect(() =>
      readDelegationConfig(
        allowedForbidden,
        readTokenExchange(allowedForbidden),
      ),
    ).toThrow(/merge/i);
  });

  it('accepts properly tagged safe directWriteTools in autoApprove and enforces maxSteps bounds', () => {
    const valid = new ConfigReader({
      aiChat: {
        delegation: {
          enabled: true,
          maxStepsPerChain: 6,
          toolCategories: {
            'jira:add-comment': 'comment',
          },
          upperBound: {
            allowedTools: ['catalog:*', 'jira:add-comment'],
            directWriteTools: ['jira:add-comment'],
            budget: { maxSteps: 6 },
          },
          autoApprove: {
            allowedTools: ['catalog:get-entity', 'jira:add-comment'],
            directWriteTools: ['jira:add-comment'],
            maxBudget: { maxSteps: 4 },
          },
        },
      },
    });
    const cfg = readDelegationConfig(valid, readTokenExchange(valid));
    expect(cfg.autoApprove.directWriteTools).toEqual(['jira:add-comment']);
    expect(cfg.upperBound.budget.maxSteps).toBe(6);
    expect(cfg.autoApprove.maxBudget.maxSteps).toBe(4);

    const exceedsChain = new ConfigReader({
      aiChat: {
        delegation: {
          enabled: true,
          maxStepsPerChain: 4,
          upperBound: { budget: { maxSteps: 5 } },
        },
      },
    });
    expect(() =>
      readDelegationConfig(exceedsChain, readTokenExchange(exceedsChain)),
    ).toThrow(/maxSteps/);
  });

  it('stays inactive when Backstage experimental DCR or CIMD OIDC endpoints are enabled', () => {
    const baseDelegation = {
      enabled: true,
      tokenExchange: {
        tokenUrl:
          'https://kc.example.com/realms/demo/protocol/openid-connect/token',
        clientId: 'ai-chat-delegation',
        clientSecret: 'del-secret',
        audience: 'ai-chat-delegation',
        encryptionKey: DELEGATION_KEY,
      },
    };
    const withDcr = new ConfigReader({
      auth: { experimentalDynamicClientRegistration: { enabled: true } },
      aiChat: {
        tokenExchange: orchestratorEnabledConfig(),
        delegation: baseDelegation,
      },
    });
    const dcrCfg = readDelegationConfig(withDcr, readTokenExchange(withDcr));
    expect(dcrCfg.enabled).toBe(true);
    expect(dcrCfg.active).toBe(false);
    expect(dcrCfg.disabledReason).toMatch(/DCR|CIMD/i);

    const withCimd = new ConfigReader({
      auth: { clientIdMetadataDocuments: { enabled: true } },
      aiChat: {
        tokenExchange: orchestratorEnabledConfig(),
        delegation: baseDelegation,
      },
    });
    const cimdCfg = readDelegationConfig(withCimd, readTokenExchange(withCimd));
    expect(cimdCfg.enabled).toBe(true);
    expect(cimdCfg.active).toBe(false);

    const withExpCimd = new ConfigReader({
      auth: { experimentalClientIdMetadataDocuments: { enabled: true } },
      aiChat: {
        tokenExchange: orchestratorEnabledConfig(),
        delegation: baseDelegation,
      },
    });
    const expCimdCfg = readDelegationConfig(
      withExpCimd,
      readTokenExchange(withExpCimd),
    );
    expect(expCimdCfg.enabled).toBe(true);
    expect(expCimdCfg.active).toBe(false);
    expect(expCimdCfg.disabledReason).toMatch(/DCR|CIMD/i);
    expect(cimdCfg.disabledReason).toMatch(/DCR|CIMD/i);
  });
});
