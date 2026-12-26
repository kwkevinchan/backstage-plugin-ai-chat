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
import { readMemoryModuleConfig } from './config';

type ConfigData = NonNullable<
  NonNullable<Parameters<typeof mockServices.rootConfig>[0]>['data']
>;

function makeConfig(data: ConfigData = {}) {
  return mockServices.rootConfig({ data });
}

describe('readMemoryModuleConfig', () => {
  it('parses personalNotice and repositoryNotice defaults, true, custom string, and false', () => {
    const empty = readMemoryModuleConfig(makeConfig({}));
    expect(empty.personalNotice).toBeUndefined();
    expect(empty.repositoryNotice).toBeUndefined();

    const trueCfg = readMemoryModuleConfig(
      makeConfig({
        aiChat: {
          memory: {
            personalNotice: true,
            repositoryNotice: true,
          },
        },
      }),
    );
    expect(trueCfg.personalNotice).toBeUndefined();
    expect(trueCfg.repositoryNotice).toBeUndefined();

    const customCfg = readMemoryModuleConfig(
      makeConfig({
        aiChat: {
          memory: {
            personalNotice: '  Custom personal notice  ',
            repositoryNotice: '  Custom repo notice  ',
          },
        },
      }),
    );
    expect(customCfg.personalNotice).toBe('Custom personal notice');
    expect(customCfg.repositoryNotice).toBe('Custom repo notice');

    const infoSpy = jest.fn();
    const warnSpy = jest.fn();
    const disabledCfg = readMemoryModuleConfig(
      makeConfig({
        aiChat: {
          memory: {
            personalNotice: false,
            repositoryNotice: false,
          },
        },
      }),
      { info: infoSpy, warn: warnSpy },
    );
    expect(disabledCfg.personalNotice).toBe(false);
    expect(disabledCfg.repositoryNotice).toBe(false);
    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(String(infoSpy.mock.calls[0][0])).toContain(
      'aiChat.memory.personalNotice',
    );
    expect(String(infoSpy.mock.calls[0][0])).toContain(
      'aiChat.memory.repositoryNotice',
    );
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('rejects stringified booleans, wrong types, blank values, and notices over 500 chars', () => {
    for (const key of ['personalNotice', 'repositoryNotice'] as const) {
      for (const badString of ['false', 'FALSE', 'true', 'True']) {
        expect(() =>
          readMemoryModuleConfig(
            makeConfig({
              aiChat: { memory: { [key]: badString } },
            }),
          ),
        ).toThrow(/must be a boolean/);
      }

      expect(() =>
        readMemoryModuleConfig(
          makeConfig({
            aiChat: { memory: { [key]: 123 } },
          }),
        ),
      ).toThrow(/must be a string or boolean/);

      expect(() =>
        readMemoryModuleConfig(
          makeConfig({
            aiChat: { memory: { [key]: '   ' } },
          }),
        ),
      ).toThrow(/non-empty string/);

      expect(() =>
        readMemoryModuleConfig(
          makeConfig({
            aiChat: { memory: { [key]: 'x'.repeat(501) } },
          }),
        ),
      ).toThrow(/at most 500 characters/);

      expect(() =>
        readMemoryModuleConfig(
          makeConfig({
            aiChat: { memory: { [key]: 'x'.repeat(500) } },
          }),
        ),
      ).not.toThrow();
    }
  });

  it('rejects setting both extractionPrompt and extractionInstructions', () => {
    expect(() =>
      readMemoryModuleConfig(
        makeConfig({
          aiChat: {
            memory: {
              extractionPrompt: 'Full custom extraction prompt',
              extractionInstructions: 'Additional instructions',
              extractionModel: {},
            },
          },
        }),
      ),
    ).toThrow(/cannot set both extractionPrompt and extractionInstructions/);
  });

  it('logs one warn when extractionPrompt or extractionInstructions is set without extractionModel', () => {
    for (const key of ['extractionPrompt', 'extractionInstructions'] as const) {
      const infoSpy = jest.fn();
      const warnSpy = jest.fn();
      readMemoryModuleConfig(
        makeConfig({
          aiChat: {
            memory: {
              [key]: 'Custom memory extraction text',
            },
          },
        }),
        { info: infoSpy, warn: warnSpy },
      );
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(String(warnSpy.mock.calls[0][0])).toContain(
        `aiChat.memory.${key}`,
      );
      expect(String(warnSpy.mock.calls[0][0])).toContain('extractionModel');
    }

    // No warning when extractionModel IS configured.
    const warnWithModel = jest.fn();
    const parsed = readMemoryModuleConfig(
      makeConfig({
        aiChat: {
          memory: {
            extractionPrompt: 'Custom full extraction prompt',
            extractionModel: { modelId: 'fast' },
          },
        },
      }),
      { info: jest.fn(), warn: warnWithModel },
    );
    expect(warnWithModel).not.toHaveBeenCalled();
    expect(parsed.extractionPrompt).toBe('Custom full extraction prompt');
    expect(parsed.extractionModel).toEqual({
      kind: 'managed',
      modelId: 'fast',
      timeoutSeconds: 30,
    });
  });

  it('parses organizeTimeoutSeconds default, custom positive integer, and rejects non-positive values', () => {
    const empty = readMemoryModuleConfig(makeConfig({}));
    expect(empty.organizeTimeoutSeconds).toBe(60);

    const custom = readMemoryModuleConfig(
      makeConfig({
        aiChat: {
          memory: {
            organizeTimeoutSeconds: 120,
          },
        },
      }),
    );
    expect(custom.organizeTimeoutSeconds).toBe(120);

    for (const bad of [0, -10, 1.5]) {
      expect(() =>
        readMemoryModuleConfig(
          makeConfig({
            aiChat: {
              memory: {
                organizeTimeoutSeconds: bad,
              },
            },
          }),
        ),
      ).toThrow(/organizeTimeoutSeconds/);
    }
  });

  describe('extractionModel', () => {
    const read = (extractionModel: ConfigData) =>
      readMemoryModuleConfig(
        makeConfig({ aiChat: { memory: { extractionModel } } }),
      ).extractionModel;

    it('reads an inline endpoint with its authentication and timeout', () => {
      expect(
        read({ baseUrl: ' https://llm.example/v1 ', model: ' small ' }),
      ).toEqual({
        kind: 'inline',
        baseUrl: 'https://llm.example/v1',
        model: 'small',
        timeoutSeconds: 30,
      });
      expect(
        read({
          baseUrl: 'https://llm.example/v1',
          model: 'small',
          apiKey: 'key',
          timeoutSeconds: 5,
        }),
      ).toEqual({
        kind: 'inline',
        baseUrl: 'https://llm.example/v1',
        model: 'small',
        apiKey: 'key',
        timeoutSeconds: 5,
      });
      expect(
        read({
          baseUrl: 'https://llm.example/v1',
          model: 'small',
          auth: {
            type: 'oauth2-client-credentials',
            tokenUrl: 'https://idp.example/token',
            clientId: 'memory',
            clientSecret: 'secret',
          },
        }),
      ).toMatchObject({
        kind: 'inline',
        auth: {
          tokenUrl: 'https://idp.example/token',
          clientId: 'memory',
          clientSecret: 'secret',
        },
      });
    });

    it('uses the default managed model for an empty block', () => {
      expect(read({})).toEqual({ kind: 'managed', timeoutSeconds: 30 });
    });

    it.each([
      ['no baseUrl', { model: 'small' }, /extractionModel\.baseUrl/],
      [
        'a baseUrl that is not http',
        { baseUrl: 'llm.example', model: 'small' },
        /extractionModel\.baseUrl/,
      ],
      [
        'no model',
        { baseUrl: 'https://llm.example' },
        /extractionModel\.model:/,
      ],
      ['a blank modelId', { modelId: ' ' }, /extractionModel\.modelId/],
      [
        'a modelId with an inline endpoint',
        { modelId: 'fast', baseUrl: 'https://llm.example', model: 'small' },
        /cannot set both modelId and inline/,
      ],
      [
        'a modelId with an apiKey',
        { modelId: 'fast', apiKey: 'key' },
        /cannot set both modelId and inline/,
      ],
      [
        'a timeout that is not a positive integer',
        { modelId: 'fast', timeoutSeconds: 0 },
        /extractionModel\.timeoutSeconds/,
      ],
    ])('rejects %s', (_name, block, message) => {
      expect(() => read(block)).toThrow(message);
    });
  });

  describe('embedding', () => {
    it('returns undefined when aiChat.memory.embedding is omitted even if aiChat.embedding is configured', () => {
      const parsed = readMemoryModuleConfig(
        makeConfig({
          aiChat: {
            embedding: {
              provider: 'openai',
              model: 'text-embedding-3-small',
              dimensions: 1536,
            },
          },
        }),
      );
      expect(parsed.embedding).toBeUndefined();
    });

    it('reads managed default and named embedding references', () => {
      const def = readMemoryModuleConfig(
        makeConfig({
          aiChat: {
            embedding: { dimensions: 1536 },
            memory: { embedding: {} },
          },
        }),
      );
      expect(def.embedding).toEqual({ kind: 'managed', dimensions: 1536 });

      const named = readMemoryModuleConfig(
        makeConfig({
          aiChat: {
            embeddings: { local: { dimensions: 768 } },
            memory: { embedding: { embeddingId: 'local' } },
          },
        }),
      );
      expect(named.embedding).toEqual({
        kind: 'managed',
        embeddingId: 'local',
        dimensions: 768,
      });
    });

    it('reads inline embedding endpoint config and rejects invalid combinations', () => {
      const inline = readMemoryModuleConfig(
        makeConfig({
          aiChat: {
            memory: {
              embedding: {
                baseUrl: 'https://emb.example/v1',
                model: 'text-embedding-3-small',
                dimensions: 1536,
                sendDimensions: true,
                apiKey: 'secret-key',
                timeoutSeconds: 15,
              },
            },
          },
        }),
      );
      expect(inline.embedding).toEqual({
        kind: 'inline',
        baseUrl: 'https://emb.example/v1',
        model: 'text-embedding-3-small',
        dimensions: 1536,
        sendDimensions: true,
        apiKey: 'secret-key',
        timeoutSeconds: 15,
      });

      expect(() =>
        readMemoryModuleConfig(
          makeConfig({
            aiChat: {
              memory: {
                embedding: {
                  embeddingId: 'default',
                  baseUrl: 'https://emb.example/v1',
                },
              },
            },
          }),
        ),
      ).toThrow(/cannot combine embeddingId with inline/);

      expect(() =>
        readMemoryModuleConfig(
          makeConfig({
            aiChat: {
              memory: {
                embedding: { embeddingId: 'missing' },
              },
            },
          }),
        ),
      ).toThrow(/not defined/);
    });
  });
});
