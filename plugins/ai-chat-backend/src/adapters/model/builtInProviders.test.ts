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

import type { LanguageModel } from 'ai';
import { InputError } from '@backstage/errors';
import {
  anthropicFactory,
  azureFactory,
  BUILT_IN_MODEL_PROVIDERS,
  builtInModelProviders,
  googleFactory,
  isBuiltInModelProvider,
  openaiFactory,
} from './builtInProviders';

type LanguageModelObject = Exclude<LanguageModel, string>;

describe('built-in model provider factories', () => {
  it('registers openai-compatible, openai, anthropic, azure and google', () => {
    const map = builtInModelProviders();
    expect([...map.keys()]).toEqual([
      'openai-compatible',
      'openai',
      'anthropic',
      'azure',
      'google',
    ]);
    for (const name of BUILT_IN_MODEL_PROVIDERS) {
      expect(isBuiltInModelProvider(name)).toBe(true);
    }
    expect(isBuiltInModelProvider('amazon-bedrock')).toBe(false);
    expect(isBuiltInModelProvider('team-gateway')).toBe(false);
  });

  it('creates an OpenAI v4 language model with optional apiKey and baseUrl', () => {
    const bare = openaiFactory({ model: 'gpt-5-mini' }) as LanguageModelObject;
    expect(bare.specificationVersion).toBe('v4');
    expect(bare.modelId).toBe('gpt-5-mini');
    expect(typeof bare.doStream).toBe('function');

    const custom = openaiFactory({
      model: 'gpt-5',
      apiKey: 'test-key',
      baseUrl: 'https://proxy.example.com/v1',
    }) as LanguageModelObject;
    expect(custom.specificationVersion).toBe('v4');
    expect(custom.modelId).toBe('gpt-5');
    expect(typeof custom.doStream).toBe('function');
  });

  it('creates an Anthropic v4 language model with optional apiKey and baseUrl', () => {
    const bare = anthropicFactory({
      model: 'claude-sonnet-4-5',
    }) as LanguageModelObject;
    expect(bare.specificationVersion).toBe('v4');
    expect(bare.modelId).toBe('claude-sonnet-4-5');
    expect(typeof bare.doStream).toBe('function');

    const custom = anthropicFactory({
      model: 'claude-opus-4-1',
      apiKey: 'test-key',
      baseUrl: 'https://anthropic-proxy.example.com/v1',
    }) as LanguageModelObject;
    expect(custom.specificationVersion).toBe('v4');
    expect(custom.modelId).toBe('claude-opus-4-1');
    expect(typeof custom.doStream).toBe('function');
  });

  it('creates an Azure OpenAI v4 language model and requires baseUrl', () => {
    const model = azureFactory({
      model: 'gpt-4o-deployment',
      baseUrl: 'https://example-resource.openai.azure.com/openai',
      apiKey: 'test-key',
    }) as LanguageModelObject;
    expect(model.specificationVersion).toBe('v4');
    expect(model.modelId).toBe('gpt-4o-deployment');
    expect(typeof model.doStream).toBe('function');

    const envKeyModel = azureFactory({
      model: 'gpt-4o-deployment',
      baseUrl: 'https://example-resource.openai.azure.com/openai',
    }) as LanguageModelObject;
    expect(envKeyModel.specificationVersion).toBe('v4');
    expect(typeof envKeyModel.doStream).toBe('function');

    expect(() => azureFactory({ model: 'gpt-4o-deployment' })).toThrow(
      InputError,
    );
    expect(() => azureFactory({ model: 'gpt-4o-deployment' })).toThrow(
      /azure models need aiChat\.llm\.baseUrl/,
    );
    expect(() =>
      azureFactory({ model: 'gpt-4o-deployment', baseUrl: '   ' }),
    ).toThrow(InputError);
  });

  it('creates a Google Gemini v4 language model with optional apiKey and baseUrl', () => {
    const bare = googleFactory({
      model: 'gemini-2.5-flash',
    }) as LanguageModelObject;
    expect(bare.specificationVersion).toBe('v4');
    expect(bare.modelId).toBe('gemini-2.5-flash');
    expect(typeof bare.doStream).toBe('function');

    const custom = googleFactory({
      model: 'gemini-2.5-pro',
      apiKey: 'test-key',
      baseUrl: 'https://gemini-proxy.example.com/v1beta',
    }) as LanguageModelObject;
    expect(custom.specificationVersion).toBe('v4');
    expect(custom.modelId).toBe('gemini-2.5-pro');
    expect(typeof custom.doStream).toBe('function');
  });

  it.each([
    ['openai', openaiFactory],
    ['anthropic', anthropicFactory],
    ['azure', azureFactory],
    ['google', googleFactory],
  ])('throws InputError when %s model name is blank', (name, factory) => {
    expect(() =>
      factory({
        model: '  ',
        baseUrl: 'https://example.com/openai',
      }),
    ).toThrow(InputError);
    expect(() =>
      factory({
        model: '',
        baseUrl: 'https://example.com/openai',
      }),
    ).toThrow(new RegExp(`${name} models need aiChat\\.llm\\.model`));
  });
});
