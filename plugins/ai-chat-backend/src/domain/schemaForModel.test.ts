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

import catalogInput from './schemaForModelFixtures/catalog-input.json';
import catalogOutput from './schemaForModelFixtures/catalog-output.json';
import searchInput from './schemaForModelFixtures/search-input.json';
import searchOutput from './schemaForModelFixtures/search-output.json';
import { schemaForModel } from './schemaForModel';

const FIXED = 'Nested value. The description of the tool shows its structure.';

const SAME_INPUT = 'Nested value with the same structure as the input.';

function mentions(value: unknown, key: string): boolean {
  if (Array.isArray(value)) return value.some(item => mentions(item, key));
  if (typeof value === 'object' && value !== null) {
    return Object.keys(value).some(
      name =>
        name === key || mentions((value as Record<string, unknown>)[name], key),
    );
  }
  return false;
}

function chain(levels: number, cyclic: boolean): Record<string, unknown> {
  const defs: Record<string, unknown> = {};
  for (let index = 0; index < levels; index += 1) {
    const last = index === levels - 1;
    let next: string | undefined;
    if (!last) {
      next = `#/$defs/L${index + 1}`;
    } else if (cyclic) {
      next = '#/$defs/L0';
    }
    defs[`L${index}`] = {
      type: 'object',
      properties: {
        a: next ? { $ref: next } : { type: 'string' },
        b: next ? { $ref: next } : { type: 'number' },
      },
    };
  }
  return {
    type: 'object',
    properties: {
      a: { $ref: '#/$defs/L0' },
      b: { $ref: '#/$defs/L0' },
    },
    $defs: defs,
  };
}

describe('schemaForModel', () => {
  it('rewrites the catalog and search query schemas and leaves no reference', () => {
    for (const [input, output] of [
      [catalogInput, catalogOutput],
      [searchInput, searchOutput],
    ] as const) {
      const sent = schemaForModel(input);
      expect(sent).toEqual(output);
      expect(mentions(sent, '$ref')).toBe(false);
      expect(mentions(sent, '$defs')).toBe(false);
      expect(mentions(sent, 'definitions')).toBe(false);
    }
  });

  it('replaces a reference to the root with a note about the input', () => {
    expect(
      schemaForModel({
        type: 'object',
        properties: { child: { $ref: '#' } },
      }),
    ).toEqual({
      type: 'object',
      properties: {
        child: { type: 'object', description: SAME_INPUT },
      },
    });
  });

  it('inlines definitions until a field refers back to itself', () => {
    expect(
      schemaForModel({
        type: 'object',
        properties: { a: { $ref: '#/$defs/A' } },
        $defs: {
          A: {
            type: 'object',
            properties: { b: { $ref: '#/$defs/B' } },
          },
          B: {
            type: 'object',
            properties: { a: { $ref: '#/$defs/A' } },
          },
        },
      }),
    ).toEqual({
      type: 'object',
      properties: {
        a: {
          type: 'object',
          properties: {
            b: {
              type: 'object',
              properties: {
                a: {
                  type: 'object',
                  description: 'Nested value with the same structure as "a".',
                },
              },
            },
          },
        },
      },
    });
  });

  it('keeps type object on a root that is itself a reference', () => {
    expect(
      schemaForModel({
        type: 'object',
        $ref: '#/definitions/N',
        definitions: {
          N: {
            anyOf: [{ type: 'string' }, { $ref: '#/definitions/N' }],
          },
        },
      }),
    ).toEqual({
      type: 'object',
      anyOf: [{ type: 'string' }, { description: SAME_INPUT }],
    });
  });

  it('gives a placeholder type object when the other branch of a cyclic anyOf is an object', () => {
    expect(
      schemaForModel({
        type: 'object',
        $ref: '#/definitions/N',
        definitions: {
          N: {
            anyOf: [
              { type: 'object', properties: { x: { type: 'string' } } },
              { $ref: '#/definitions/N' },
            ],
          },
        },
      }),
    ).toEqual({
      type: 'object',
      anyOf: [
        { type: 'object', properties: { x: { type: 'string' } } },
        { type: 'object', description: SAME_INPUT },
      ],
    });
  });

  it('shows a property named a~1b with that name, not a second unescape', () => {
    expect(
      schemaForModel({
        type: 'object',
        properties: {
          'a~1b': {
            type: 'object',
            properties: { child: { $ref: '#/properties/a~01b' } },
          },
        },
      }),
    ).toEqual({
      type: 'object',
      properties: {
        'a~1b': {
          type: 'object',
          properties: {
            child: {
              type: 'object',
              description: 'Nested value with the same structure as "a~1b".',
            },
          },
        },
      },
    });
  });

  it('shows a property named a/b from the pointer token a~1b', () => {
    expect(
      schemaForModel({
        type: 'object',
        properties: {
          'a/b': {
            type: 'object',
            properties: { child: { $ref: '#/properties/a~1b' } },
          },
        },
      }),
    ).toEqual({
      type: 'object',
      properties: {
        'a/b': {
          type: 'object',
          properties: {
            child: {
              type: 'object',
              description: 'Nested value with the same structure as "a/b".',
            },
          },
        },
      },
    });
  });

  it('returns the same object when nothing cycles', () => {
    const plain = { type: 'object', properties: { name: { type: 'string' } } };
    expect(schemaForModel(plain)).toBe(plain);

    const linked = {
      type: 'object',
      properties: { name: { $ref: '#/$defs/Name' } },
      $defs: { Name: { type: 'string', minLength: 1 } },
    };
    expect(schemaForModel(linked)).toBe(linked);

    const hidden = {
      type: 'object',
      properties: { name: { type: 'string' } },
      $defs: {
        Loop: { properties: { self: { $ref: '#/$defs/Loop' } } },
      },
    };
    expect(schemaForModel(hidden)).toBe(hidden);
  });

  it('treats fields named $ref, default and enum as fields, and leaves those keywords as data', () => {
    const input = {
      type: 'object',
      properties: {
        $ref: { $ref: '#' },
        default: { $ref: '#' },
        enum: { $ref: '#' },
      },
      enum: [{ $ref: '#/somewhere' }],
      default: { $ref: '#/somewhere' },
    };
    expect(schemaForModel(input)).toEqual({
      type: 'object',
      properties: {
        $ref: { type: 'object', description: SAME_INPUT },
        default: { type: 'object', description: SAME_INPUT },
        enum: { type: 'object', description: SAME_INPUT },
      },
      enum: [{ $ref: '#/somewhere' }],
      default: { $ref: '#/somewhere' },
    });
  });

  it('puts a sibling description first, separated by one space', () => {
    const inlined = schemaForModel({
      type: 'object',
      properties: {
        name: {
          $ref: '#/$defs/Name',
          description: 'The display name.',
          title: 'dropped',
        },
        child: { $ref: '#' },
      },
      $defs: {
        Name: {
          type: 'string',
          description: 'A non-empty string.',
          minLength: 1,
        },
      },
    }) as {
      properties: { name: { description: string; title?: string } };
    };
    expect(inlined.properties.name).toEqual({
      type: 'string',
      minLength: 1,
      description: 'The display name.',
    });

    const placeholder = schemaForModel({
      type: 'object',
      properties: {
        child: { $ref: '#', description: 'A nested child.', default: 'x' },
      },
    }) as { properties: { child: { description: string } } };
    expect(placeholder.properties.child).toEqual({
      type: 'object',
      description: `A nested child. ${SAME_INPUT}`,
    });
  });

  it('replaces a broken pointer and a pointer to nothing with the fixed note', () => {
    expect(() =>
      schemaForModel({
        type: 'object',
        properties: {
          broken: { $ref: '#/properties/%zz' },
          missing: { $ref: '#/definitions/missing' },
          child: { $ref: '#' },
        },
      }),
    ).not.toThrow();
    expect(
      schemaForModel({
        type: 'object',
        properties: {
          broken: { $ref: '#/properties/%zz' },
          missing: { $ref: '#/definitions/missing' },
          child: { $ref: '#' },
        },
      }),
    ).toEqual({
      type: 'object',
      properties: {
        broken: { description: FIXED },
        missing: { description: FIXED },
        child: { type: 'object', description: SAME_INPUT },
      },
    });
  });

  it('walks a chain of two references per level without expanding it', () => {
    const acyclic = chain(25, false);
    const started = Date.now();
    expect(schemaForModel(acyclic)).toBe(acyclic);
    expect(Date.now() - started).toBeLessThan(1000);

    const cyclic = chain(25, true);
    const again = Date.now();
    const sent = schemaForModel(cyclic);
    expect(Date.now() - again).toBeLessThan(1000);
    expect(mentions(sent, '$ref')).toBe(false);
    expect(sent).toEqual({
      type: 'object',
      properties: {
        a: { description: FIXED },
        b: { description: FIXED },
      },
    });
  });

  it('does not change the input object', () => {
    const cyclic = structuredClone(catalogInput);
    const beforeCyclic = structuredClone(cyclic);
    schemaForModel(cyclic);
    expect(cyclic).toEqual(beforeCyclic);

    const plain = {
      type: 'object',
      properties: { name: { $ref: '#/$defs/Name' } },
      $defs: { Name: { type: 'string' } },
    };
    const beforePlain = structuredClone(plain);
    expect(schemaForModel(plain)).toBe(plain);
    expect(plain).toEqual(beforePlain);
  });

  it('rewrites a 25-level union of references within a second', () => {
    const defs: Record<string, unknown> = {};
    for (let level = 0; level < 25; level++) {
      const next = level === 24 ? '#/$defs/L0' : `#/$defs/L${level + 1}`;
      defs[`L${level}`] = { anyOf: [{ $ref: next }, { $ref: next }] };
    }
    const input = {
      type: 'object',
      properties: { start: { $ref: '#/$defs/L0' } },
      $defs: defs,
    };
    const started = Date.now();
    const output = schemaForModel(input);
    expect(Date.now() - started).toBeLessThan(1000);
    const seen = JSON.stringify(output);
    expect(seen.includes('"$ref"')).toBe(false);
  });

  it('rewrites a 25-level diamond of unions within a second', () => {
    const defs: Record<string, unknown> = {};
    for (let level = 0; level < 25; level++) {
      defs[`L${level}`] = {
        anyOf: [{ $ref: `#/$defs/A${level}` }, { $ref: `#/$defs/B${level}` }],
      };
      defs[`A${level}`] = { $ref: `#/$defs/L${level + 1}` };
      defs[`B${level}`] = { $ref: `#/$defs/L${level + 1}` };
    }
    const bottom: unknown[] = [{ $ref: '#/$defs/L0' }];
    for (let level = 0; level < 25; level++) {
      bottom.push({ $ref: `#/$defs/A${level}` });
    }
    defs.L25 = { anyOf: bottom };
    defs.A2 = { allOf: [{ $ref: '#/$defs/L3' }, { type: 'object' }] };
    const input = {
      type: 'object',
      properties: { start: { $ref: '#/$defs/L0' } },
      $defs: defs,
    };
    const started = Date.now();
    const output = schemaForModel(input);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(JSON.stringify(output).includes('"$ref"')).toBe(false);
  });
});
