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
import type { JsonObject } from '@backstage/types';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { parse } from 'yaml';
import { ConfigAgentCatalog } from '../adapters/backstage/ConfigAgentCatalog';
import { readAiChatConfig } from '.';
import { disabledPromptNotices } from './prompts';

const llm = { baseUrl: 'https://llm.test/v1/', model: 'm' };

describe('readAiChatConfig', () => {
  it('reads the settings and applies the defaults', () => {
    const config = readAiChatConfig(
      mockServices.rootConfig({ data: { aiChat: { llm } } }),
    );
    expect(config).toEqual({
      llm: {
        provider: 'openai-compatible',
        baseUrl: 'https://llm.test/v1',
        apiKey: undefined,
        model: 'm',
        timeoutMs: 120000,
        maxRetries: 2,
        images: false,
        parallelToolCalls: false,
        reportUsage: true,
        reasoning: false,
      },
      models: new Map(),
      embeddings: new Map(),
      maxSteps: 10,
      maxToolCallsPerRun: 30,
      maxToolCallsPerStep: 8,
      readConcurrency: 4,
      toolTimeoutSeconds: 60,
      runsPerUser: 3,
      concurrentRunsLimit: 10,
      runTimeoutSeconds: 300,
      approvalTimeoutSeconds: 86400,
      context: { tokenBudget: 100000, keepRecentSteps: 6 },
      input: {
        insertMaxPerRun: 5,
        queueMaxMessages: 5,
        images: {
          maxPerMessage: 4,
          maxBytes: 5242880,
          maxBytesPerInput: 20971520,
          maxPendingPerSession: 12,
          tokensPerImage: 1600,
        },
        references: { maxPerMessage: 5 },
        pageSnapshot: { enabled: true, maxChars: 6000 },
      },
      systemPrompt: undefined,
      maxToolOutputChars: 20000,
      toolOutput: [],
      writesPerMinute: undefined,
      sharing: {
        live: { enabled: true, defaultHours: 24, maxHours: 72 },
        signedInUsers: { enabled: true },
        recipients: [{ kind: 'User' }, { kind: 'Group' }],
      },
      retentionDays: 90,
      expiredSessions: { store: 'none' },
      notifications: { linkPath: '/ai-chat' },
      skills: {
        directories: [],
        catalog: { enabled: false, cacheTtlSeconds: 300 },
      },
      attachments: { store: 'database' },
      asyncTasks: { sources: [] },
      tokenExchange: {
        enabled: false,
        ticketTtlSeconds: 300,
        timeoutMs: 10000,
        temporalPluginId: 'temporal',
        reauthSignal: 'reauth',
      },
      delegation: {
        enabled: false,
        active: false,
        maxChainsPerUser: 2,
        maxStepsPerChain: 10,
        draftTimeoutSeconds: 20,
        defaults: {
          planTtlSeconds: 7200,
          approvalTimeoutSeconds: 86400,
        },
        toolCategories: {},
        toolSummaries: {},
        deny: [],
        denyEntities: [],
        workflows: [],
        upperBound: {
          allowedTools: [],
          directWriteTools: [],
          maxPlanTtlSeconds: 28800,
          budget: {
            maxTotalTokens: 500000,
            maxToolCalls: 40,
            maxSteps: 10,
            maxWallClockSeconds: 7200,
          },
        },
        autoApprove: {
          allowedTools: [],
          directWriteTools: [],
          maxPlanTtlSeconds: 3600,
          maxBudget: {
            maxTotalTokens: 30000,
            maxToolCalls: 15,
            maxSteps: 5,
            maxWallClockSeconds: 1800,
          },
        },
        circuitBreaker: {
          maxBlockedCalls: 3,
          autoApproveCooldownHours: 24,
        },
      },
      quickPrompts: [],
      toolLoading: {
        alwaysLoad: [],
        hints: {},
        maxLoadedTools: 40,
      },
      pageContext: { routes: [] },
      title: { timeoutSeconds: 8, externalRuntime: 'truncate' },
    });
  });

  it('reads the models (X-09): llm is default, models are the others, with their capabilities and rate limits', () => {
    const config = readAiChatConfig(
      mockServices.rootConfig({
        data: {
          aiChat: {
            llm: { ...llm, parallelToolCalls: true, requestsPerMinute: 30 },
            models: {
              small: {
                baseUrl: 'https://small.test/v1/',
                apiKey: 'k',
                model: 's',
                images: true,
                timeoutSeconds: 10,
              },
            },
          },
        },
      }),
    );
    expect(config.llm).toMatchObject({
      parallelToolCalls: true,
      requestsPerMinute: 30,
    });
    expect([...config.models]).toEqual([
      [
        'small',
        {
          provider: 'openai-compatible',
          baseUrl: 'https://small.test/v1',
          apiKey: 'k',
          model: 's',
          timeoutMs: 10000,
          maxRetries: 2,
          images: true,
          parallelToolCalls: false,
          reportUsage: true,
          reasoning: false,
        },
      ],
    ]);
  });

  it('reads title, reasoning, and contextWindow on llm and models and validates them', () => {
    const config = readAiChatConfig(
      mockServices.rootConfig({
        data: {
          aiChat: {
            llm: {
              ...llm,
              title: 'GPT-5 Mini',
              reasoning: false,
              contextWindow: 128000,
            },
            models: {
              reasoner: {
                ...llm,
                title: 'Claude Reasoning',
                reasoning: true,
                contextWindow: 200000,
              },
            },
          },
        },
      }),
    );
    expect(config.llm).toMatchObject({
      title: 'GPT-5 Mini',
      reasoning: false,
      contextWindow: 128000,
    });
    expect(config.models.get('reasoner')).toMatchObject({
      title: 'Claude Reasoning',
      reasoning: true,
      contextWindow: 200000,
    });
    expect(() =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: { aiChat: { llm: { ...llm, title: '   ' } } },
        }),
      ),
    ).toThrow('aiChat.llm.title must be a non-empty string');
    expect(() =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: { aiChat: { llm: { ...llm, contextWindow: 0 } } },
        }),
      ),
    ).toThrow('aiChat.llm.contextWindow must be a positive integer');
  });

  it('reads provider of each model: openai-compatible by default, and a bad id stops the backend', () => {
    const config = readAiChatConfig(
      mockServices.rootConfig({
        data: {
          aiChat: {
            llm: { ...llm, provider: 'anthropic' },
            models: { small: { ...llm } },
          },
        },
      }),
    );
    expect(config.llm.provider).toBe('anthropic');
    expect(config.models.get('small')?.provider).toBe('openai-compatible');
    expect(() =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: { aiChat: { llm: { ...llm, provider: 'bad id' } } },
        }),
      ),
    ).toThrow('aiChat.llm.provider');
  });

  it('reads reportUsage of each model (O-01): true by default, and a value that is not a boolean stops the backend', () => {
    const read = (aiChat: Record<string, unknown>) =>
      readAiChatConfig(
        mockServices.rootConfig({ data: { aiChat: { llm, ...aiChat } } }),
      );
    const config = read({
      llm: { ...llm, reportUsage: false },
      models: {
        small: { ...llm, reportUsage: false },
        large: { ...llm },
      },
    });
    expect(config.llm.reportUsage).toBe(false);
    expect(config.models.get('small')?.reportUsage).toBe(false);
    expect(config.models.get('large')?.reportUsage).toBe(true);
    expect(() => read({ llm: { ...llm, reportUsage: 3 } })).toThrow(
      'reportUsage',
    );
  });

  it('refuses aiChat.models.default, a bad model id, a bad baseUrl and a requestsPerMinute that is not a positive integer', () => {
    const read = (aiChat: Record<string, unknown>) => () =>
      readAiChatConfig(
        mockServices.rootConfig({ data: { aiChat: { llm, ...aiChat } } }),
      );
    expect(read({ models: { default: llm } })).toThrow(
      'aiChat.models.default: the model default is aiChat.llm; use another id',
    );
    expect(read({ models: { '1x': llm } })).toThrow(
      'aiChat.models.1x: the id must start with a letter',
    );
    const long = `m${'x'.repeat(64)}`;
    expect(read({ models: { [long]: llm } })).toThrow(
      'has at most 64 characters',
    );
    expect(() =>
      read({ models: { [`m${'x'.repeat(63)}`]: llm } })(),
    ).not.toThrow();
    expect(read({ models: { small: { ...llm, baseUrl: 'ftp://x' } } })).toThrow(
      'aiChat.models.small.baseUrl must start with http:// or https://',
    );
    expect(
      read({ models: { small: { ...llm, requestsPerMinute: 0 } } }),
    ).toThrow(
      'aiChat.models.small.requestsPerMinute must be a positive integer',
    );
    expect(read({ llm: { ...llm, requestsPerMinute: 1.5 } })).toThrow(
      'aiChat.llm.requestsPerMinute must be a positive integer',
    );
  });

  it('reads maxRetries and refuses a value outside 0 to 5', () => {
    const read = (aiChat: Record<string, unknown>) =>
      readAiChatConfig(
        mockServices.rootConfig({ data: { aiChat: { llm, ...aiChat } } }),
      );
    expect(read({}).llm.maxRetries).toBe(2);
    expect(read({ llm: { ...llm, maxRetries: 0 } }).llm.maxRetries).toBe(0);
    expect(read({ llm: { ...llm, maxRetries: 5 } }).llm.maxRetries).toBe(5);
    expect(
      read({ models: { small: { ...llm, maxRetries: 0 } } }).models.get('small')
        ?.maxRetries,
    ).toBe(0);
    expect(() => read({ llm: { ...llm, maxRetries: -1 } })).toThrow(
      'aiChat.llm.maxRetries must be an integer of at least 0, got -1',
    );
    expect(() => read({ llm: { ...llm, maxRetries: 1.5 } })).toThrow(
      'aiChat.llm.maxRetries must be an integer of at least 0, got 1.5',
    );
    expect(() => read({ llm: { ...llm, maxRetries: 6 } })).toThrow(
      'aiChat.llm.maxRetries must be at most 5, got 6',
    );
    expect(() =>
      read({ models: { small: { ...llm, maxRetries: -1 } } }),
    ).toThrow(
      'aiChat.models.small.maxRetries must be an integer of at least 0, got -1',
    );
    expect(() =>
      read({ models: { small: { ...llm, maxRetries: 1.5 } } }),
    ).toThrow(
      'aiChat.models.small.maxRetries must be an integer of at least 0, got 1.5',
    );
    expect(() =>
      read({ models: { small: { ...llm, maxRetries: 6 } } }),
    ).toThrow('aiChat.models.small.maxRetries must be at most 5, got 6');
  });

  it('reads the limits of a step, of the tool calls and of the runs of a user (P-02, P-05)', () => {
    const read = (aiChat: Record<string, unknown>) =>
      readAiChatConfig(
        mockServices.rootConfig({ data: { aiChat: { llm, ...aiChat } } }),
      );
    expect(
      read({
        maxToolCallsPerStep: 2,
        readConcurrency: 1,
        toolTimeoutSeconds: 600,
        runsPerUser: 1,
      }),
    ).toMatchObject({
      maxToolCallsPerStep: 2,
      readConcurrency: 1,
      toolTimeoutSeconds: 600,
      runsPerUser: 1,
    });
    expect(() => read({ maxToolCallsPerStep: 0 })).toThrow(
      'aiChat.maxToolCallsPerStep must be a positive integer',
    );
    expect(() => read({ readConcurrency: 0 })).toThrow(
      'aiChat.readConcurrency must be a positive integer',
    );
    expect(() => read({ toolTimeoutSeconds: 601 })).toThrow(
      'aiChat.toolTimeoutSeconds must be at most 600',
    );
    expect(() => read({ runsPerUser: -1 })).toThrow(
      'aiChat.runsPerUser must be a positive integer',
    );
    expect(read({ concurrentRunsLimit: 0 }).concurrentRunsLimit).toBe(0);
    expect(read({}).approvalTimeoutSeconds).toBe(86400);
    expect(read({ approvalTimeoutSeconds: 60 }).approvalTimeoutSeconds).toBe(
      60,
    );
    expect(
      read({ approvalTimeoutSeconds: 2592000 }).approvalTimeoutSeconds,
    ).toBe(2592000);
    expect(() => read({ approvalTimeoutSeconds: 59 })).toThrow(
      'aiChat.approvalTimeoutSeconds must be an integer of at least 60',
    );
    expect(() => read({ approvalTimeoutSeconds: 2592001 })).toThrow(
      'aiChat.approvalTimeoutSeconds must be at most 2592000',
    );
    expect(() => read({ approvalTimeoutSeconds: 60.5 })).toThrow(
      'aiChat.approvalTimeoutSeconds must be an integer of at least 60',
    );
    expect(read({ concurrentRunsLimit: 7 }).concurrentRunsLimit).toBe(7);
    expect(() => read({ concurrentRunsLimit: -1 })).toThrow(
      'aiChat.concurrentRunsLimit must be an integer of at least 0, got -1',
    );
    expect(() => read({ concurrentRunsLimit: 1.5 })).toThrow(
      'aiChat.concurrentRunsLimit must be an integer of at least 0',
    );
  });

  it('reads sharing.live and refuses a life that is not a positive integer or longer than the maximum', () => {
    const read = (sharing?: JsonObject) =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: {
            aiChat: { llm, ...(sharing === undefined ? {} : { sharing }) },
          },
        }),
      ).sharing;
    const recipients = [{ kind: 'User' }, { kind: 'Group' }];
    expect(read()).toEqual({
      live: { enabled: true, defaultHours: 24, maxHours: 72 },
      signedInUsers: { enabled: true },
      recipients,
    });
    expect(read({})).toEqual({
      live: { enabled: true, defaultHours: 24, maxHours: 72 },
      signedInUsers: { enabled: true },
      recipients,
    });
    expect(read({ live: { enabled: false } })).toEqual({
      live: { enabled: false, defaultHours: 24, maxHours: 72 },
      signedInUsers: { enabled: true },
      recipients,
    });
    expect(read({ live: { defaultHours: 12, maxHours: 48 } })).toEqual({
      live: { enabled: true, defaultHours: 12, maxHours: 48 },
      signedInUsers: { enabled: true },
      recipients,
    });
    expect(read({ signedInUsers: { enabled: false } })).toEqual({
      live: { enabled: true, defaultHours: 24, maxHours: 72 },
      signedInUsers: { enabled: false },
      recipients,
    });
    expect(
      read({
        recipients: [
          { kind: 'User' },
          {
            kind: 'Group',
            filter: { 'spec.type': { $in: ['team', 'department'] } },
          },
          { kind: 'System' },
        ],
      }).recipients,
    ).toEqual([
      { kind: 'User' },
      {
        kind: 'Group',
        filter: { 'spec.type': { $in: ['team', 'department'] } },
      },
      { kind: 'System' },
    ]);
    expect(() => read({ recipients: [] })).toThrow(
      'aiChat.sharing.recipients must not be empty',
    );
    expect(() =>
      read({ recipients: [{ kind: 'User' }, { kind: 'user' }] }),
    ).toThrow('aiChat.sharing.recipients lists the kind user more than once');
    expect(() =>
      read({ recipients: [{ kind: 'User', filter: { $all: 'nope' } }] }),
    ).toThrow(
      /aiChat\.sharing\.recipients\[0\]\.filter is not a valid filter predicate/,
    );
    expect(() => read({ live: { defaultHours: 0 } })).toThrow(
      /aiChat\.sharing\.live\.defaultHours must be a positive integer/,
    );
    expect(() => read({ live: { defaultHours: 1.5 } })).toThrow(
      /aiChat\.sharing\.live\.defaultHours must be a positive integer/,
    );
    expect(() => read({ live: { maxHours: 1.5 } })).toThrow(
      /aiChat\.sharing\.live\.maxHours must be a positive integer/,
    );
    expect(() => read({ live: { defaultHours: 80 } })).toThrow(
      /aiChat\.sharing\.live\.defaultHours \(80\) must not be greater than aiChat\.sharing\.live\.maxHours \(72\)/,
    );
    expect(() => read({ live: { maxHours: 10 } })).toThrow(
      /aiChat\.sharing\.live\.defaultHours \(24\) must not be greater than aiChat\.sharing\.live\.maxHours \(10\)/,
    );
  });

  it('reads notifications.linkPath, /ai-chat by default, without a trailing slash, and refuses a value that is not a path', () => {
    const read = (notifications?: JsonObject) =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: {
            aiChat: {
              llm,
              ...(notifications === undefined ? {} : { notifications }),
            },
          },
        }),
      ).notifications;
    expect(read()).toEqual({ linkPath: '/ai-chat' });
    expect(read({})).toEqual({ linkPath: '/ai-chat' });
    expect(read({ linkPath: '/tools/chat' })).toEqual({
      linkPath: '/tools/chat',
    });
    expect(read({ linkPath: ' /tools/chat/ ' })).toEqual({
      linkPath: '/tools/chat',
    });
    for (const linkPath of ['chat', 'https://example.com/chat', '//chat']) {
      expect(() => read({ linkPath })).toThrow(
        /aiChat\.notifications\.linkPath must be a path in the app/,
      );
    }
  });

  it('reads the limits of the inserted and the queued messages, and refuses a value that is not a positive integer', () => {
    const read = (input: JsonObject) =>
      readAiChatConfig(
        mockServices.rootConfig({ data: { aiChat: { llm, input } } }),
      ).input;
    expect(
      read({ insert: { maxPerRun: 2 }, queue: { maxMessages: 9 } }),
    ).toMatchObject({ insertMaxPerRun: 2, queueMaxMessages: 9 });
    expect(() => read({ insert: { maxPerRun: 0 } })).toThrow(
      /aiChat\.input\.insert\.maxPerRun must be a positive integer/,
    );
    expect(() => read({ insert: { maxPerRun: 21 } })).toThrow(
      /aiChat\.input\.insert\.maxPerRun must be at most 20/,
    );
    expect(() => read({ queue: { maxMessages: 1.5 } })).toThrow(
      /aiChat\.input\.queue\.maxMessages must be a positive integer/,
    );
  });

  it('reads input.references.maxPerMessage, 5 by default, and refuses more than 5', () => {
    const read = (input: JsonObject) =>
      readAiChatConfig(
        mockServices.rootConfig({ data: { aiChat: { llm, input } } }),
      ).input.references;
    expect(read({})).toEqual({ maxPerMessage: 5 });
    expect(read({ references: { maxPerMessage: 2 } })).toEqual({
      maxPerMessage: 2,
    });
    expect(() => read({ references: { maxPerMessage: 6 } })).toThrow(
      /aiChat\.input\.references\.maxPerMessage must be at most 5/,
    );
    expect(() => read({ references: { maxPerMessage: 0 } })).toThrow(
      /aiChat\.input\.references\.maxPerMessage must be a positive integer/,
    );
  });

  it('reads input.pageSnapshot with defaults and caps maxChars at 8000', () => {
    const read = (input: JsonObject) =>
      readAiChatConfig(
        mockServices.rootConfig({ data: { aiChat: { llm, input } } }),
      ).input.pageSnapshot;
    expect(read({})).toEqual({ enabled: true, maxChars: 6000 });
    expect(read({ pageSnapshot: { enabled: false, maxChars: 2000 } })).toEqual({
      enabled: false,
      maxChars: 2000,
    });
    expect(() => read({ pageSnapshot: { maxChars: 8001 } })).toThrow(
      /aiChat\.input\.pageSnapshot\.maxChars must be at most 8000/,
    );
    expect(() => read({ pageSnapshot: { maxChars: 0 } })).toThrow(
      /aiChat\.input\.pageSnapshot\.maxChars must be a positive integer/,
    );
  });

  describe('images (IN-01, IN-05, IN-06)', () => {
    const readImages = (images: JsonObject | undefined, llmImages?: boolean) =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: {
            aiChat: {
              llm: {
                ...llm,
                ...(llmImages !== undefined && { images: llmImages }),
              },
              input: { images: images ?? {} },
            },
          },
        }),
      );

    it('leaves the model without images unless the configuration says it reads them', () => {
      expect(readImages(undefined).llm.images).toBe(false);
      expect(readImages(undefined, true).llm.images).toBe(true);
      expect(readImages(undefined, false).llm.images).toBe(false);
    });

    it('reads the limits, and has the defaults of the specification', () => {
      expect(readImages({}).input.images).toEqual({
        maxPerMessage: 4,
        maxBytes: 5 * 1024 * 1024,
        maxBytesPerInput: 20 * 1024 * 1024,
        maxPendingPerSession: 12,
        tokensPerImage: 1600,
      });
      expect(
        readImages({
          maxPerMessage: 2,
          maxBytes: 1000,
          maxBytesPerInput: 5000,
          maxPendingPerSession: 3,
          tokensPerImage: 800,
        }).input.images,
      ).toEqual({
        maxPerMessage: 2,
        maxBytes: 1000,
        maxBytesPerInput: 5000,
        maxPendingPerSession: 3,
        tokensPerImage: 800,
      });
    });

    it('refuses a limit that is not a positive integer', () => {
      for (const key of [
        'maxPerMessage',
        'maxBytes',
        'maxBytesPerInput',
        'maxPendingPerSession',
        'tokensPerImage',
      ]) {
        expect(() => readImages({ [key]: 0 })).toThrow(
          new RegExp(
            `aiChat\\.input\\.images\\.${key} must be a positive integer`,
          ),
        );
        expect(() => readImages({ [key]: 1.5 })).toThrow(
          new RegExp(
            `aiChat\\.input\\.images\\.${key} must be a positive integer`,
          ),
        );
      }
    });

    it('stops the backend when maxBytesPerInput is less than maxPerMessage times maxBytes, and takes it when it is equal', () => {
      expect(() =>
        readImages({
          maxPerMessage: 4,
          maxBytes: 1000,
          maxBytesPerInput: 3999,
        }),
      ).toThrow(
        /maxBytesPerInput \(3999\) must be at least maxPerMessage times maxBytes \(4000\)/,
      );
      expect(
        readImages({ maxPerMessage: 4, maxBytes: 1000, maxBytesPerInput: 4000 })
          .input.images.maxBytesPerInput,
      ).toBe(4000);
      // The defaults satisfy it: 4 times 5 MB is 20 MB.
      expect(() => readImages({})).not.toThrow();
      expect(() => readImages({ maxPerMessage: 5 })).toThrow(/at least/);
    });
  });

  it('reads everything that can be set', () => {
    const config = readAiChatConfig(
      mockServices.rootConfig({
        data: {
          aiChat: {
            llm: { ...llm, apiKey: 'k', timeoutSeconds: 5 },
            maxSteps: 3,
            maxToolCallsPerRun: 7,
            runTimeoutSeconds: 600,
            systemPrompt: 'Be brief.',
            maxToolOutputChars: 150,
          },
        },
      }),
    );
    expect(config).toMatchObject({
      llm: { apiKey: 'k', timeoutMs: 5000 },
      maxSteps: 3,
      maxToolCallsPerRun: 7,
      runTimeoutSeconds: 600,
      systemPrompt: 'Be brief.',
      maxToolOutputChars: 150,
    });
  });

  it('allows omitting baseUrl for non-openai-compatible providers and requires it for openai-compatible', () => {
    const config = readAiChatConfig(
      mockServices.rootConfig({
        data: {
          aiChat: {
            llm: { provider: 'anthropic', model: 'claude-sonnet-4' },
            models: {
              fast: { provider: 'google', model: 'gemini-2.5-flash' },
            },
          },
        },
      }),
    );
    expect(config.llm.provider).toBe('anthropic');
    expect(config.llm.baseUrl).toBeUndefined();
    expect(config.models.get('fast')).toMatchObject({
      provider: 'google',
      model: 'gemini-2.5-flash',
    });
    expect(config.models.get('fast')?.baseUrl).toBeUndefined();

    expect(() =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: { aiChat: { llm: { model: 'm' } } },
        }),
      ),
    ).toThrow(/baseUrl/);
    expect(() =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: {
            aiChat: {
              llm: {
                provider: 'anthropic',
                model: 'claude-sonnet-4',
                baseUrl: 'ftp://bad',
              },
            },
          },
        }),
      ),
    ).toThrow(/http/);
  });

  it('refuses a missing section, a bad URL and a bad number', () => {
    expect(() =>
      readAiChatConfig(mockServices.rootConfig({ data: {} })),
    ).toThrow(/aiChat/);
    expect(() =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: { aiChat: { llm: { ...llm, baseUrl: 'ftp://x' } } },
        }),
      ),
    ).toThrow(/http/);
    expect(() =>
      readAiChatConfig(
        mockServices.rootConfig({ data: { aiChat: { llm, maxSteps: 0 } } }),
      ),
    ).toThrow(/maxSteps/);
    expect(() =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: { aiChat: { llm, maxToolOutputChars: 99 } },
        }),
      ),
    ).toThrow(/aiChat\.maxToolOutputChars must be an integer of at least 100/);

    expect(
      readAiChatConfig(
        mockServices.rootConfig({
          data: { aiChat: { llm, retention: { days: 30 } } },
        }),
      ).retentionDays,
    ).toBe(30);
    expect(
      readAiChatConfig(
        mockServices.rootConfig({
          data: { aiChat: { llm, retention: { days: 0 } } },
        }),
      ).retentionDays,
    ).toBe(0);

    for (const [key, value] of [
      ['runTimeoutSeconds', 601],
      ['runTimeoutSeconds', 0],
      ['maxToolCallsPerRun', 0],
    ] as const) {
      expect(() =>
        readAiChatConfig(
          mockServices.rootConfig({
            data: { aiChat: { llm, [key]: value } },
          }),
        ),
      ).toThrow(new RegExp(`aiChat\\.${key}`));
    }
    for (const days of [-1, 1.5]) {
      expect(() =>
        readAiChatConfig(
          mockServices.rootConfig({
            data: { aiChat: { llm, retention: { days } } },
          }),
        ),
      ).toThrow(/aiChat\.retention\.days/);
    }

    expect(
      readAiChatConfig(
        mockServices.rootConfig({
          data: {
            aiChat: {
              llm,
              skills: {
                directories: ['./skills'],
                catalog: {
                  enabled: true,
                  agents: ['sre', 'oncall'],
                  lifecycle: ['production'],
                  cacheTtlSeconds: 120,
                },
              },
            },
          },
        }),
      ).skills,
    ).toEqual({
      directories: ['./skills'],
      catalog: {
        enabled: true,
        agents: ['sre', 'oncall'],
        lifecycle: ['production'],
        cacheTtlSeconds: 120,
      },
    });

    expect(() =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: { aiChat: { llm, skills: { directories: ['   '] } } },
        }),
      ),
    ).toThrow(/aiChat\.skills\.directories/);

    expect(() =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: { aiChat: { llm, skills: { catalog: { agents: [' '] } } } },
        }),
      ),
    ).toThrow(/aiChat\.skills\.catalog\.agents/);

    expect(() =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: { aiChat: { llm, skills: { catalog: { lifecycle: [''] } } } },
        }),
      ),
    ).toThrow(/aiChat\.skills\.catalog\.lifecycle/);

    expect(() =>
      readAiChatConfig(
        mockServices.rootConfig({
          data: {
            aiChat: { llm, skills: { catalog: { cacheTtlSeconds: -1 } } },
          },
        }),
      ),
    ).toThrow(/skills\.catalog\.cacheTtlSeconds/);
  });
});

describe('aiChat.attachments.store (D-27)', () => {
  const read = (attachments: unknown) =>
    readAiChatConfig(
      mockServices.rootConfig({
        data: { aiChat: { llm, attachments } as any },
      }),
    ).attachments;

  it('keeps the bytes in the database unless it is s3', () => {
    expect(read(undefined)).toEqual({ store: 'database' });
    expect(read({ store: 'database', s3: { bucket: 'b' } })).toEqual({
      store: 'database',
    });
  });

  it('reads the bucket, the prefix, the endpoint, the region and the path style', () => {
    expect(read({ store: 's3', s3: { bucket: 'images' } })).toEqual({
      store: 's3',
      s3: { bucket: 'images', prefix: '', forcePathStyle: false },
    });
    expect(
      read({
        store: 's3',
        s3: {
          bucket: 'images',
          prefix: 'ai-chat/',
          endpoint: 'http://127.0.0.1:9000',
          region: 'us-east-1',
          forcePathStyle: true,
        },
      }),
    ).toEqual({
      store: 's3',
      s3: {
        bucket: 'images',
        prefix: 'ai-chat/',
        endpoint: 'http://127.0.0.1:9000',
        region: 'us-east-1',
        forcePathStyle: true,
      },
    });
  });

  it('stops the backend on a store it does not know, or s3 settings it cannot use', () => {
    expect(() => read({ store: 'files' })).toThrow(
      /aiChat\.attachments\.store must be database or s3/,
    );
    expect(() => read({ store: 's3' })).toThrow(
      /aiChat\.attachments\.s3\.bucket is required/,
    );
    expect(() => read({ store: 's3', s3: { bucket: '  ' } })).toThrow(
      /aiChat\.attachments\.s3\.bucket is required/,
    );
    expect(() =>
      read({ store: 's3', s3: { bucket: 'b', prefix: '/images/' } }),
    ).toThrow(/aiChat\.attachments\.s3\.prefix/);
    expect(() =>
      read({ store: 's3', s3: { bucket: 'b', prefix: 'p'.repeat(513) } }),
    ).toThrow(/aiChat\.attachments\.s3\.prefix/);
    expect(() =>
      read({ store: 's3', s3: { bucket: 'b', endpoint: 'minio:9000' } }),
    ).toThrow(/aiChat\.attachments\.s3\.endpoint/);
  });
});

describe('aiChat.retention.expired (SE-07)', () => {
  const read = (expired: unknown) =>
    readAiChatConfig(
      mockServices.rootConfig({
        data: { aiChat: { llm, retention: { days: 30, expired } } as any },
      }),
    ).expiredSessions;

  it('keeps nothing unless the store is s3', () => {
    expect(read(undefined)).toEqual({ store: 'none' });
    expect(read({ store: 'none', s3: { bucket: 'b' } })).toEqual({
      store: 'none',
    });
  });

  it('reads the bucket in the format of aiChat.attachments.s3', () => {
    expect(
      read({
        store: 's3',
        s3: {
          bucket: 'sessions',
          prefix: 'expired/',
          endpoint: 'https://minio.example.com',
          region: 'eu-west-1',
          forcePathStyle: true,
        },
      }),
    ).toEqual({
      store: 's3',
      s3: {
        bucket: 'sessions',
        prefix: 'expired/',
        endpoint: 'https://minio.example.com',
        region: 'eu-west-1',
        forcePathStyle: true,
      },
    });
    expect(read({ store: 's3', s3: { bucket: 'sessions' } })).toEqual({
      store: 's3',
      s3: { bucket: 'sessions', prefix: '', forcePathStyle: false },
    });
  });

  it('stops the backend on a store it does not know, or s3 settings it cannot use', () => {
    expect(() => read({ store: 'database' })).toThrow(
      /aiChat\.retention\.expired\.store must be none or s3/,
    );
    expect(() => read({ store: 's3' })).toThrow(
      /aiChat\.retention\.expired\.s3\.bucket is required/,
    );
    expect(() =>
      read({ store: 's3', s3: { bucket: 'b', prefix: '/expired/' } }),
    ).toThrow(/aiChat\.retention\.expired\.s3\.prefix/);
    expect(() =>
      read({ store: 's3', s3: { bucket: 'b', endpoint: 'minio:9000' } }),
    ).toThrow(/aiChat\.retention\.expired\.s3\.endpoint/);
  });
});

describe('aiChat.toolOutput (T-09)', () => {
  const read = (toolOutput: unknown, extra: object = {}) =>
    readAiChatConfig(
      mockServices.rootConfig({
        data: { aiChat: { llm, toolOutput, ...extra } as any },
      }),
    ).toolOutput;

  it('reads the patterns with their limit and the fields to hide', () => {
    expect(
      read({
        '*': { redact: ['password', 'token', 'token'] },
        'catalog:get-entity': { maxOutputChars: 4000, redact: ['annotations'] },
      }),
    ).toEqual([
      { pattern: '*', redact: ['password', 'token'] },
      {
        pattern: 'catalog:get-entity',
        maxOutputChars: 4000,
        redact: ['annotations'],
      },
    ]);
  });

  it('refuses what is wrong, with the path in the message', () => {
    const cases: [unknown, RegExp][] = [
      ['all', /aiChat\.toolOutput must map/],
      [['*'], /aiChat\.toolOutput must map/],
      [{ ' ': {} }, /must not be empty/],
      [{ update_plan: { redact: ['x'] } }, /built-in tool update_plan/],
      [{ load_skill: { redact: ['x'] } }, /built-in tool load_skill/],
      [{ load_tools: { redact: ['x'] } }, /built-in tool load_tools/],
      [{ 'a:*': 'x' }, /aiChat\.toolOutput\.a:\* must be an object/],
      [{ 'a:*': { maxOutputChars: 99 } }, /maxOutputChars must be an integer/],
      [
        { 'a:*': { maxOutputChars: 20001 } },
        /from 100 to aiChat\.maxToolOutputChars \(20000\)/,
      ],
      [{ 'a:*': { maxOutputChars: 1.5 } }, /maxOutputChars/],
      [{ 'a:*': { maxOutputChars: '500' } }, /maxOutputChars/],
      [{ 'a:*': { redact: 'token' } }, /redact must be a list/],
      [{ 'a:*': { redact: [''] } }, /redact must be a list/],
      [{ 'a:*': { redact: ['x'.repeat(201)] } }, /redact must be a list/],
      [{ 'a:*': { redact: [1] } }, /redact must be a list/],
      [
        { 'a:*': { hide: ['x'] } },
        /aiChat\.toolOutput\.a:\*\.hide is not a setting/,
      ],
    ];
    for (const [value, message] of cases) {
      expect(() => read(value)).toThrow(message);
    }
  });

  it('takes a limit up to a lower maxToolOutputChars, not above it', () => {
    expect(
      read({ 'a:*': { maxOutputChars: 500 } }, { maxToolOutputChars: 500 }),
    ).toEqual([{ pattern: 'a:*', maxOutputChars: 500, redact: [] }]);
    expect(() =>
      read({ 'a:*': { maxOutputChars: 501 } }, { maxToolOutputChars: 500 }),
    ).toThrow(/at most|from 100 to/);
  });
});

describe('aiChat.writesPerMinute (T-10)', () => {
  const read = (value: unknown) =>
    readAiChatConfig(
      mockServices.rootConfig({
        data: { aiChat: { llm, writesPerMinute: value } as any },
      }),
    ).writesPerMinute;

  it('is no limit when not set, and the number when set', () => {
    expect(
      readAiChatConfig(mockServices.rootConfig({ data: { aiChat: { llm } } }))
        .writesPerMinute,
    ).toBeUndefined();
    expect(read(1)).toBe(1);
    expect(read(10000)).toBe(10000);
  });

  it.each([0, -1, 1.5, 10001, '5'])('refuses %p', value => {
    expect(() => read(value)).toThrow(
      /aiChat\.writesPerMinute must be an integer from 1 to 10000/,
    );
  });
});

describe('the configuration in the reference docs', () => {
  // The first YAML block of each configuration reference is the example of the
  // settings. It is what a reader pastes, so the backend has to accept it.
  const docFile = (name: string) =>
    readFileSync(resolve(__dirname, '../../../..', name), 'utf8');
  const mergedExamplesOf = (text: string): JsonObject => {
    const merged: JsonObject = {};
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (!/^\s*```yaml\s*$/.test(lines[i])) continue;
      let prev = i - 1;
      while (prev >= 0 && lines[prev].trim() === '') prev -= 1;
      const skipped =
        prev >= 0 && lines[prev].trim() === '<!-- check-docs: skip-config -->';
      const start = i + 1;
      let end = start;
      while (end < lines.length && !/^\s*```\s*$/.test(lines[end])) end += 1;
      i = end;
      if (skipped) continue;
      const rawYaml = lines
        .slice(start, end)
        .join('\n')
        .replace(/\$\{[A-Z0-9_]+\}/g, 'x'.repeat(32));
      const parsed = parse(rawYaml) as {
        aiChat?: JsonObject;
      };
      if (parsed?.aiChat) {
        Object.assign(merged, parsed.aiChat);
      }
    }
    return { aiChat: merged };
  };

  it.each([
    'docs/reference/configuration.md',
    'docs/zh-TW/reference/configuration.md',
  ])('is accepted by the backend: %s', async docPath => {
    const data = mergedExamplesOf(docFile(docPath));
    const root = mockServices.rootConfig({ data });
    const logger = mockServices.logger.mock();

    const config = readAiChatConfig(root);
    expect(config).toMatchObject({
      llm: { model: 'gpt-4o-mini', images: false },
      maxSteps: 10,
      maxToolCallsPerRun: 30,
      runTimeoutSeconds: 300,
      approvalTimeoutSeconds: 86400,
      context: { tokenBudget: 100000, keepRecentSteps: 6 },
      input: {
        insertMaxPerRun: 5,
        queueMaxMessages: 5,
        references: { maxPerMessage: 5 },
        pageSnapshot: { enabled: true, maxChars: 6000 },
        images: {
          maxPerMessage: 4,
          maxBytes: 5242880,
          maxBytesPerInput: 20971520,
          maxPendingPerSession: 12,
          tokensPerImage: 1600,
        },
      },
      maxToolOutputChars: 20000,
      sharing: {
        live: { enabled: true, defaultHours: 24, maxHours: 72 },
        signedInUsers: { enabled: true },
        recipients: [
          { kind: 'User' },
          {
            kind: 'Group',
            filter: { 'spec.type': { $in: ['team', 'department'] } },
          },
          { kind: 'System' },
        ],
      },
      retentionDays: 90,
      quickPrompts: [
        {
          title: 'Find service owner',
          description: 'Look up who owns a Backstage component and its links.',
          prompt: 'Who owns the payments service and where is its runbook?',
          category: 'Catalog',
        },
      ],
    });
    const catalog = new ConfigAgentCatalog(
      root,
      logger,
      [],
      new Set(['code-review']),
      new Set(['default', 'fast']),
      new Set(['a2a']),
    );
    expect((await catalog.toolsets()).map(t => t.id)).toEqual(
      expect.arrayContaining(['catalog', 'kubernetes']),
    );
    expect((await catalog.policy()).byTool).toMatchObject({
      'catalog:get-catalog-entity': 'allow',
      'k8s:delete-pod': 'deny',
    });
    const reviewer = await catalog.agent('reviewer');
    expect(reviewer.title).toBe('Code reviewer');
    expect(reviewer.systemPrompt).not.toContain('Rules that always apply');
    expect(reviewer.toolsets).toEqual(['catalog']);
    expect(reviewer.skills).toEqual(['code-review']);
    expect(reviewer.model).toBe('fast');
    expect(reviewer.planning).toBe('required');
    const supportBot = await catalog.agent('support-bot');
    expect(supportBot.title).toBe('Support bot');
    expect(supportBot.runtime).toBe('a2a');
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe('aiChat.quickPrompts', () => {
  const baseLlm = {
    baseUrl: 'https://llm.example/v1',
    model: 'gpt-4o-mini',
  };

  it('defaults to an empty list when omitted', () => {
    const config = readAiChatConfig(
      mockServices.rootConfig({ data: { aiChat: { llm: baseLlm } } }),
    );
    expect(config.quickPrompts).toEqual([]);
  });

  it('reads and trims quick prompt entries with optional category', () => {
    const config = readAiChatConfig(
      mockServices.rootConfig({
        data: {
          aiChat: {
            llm: baseLlm,
            quickPrompts: [
              {
                title: '  Search docs  ',
                description: '  Find internal runbooks  ',
                prompt: '  Search TechDocs for alerts  ',
                category: '  Docs  ',
              },
              {
                title: 'List services',
                description: 'Show catalog services.',
                prompt: 'List services I own.',
                category: '   ',
              },
            ],
          },
        },
      }),
    );
    expect(config.quickPrompts).toEqual([
      {
        title: 'Search docs',
        description: 'Find internal runbooks',
        prompt: 'Search TechDocs for alerts',
        category: 'Docs',
      },
      {
        title: 'List services',
        description: 'Show catalog services.',
        prompt: 'List services I own.',
      },
    ]);
  });

  it('refuses blank required fields, NUL characters, oversized strings, and too many entries', () => {
    const checkBad = (quickPrompts: JsonObject[], message: RegExp) => {
      expect(() =>
        readAiChatConfig(
          mockServices.rootConfig({
            data: { aiChat: { llm: baseLlm, quickPrompts } },
          }),
        ),
      ).toThrow(message);
    };

    checkBad(
      [{ title: '  ', description: 'd', prompt: 'p' }],
      /quickPrompts\[0\]\.title must be a non-empty string/,
    );
    checkBad(
      [{ title: 't', description: '   ', prompt: 'p' }],
      /quickPrompts\[0\]\.description must be a non-empty string/,
    );
    checkBad(
      [{ title: 't', description: '', prompt: 'p' }],
      /quickPrompts\[0\]\.description/,
    );
    checkBad(
      [{ title: 't', description: 'd', prompt: 't\u0000x' }],
      /quickPrompts\[0\]\.prompt must not contain NUL/,
    );
    checkBad(
      [
        {
          title: 't',
          description: 'd',
          prompt: 'p',
          category: 'c'.repeat(101),
        },
      ],
      /quickPrompts\[0\]\.category must be at most 100/,
    );
    checkBad(
      Array.from({ length: 51 }, (_, i) => ({
        title: `Title ${i}`,
        description: 'Desc',
        prompt: 'Prompt',
      })),
      /quickPrompts must have at most 50 entries/,
    );
  });
});

describe('aiChat.prompts', () => {
  const baseLlm = {
    baseUrl: 'http://127.0.0.1:4000/v1',
    model: 'demo',
    apiKey: 'secret',
  };

  const readAll = (prompts?: unknown) =>
    readAiChatConfig(
      mockServices.rootConfig({
        data: {
          aiChat: {
            llm: baseLlm,
            ...(prompts !== undefined ? { prompts } : {}),
          } as any,
        },
      }),
    );
  const read = (prompts?: unknown) => readAll(prompts).prompts;

  it('reads delegationDraft and title apart from the prompts of the harness', () => {
    const config = readAll({
      delegationDraft: '  Draft it my way.  ',
      title: '  Name it briefly.  ',
    });
    expect(config.delegationDraftPrompt).toBe('Draft it my way.');
    expect(config.titlePrompt).toBe('Name it briefly.');
    expect(config.prompts).toBeUndefined();
    expect(readAll({})).not.toHaveProperty('delegationDraftPrompt');
    expect(readAll({})).not.toHaveProperty('titlePrompt');
    expect(() => readAll({ delegationDraft: ' ' })).toThrow(
      /aiChat\.prompts\.delegationDraft must be a non-empty string/,
    );
    expect(() => readAll({ title: ' ' })).toThrow(
      /aiChat\.prompts\.title must be a non-empty string/,
    );
  });

  it('returns undefined when omitted, empty, or all notices are set to true', () => {
    expect(read(undefined)).toBeUndefined();
    expect(read({})).toBeUndefined();
    expect(
      read({
        summaryNotice: true,
        referencesNotice: true,
        pageNotice: true,
        toolResultNotice: true,
        contextProvidersNotice: true,
        skillToolNotice: true,
      }),
    ).toBeUndefined();
  });

  it('reads and trims all supported prompt overrides and accepts false for each notice', () => {
    expect(
      read({
        summary: '  Custom summary prompt.  ',
        summaryNotice: '  Custom summary notice.  ',
        referencesNotice: 'Custom references notice.',
        pageNotice: 'Custom page notice.',
        toolResultNotice: 'Custom tool notice.',
        contextProvidersNotice: 'Custom context notice.',
        skillToolNotice: 'Custom skill notice.',
      }),
    ).toEqual({
      summary: 'Custom summary prompt.',
      summaryNotice: 'Custom summary notice.',
      referencesNotice: 'Custom references notice.',
      pageNotice: 'Custom page notice.',
      toolResultNotice: 'Custom tool notice.',
      contextProvidersNotice: 'Custom context notice.',
      skillToolNotice: 'Custom skill notice.',
    });

    const disabled = read({
      summaryNotice: false,
      referencesNotice: false,
      pageNotice: false,
      toolResultNotice: false,
      contextProvidersNotice: false,
      skillToolNotice: false,
    });
    expect(disabled).toEqual({
      summaryNotice: false,
      referencesNotice: false,
      pageNotice: false,
      toolResultNotice: false,
      contextProvidersNotice: false,
      skillToolNotice: false,
    });
    expect(disabledPromptNotices(disabled)).toEqual([
      'prompts.summaryNotice',
      'prompts.referencesNotice',
      'prompts.pageNotice',
      'prompts.toolResultNotice',
      'prompts.contextProvidersNotice',
      'prompts.skillToolNotice',
    ]);
  });

  it('rejects string "true"/"false" for notice switches and booleans for full prompts', () => {
    expect(() => read({ toolResultNotice: 'false' })).toThrow(
      /aiChat\.prompts\.toolResultNotice must be a boolean \(false\)/,
    );
    expect(() => read({ pageNotice: 'TRUE' })).toThrow(
      /aiChat\.prompts\.pageNotice must be a boolean \(true\)/,
    );
    expect(() => read({ skillToolNotice: 123 })).toThrow(
      /aiChat\.prompts\.skillToolNotice must be a string or boolean/,
    );
    expect(() => read({ summary: false })).toThrow();
    expect(() => readAll({ title: false })).toThrow();
    expect(() => readAll({ delegationDraft: false })).toThrow();
  });

  it('rejects blank, NUL, and oversized prompt overrides with key path', () => {
    expect(() => read({ summary: '   ' })).toThrow(
      /aiChat\.prompts\.summary must be a non-empty string/,
    );
    expect(() => read({ toolResultNotice: 'bad\u0000text' })).toThrow(
      /aiChat\.prompts\.toolResultNotice must not contain NUL/,
    );
    expect(() => read({ pageNotice: 'x'.repeat(4001) })).toThrow(
      /aiChat\.prompts\.pageNotice must be at most 4000 characters/,
    );
    expect(() => read({ summaryNotice: 'x'.repeat(4000) })).not.toThrow();
  });
});

describe('aiChat.title', () => {
  const read = (title: unknown, extraModels?: Record<string, unknown>) =>
    readAiChatConfig(
      mockServices.rootConfig({
        data: {
          aiChat: {
            llm: { baseUrl: 'http://127.0.0.1:4000/v1', model: 'demo' },
            ...(extraModels && { models: extraModels }),
            title,
          } as any,
        },
      }),
    ).title;

  it('reads timeout, reasoningEffort, model, and externalRuntime with truncate default', () => {
    expect(read({ timeoutSeconds: 30, reasoningEffort: 'low' })).toEqual({
      timeoutSeconds: 30,
      reasoningEffort: 'low',
      externalRuntime: 'truncate',
    });
    expect(
      read(
        { model: 'fast', externalRuntime: 'llm' },
        { fast: { baseUrl: 'http://127.0.0.1:4000/v1', model: 'fast-model' } },
      ),
    ).toEqual({
      timeoutSeconds: 8,
      model: 'fast',
      externalRuntime: 'llm',
    });
    expect(read({ model: 'default', externalRuntime: 'truncate' })).toEqual({
      timeoutSeconds: 8,
      model: 'default',
      externalRuntime: 'truncate',
    });
  });

  it('rejects values out of range, unknown title.model, and invalid externalRuntime', () => {
    expect(() => read({ timeoutSeconds: 0 })).toThrow(
      /aiChat\.title\.timeoutSeconds must be a positive integer/,
    );
    expect(() => read({ timeoutSeconds: 121 })).toThrow(/at most 120/);
    expect(() => read({ reasoningEffort: 'huge' })).toThrow(
      /aiChat\.title\.reasoningEffort must be one of low, medium, high/,
    );
    expect(() => read({ model: '   ' })).toThrow(
      /aiChat\.title\.model must be a non-empty string/,
    );
    expect(() => read({ model: 'missing' })).toThrow(
      /aiChat\.title\.model: unknown model missing/,
    );
    expect(() => read({ externalRuntime: 'auto' })).toThrow(
      /aiChat\.title\.externalRuntime must be one of truncate, llm/,
    );
  });
});
