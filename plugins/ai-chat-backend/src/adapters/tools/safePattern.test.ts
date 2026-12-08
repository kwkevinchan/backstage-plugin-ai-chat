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

import { isSafePattern, withoutUnsafePatterns } from './safePattern';

describe('isSafePattern', () => {
  it.each([
    '^[a-z]+$',
    '^\\d{4}-\\d{2}-\\d{2}$',
    '^(abc|def)$',
    '^(?:https?)://[^ ]+$',
    '^[a-z0-9]{1,64}$',
    '^(foo)?bar$',
    '^[(+*]+$',
  ])('accepts %s', pattern => {
    expect(isSafePattern(pattern)).toBe(true);
  });

  it.each([
    '(a+)+$',
    '^(a*)*$',
    '(a|aa)+$',
    '^(\\d+\\.)+\\d+$',
    '^((a+)b)*$',
    '(a+){2,}',
    '(.*a){10,}',
    '^(a)\\1$',
    '(?=a+)a',
    `^${'a'.repeat(300)}$`,
  ])('refuses %s', pattern => {
    expect(isSafePattern(pattern)).toBe(false);
  });
});

describe('withoutUnsafePatterns', () => {
  it('drops an unsafe pattern and keeps the rest of the schema', () => {
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string', pattern: '^[a-z]+$', minLength: 1 },
        evil: { type: 'string', pattern: '(a+)+$' },
        pattern: { type: 'string' },
      },
      patternProperties: { '^x-[a-z]+$': { type: 'string' }, '(a+)+': {} },
      required: ['name'],
    };
    expect(withoutUnsafePatterns(schema)).toEqual({
      type: 'object',
      properties: {
        name: { type: 'string', pattern: '^[a-z]+$', minLength: 1 },
        evil: { type: 'string' },
        pattern: { type: 'string' },
      },
      patternProperties: { '^x-[a-z]+$': { type: 'string' } },
      required: ['name'],
    });
  });

  it('gives up on a schema nested far too deep', () => {
    let deep: Record<string, unknown> = { type: 'string' };
    for (let i = 0; i < 80; i += 1) deep = { items: deep };
    expect(withoutUnsafePatterns(deep as never)).toBeUndefined();
  });
});
