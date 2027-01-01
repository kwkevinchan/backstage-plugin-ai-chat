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
import { readDelegationConfig, warnOfUnmarkedDcrTokens } from './delegation';
import {
  DEFAULT_DELEGATION_OFFLINE_READ_SCOPES,
  DEFAULT_DELEGATION_OFFLINE_WRITE_SCOPES,
} from './delegationAuth';

const ENCRYPTION_KEY = Buffer.alloc(32, 0x22).toString('base64');
const GRANT_SECRET = 'delegation-grant-signing-secret-32b';

describe('readDelegationConfig', () => {
  it('defaults to disabled and inactive when omitted', () => {
    const root = new ConfigReader({ aiChat: {} });
    const cfg = readDelegationConfig(root);
    expect(cfg.enabled).toBe(false);
    expect(cfg.active).toBe(false);
    expect(cfg.maxChainsPerUser).toBe(2);
    expect(cfg.maxStepsPerChain).toBe(10);
    expect(cfg.deny).toEqual([]);
    expect(cfg.denyEntities).toEqual([]);
    expect(cfg.defaults).toEqual({
      planTtlSeconds: 7200,
      approvalTimeoutSeconds: 86_400,
    });
    expect(cfg.circuitBreaker).toEqual({
      maxBlockedCalls: 3,
      autoApproveCooldownHours: 24,
    });
    expect(cfg.upperBound.budget.maxSteps).toBe(10);
    expect(cfg.autoApprove.allowedTools).toEqual([]);
    expect(cfg.autoApprove.directWriteTools).toEqual([]);
    expect(cfg.grant).toBeUndefined();
    expect(cfg.offlineAuth).toBeUndefined();
  });

  it('reads the timeout and the reasoning effort of the plan draft', () => {
    const read = (delegation: object) =>
      readDelegationConfig(
        new ConfigReader({
          aiChat: { delegation: { enabled: true, ...delegation } },
        }),
      );
    expect(read({}).draftTimeoutSeconds).toBe(20);
    expect(read({})).not.toHaveProperty('draftReasoningEffort');
    expect(
      read({ draftTimeoutSeconds: 90, draftReasoningEffort: 'low' }),
    ).toMatchObject({ draftTimeoutSeconds: 90, draftReasoningEffort: 'low' });
    expect(() => read({ draftTimeoutSeconds: 601 })).toThrow(
      /aiChat\.delegation\.draftTimeoutSeconds/,
    );
    expect(() => read({ draftReasoningEffort: 'huge' })).toThrow(
      /aiChat\.delegation\.draftReasoningEffort must be one of/,
    );
  });

  it('reads the workflows as full entity references', () => {
    const read = (workflows: string[]) =>
      readDelegationConfig(
        new ConfigReader({
          aiChat: { delegation: { enabled: true, workflows } },
        }),
      ).workflows;
    expect(read(['TemporalWorkflow:code-change'])).toEqual([
      'temporalworkflow:default/code-change',
    ]);
    expect(() => read(['code-change'])).toThrow(
      /aiChat\.delegation\.workflows entries must be full entity references/,
    );
    expect(() => read(['temporalworkflow:default/*'])).toThrow(
      /cannot contain wildcards/,
    );
  });

  it('accepts an http(s) URL, a site path or a template as workflowUiBaseUrl', () => {
    const read = (workflowUiBaseUrl: string) =>
      readDelegationConfig(
        new ConfigReader({
          aiChat: { delegation: { enabled: true, workflowUiBaseUrl } },
        }),
      ).workflowUiBaseUrl;
    for (const value of [
      'https://temporal.example.com/namespaces/default',
      '/temporal/namespaces/{namespace}/workflows/{workflowId}/runs/{runId}',
      'https://backstage.example.com/temporal/namespaces/{namespace}/workflows/{workflowId}',
    ]) {
      expect(read(value)).toBe(value);
    }
    for (const value of [
      '//evil.com',
      '/\\evil.com',
      ['javascript', 'alert(1)'].join(':'),
      'data:text/html,x',
      '/temporal path',
      'temporal/workflows',
    ]) {
      expect(() => read(value)).toThrow('workflowUiBaseUrl');
    }
  });

  it('activates when enabled with grant, offlineAuth (baseUrl + realm), denyEntities, and workflowUiBaseUrl', () => {
    const root = new ConfigReader({
      app: { baseUrl: 'http://localhost:3000/' },
      backend: { baseUrl: 'http://localhost:7007/' },
      aiChat: {
        delegation: {
          enabled: true,
          maxChainsPerUser: 4,
          maxStepsPerChain: 8,
          deny: ['scaffolder:*'],
          denyEntities: ['component:default/prod-*', 'system:default/payments'],
          workflowUiBaseUrl: 'https://temporal.example.com/namespaces/default/',
          grant: {
            secret: GRANT_SECRET,
            audience: 'code-agent-worker',
            action: 'temporal:start-workflow',
            ttlSeconds: 180,
          },
          offlineAuth: {
            enabled: true,
            baseUrl: 'https://kc.example.com/',
            realm: 'demo',
            clientId: 'orchestrator',
            clientSecret: 'orch-secret',
            encryptionKey: ENCRYPTION_KEY,
          },
        },
      },
    });
    const cfg = readDelegationConfig(root);
    expect(cfg.enabled).toBe(true);
    expect(cfg.active).toBe(true);
    expect(cfg.disabledReason).toBeUndefined();
    expect(cfg.maxChainsPerUser).toBe(4);
    expect(cfg.maxStepsPerChain).toBe(8);
    expect(cfg.deny).toEqual(['scaffolder:*']);
    expect(cfg.denyEntities).toEqual([
      'component:default/prod-*',
      'system:default/payments',
    ]);
    expect(cfg.workflowUiBaseUrl).toBe(
      'https://temporal.example.com/namespaces/default',
    );
    expect(cfg.grant).toEqual({
      secret: GRANT_SECRET,
      audience: 'code-agent-worker',
      action: 'temporal:start-workflow',
      ttlSeconds: 180,
    });
    expect(cfg.offlineAuth).toMatchObject({
      enabled: true,
      authorizationUrl:
        'https://kc.example.com/realms/demo/protocol/openid-connect/auth',
      tokenUrl:
        'https://kc.example.com/realms/demo/protocol/openid-connect/token',
      clientId: 'orchestrator',
      clientSecret: 'orch-secret',
      redirectUri:
        'http://localhost:7007/api/ai-chat/delegations/oauth/callback',
      readScopes: [...DEFAULT_DELEGATION_OFFLINE_READ_SCOPES],
      writeScopes: [...DEFAULT_DELEGATION_OFFLINE_WRITE_SCOPES],
      ticketTtlSeconds: 300,
      frontendReturnBaseUrl: 'http://localhost:3000',
    });
    expect(cfg.offlineAuth?.encryptionKey.length).toBe(32);
  });

  it('supports explicit offlineAuth authorizationUrl and tokenUrl and rejects mixing with baseUrl/realm', () => {
    const valid = new ConfigReader({
      aiChat: {
        delegation: {
          enabled: true,
          offlineAuth: {
            enabled: true,
            authorizationUrl: 'https://idp.example/oauth/authorize',
            tokenUrl: 'https://idp.example/oauth/token',
            clientId: 'orch',
            clientSecret: 'secret',
            redirectUri:
              'https://backstage.example/api/ai-chat/delegations/oauth/callback',
            encryptionKey: ENCRYPTION_KEY,
            readScopes: ['openid', 'offline_access', 'backstage-actions:read'],
            writeScopes: ['backstage-actions:write'],
          },
        },
      },
    });
    const cfg = readDelegationConfig(valid);
    expect(cfg.offlineAuth?.authorizationUrl).toBe(
      'https://idp.example/oauth/authorize',
    );
    expect(cfg.offlineAuth?.tokenUrl).toBe('https://idp.example/oauth/token');
    expect(cfg.offlineAuth?.readScopes).toEqual([
      'openid',
      'offline_access',
      'backstage-actions:read',
    ]);

    const mixed = new ConfigReader({
      aiChat: {
        delegation: {
          enabled: true,
          offlineAuth: {
            enabled: true,
            baseUrl: 'https://kc.example',
            realm: 'demo',
            authorizationUrl: 'https://idp.example/oauth/authorize',
            tokenUrl: 'https://idp.example/oauth/token',
            clientId: 'orch',
            clientSecret: 'secret',
            redirectUri: 'https://backstage.example/callback',
            encryptionKey: ENCRYPTION_KEY,
          },
        },
      },
    });
    expect(() => readDelegationConfig(mixed)).toThrow(
      /cannot be combined with/,
    );
  });

  it('validates grant secret length and offlineAuth encryptionKey size', () => {
    const shortSecret = new ConfigReader({
      aiChat: {
        delegation: {
          enabled: true,
          grant: { secret: 'too-short' },
        },
      },
    });
    expect(() => readDelegationConfig(shortSecret)).toThrow(
      /at least 32 bytes/,
    );

    const shortKey = new ConfigReader({
      aiChat: {
        delegation: {
          enabled: true,
          offlineAuth: {
            enabled: true,
            baseUrl: 'https://kc.example',
            realm: 'demo',
            clientId: 'orch',
            clientSecret: 'secret',
            redirectUri: 'https://backstage.example/callback',
            encryptionKey: Buffer.alloc(16, 1).toString('base64'),
          },
        },
      },
    });
    expect(() => readDelegationConfig(shortKey)).toThrow(/32 bytes/);
  });

  it('reads one-line tool summaries, and rejects empty or long ones', () => {
    const read = (toolSummaries: Record<string, string>) =>
      readDelegationConfig(
        new ConfigReader({
          aiChat: { delegation: { enabled: true, toolSummaries } },
        }),
      ).toolSummaries;
    expect(read({ 'jira:search': ' Finds\n issues ' })).toEqual({
      'jira:search': 'Finds issues',
    });
    expect(read({})).toEqual({});
    expect(() => read({ 'jira:search': ' ' })).toThrow(/toolSummaries/);
    expect(() => read({ 'jira:search': 'x'.repeat(201) })).toThrow(
      /1 to 200 characters/,
    );
  });

  it('accepts unlimited budgets, and keeps the defaults of the other values', () => {
    const cfg = readDelegationConfig(
      new ConfigReader({
        aiChat: {
          delegation: {
            enabled: true,
            maxStepsPerChain: 'unlimited',
            upperBound: {
              budget: { maxTotalTokens: 'unlimited', maxSteps: 20 },
            },
            autoApprove: { maxBudget: { maxToolCalls: 'unlimited' } },
          },
        },
      }),
    );
    expect(cfg.maxStepsPerChain).toBe('unlimited');
    expect(cfg.upperBound.budget).toEqual({
      maxTotalTokens: 'unlimited',
      maxToolCalls: 40,
      maxSteps: 20,
      maxWallClockSeconds: 7200,
    });
    expect(cfg.autoApprove.maxBudget).toEqual({
      maxTotalTokens: 30_000,
      maxToolCalls: 'unlimited',
      maxSteps: 5,
      maxWallClockSeconds: 1800,
    });
  });

  it.each([0, 1001, 'none'])('rejects maxStepsPerChain %p', value => {
    const tooManySteps = new ConfigReader({
      aiChat: {
        delegation: { enabled: true, maxStepsPerChain: value },
      },
    });
    expect(() => readDelegationConfig(tooManySteps)).toThrow(
      /maxStepsPerChain/,
    );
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
    expect(() => readDelegationConfig(wildcardAllowed)).toThrow(/wildcard|\*/i);

    const wildcardDirect = new ConfigReader({
      aiChat: {
        delegation: {
          enabled: true,
          autoApprove: { directWriteTools: ['*'] },
        },
      },
    });
    expect(() => readDelegationConfig(wildcardDirect)).toThrow(/wildcard|\*/i);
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
    expect(() => readDelegationConfig(untagged)).toThrow(
      /toolCategories|category/i,
    );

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
      expect(() => readDelegationConfig(cfg)).toThrow(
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
    expect(() => readDelegationConfig(allowedForbidden)).toThrow(/merge/i);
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
    const cfg = readDelegationConfig(valid);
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
    expect(() => readDelegationConfig(exceedsChain)).toThrow(/maxSteps/);
  });

  const DCR_CIMD_SWITCHES = [
    'experimentalDynamicClientRegistration',
    'clientIdMetadataDocuments',
    'experimentalClientIdMetadataDocuments',
  ];

  it.each(DCR_CIMD_SWITCHES)(
    'warns about auth.%s without delegation when tokens may omit ent',
    name => {
      const warnings = (auth: object, aiChat: object = {}) => {
        const logger = { warn: jest.fn() };
        warnOfUnmarkedDcrTokens(new ConfigReader({ auth, aiChat }), logger);
        return logger.warn.mock.calls;
      };
      const warned = (auth: object) => warnings(auth).length;
      expect(warned({ [name]: { enabled: true } })).toBe(1);
      expect(warnings({ [name]: { enabled: true } })[0][0]).toContain(
        'auth.omitIdentityTokenOwnershipClaim: false',
      );
      // With delegation on, its `disabledReason` is the one message.
      expect(
        warnings(
          { [name]: { enabled: true } },
          { delegation: { enabled: true } },
        ),
      ).toHaveLength(0);
      expect(
        warned({
          [name]: { enabled: true },
          omitIdentityTokenOwnershipClaim: true,
        }),
      ).toBe(1);
      expect(
        warned({
          [name]: { enabled: true },
          omitIdentityTokenOwnershipClaim: false,
        }),
      ).toBe(0);
      expect(warned({ [name]: { enabled: false } })).toBe(0);
    },
  );

  it.each(DCR_CIMD_SWITCHES)(
    'stays inactive when auth.%s is enabled and tokens may omit ent',
    name => {
      for (const omit of [undefined, true]) {
        const cfg = readDelegationConfig(
          new ConfigReader({
            auth: {
              [name]: { enabled: true },
              ...(omit !== undefined && {
                omitIdentityTokenOwnershipClaim: omit,
              }),
            },
            aiChat: { delegation: { enabled: true } },
          }),
        );
        expect(cfg.enabled).toBe(true);
        expect(cfg.active).toBe(false);
        expect(cfg.disabledReason).toMatch(/DCR\/CIMD/);
        expect(cfg.disabledReason).toContain(
          'auth.omitIdentityTokenOwnershipClaim: false',
        );
      }
    },
  );

  it.each(DCR_CIMD_SWITCHES)(
    'activates with auth.%s enabled when tokens keep ent',
    name => {
      const cfg = readDelegationConfig(
        new ConfigReader({
          app: { baseUrl: 'http://localhost:3000' },
          backend: { baseUrl: 'http://localhost:7007' },
          auth: {
            [name]: { enabled: true },
            omitIdentityTokenOwnershipClaim: false,
          },
          aiChat: {
            delegation: {
              enabled: true,
              offlineAuth: {
                enabled: true,
                baseUrl: 'https://kc.example.com',
                realm: 'demo',
                clientId: 'orchestrator',
                clientSecret: 'orch-secret',
                encryptionKey: ENCRYPTION_KEY,
              },
            },
          },
        }),
      );
      expect(cfg.active).toBe(true);
      expect(cfg.disabledReason).toBeUndefined();
    },
  );

  it('stays inactive when offlineAuth is missing or disabled', () => {
    const withoutOfflineAuth = new ConfigReader({
      aiChat: { delegation: { enabled: true } },
    });
    const cfg = readDelegationConfig(withoutOfflineAuth);
    expect(cfg.enabled).toBe(true);
    expect(cfg.active).toBe(false);
    expect(cfg.disabledReason).toMatch(/offlineAuth/i);
  });
});
