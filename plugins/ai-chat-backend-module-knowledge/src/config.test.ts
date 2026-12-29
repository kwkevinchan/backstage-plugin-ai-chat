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
import { readKnowledgeModuleConfig } from './config';

const managed = {
  baseUrl: 'https://embeddings.example/v1',
  model: 'managed-model',
  dimensions: 3,
};

function read(aiChat: Record<string, any>) {
  return readKnowledgeModuleConfig(
    mockServices.rootConfig({ data: { aiChat } }),
  );
}

describe('readKnowledgeModuleConfig', () => {
  it('indexes TechDocs only, with the default catalog kinds, when nothing is set', () => {
    const config = read({});
    expect(config.sources).toEqual(['techdocs']);
    expect(config.catalogKinds).toEqual([
      'Component',
      'API',
      'System',
      'Domain',
      'Resource',
    ]);
    expect(config.embedding).toBeUndefined();
    expect(config.embeddingSources).toBeUndefined();
  });

  it('reads the sources without duplicates and the catalog kinds', () => {
    const config = read({
      knowledge: {
        sources: ['catalog', 'techdocs', 'catalog'],
        catalog: { kinds: ['Template'] },
      },
    });
    expect(config.sources).toEqual(['catalog', 'techdocs']);
    expect(config.catalogKinds).toEqual(['Template']);
  });

  it('reads the sources that get vectors', () => {
    const config = read({
      embedding: managed,
      knowledge: {
        sources: ['techdocs', 'catalog'],
        embedding: { sources: ['techdocs', 'techdocs'] },
      },
    });
    expect(config.embedding).toMatchObject({ kind: 'managed' });
    expect(config.embeddingSources).toEqual(['techdocs']);
  });

  it('gives every source vectors when embedding.sources is not set', () => {
    expect(read({ embedding: managed }).embeddingSources).toBeUndefined();
  });

  it('does not reuse aiChat.embedding when embedding is false', () => {
    const config = read({
      embedding: managed,
      knowledge: { embedding: false },
    });
    expect(config.embedding).toBeUndefined();
    expect(config.embeddingSources).toBeUndefined();
  });

  it.each<[string, Record<string, any>, RegExp]>([
    ['empty sources', { sources: [] }, /knowledge\.sources: must not be/],
    [
      'an unknown source',
      { sources: ['wiki'] },
      /knowledge\.sources: expected "techdocs" or "catalog", got "wiki"/,
    ],
    [
      'empty catalog kinds',
      { catalog: { kinds: [] } },
      /knowledge\.catalog\.kinds/,
    ],
    [
      'a blank catalog kind',
      { catalog: { kinds: [' '] } },
      /knowledge\.catalog\.kinds/,
    ],
    [
      'empty embedding.sources',
      { embedding: { sources: [] } },
      /knowledge\.embedding\.sources: must not be/,
    ],
    [
      'an unknown embedding source',
      { embedding: { sources: ['wiki'] } },
      /knowledge\.embedding\.sources: expected/,
    ],
    [
      'embedding false with embeddingId',
      { embedding: false, embeddingId: 'default' },
      /cannot set embeddingId when embedding is false/,
    ],
    ['embedding true', { embedding: true }, /true is not supported/],
  ])('rejects %s', (_name, knowledge, message) => {
    expect(() => read({ embedding: managed, knowledge })).toThrow(message);
  });
});
