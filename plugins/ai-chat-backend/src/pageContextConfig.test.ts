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
import { readPageContextSettings } from './pageContextConfig';

function read(pageContext?: unknown) {
  const root = mockServices.rootConfig({
    data: {
      aiChat: pageContext === undefined ? {} : { pageContext },
    },
  });
  return readPageContextSettings(root.getConfig('aiChat'));
}

describe('readPageContextSettings', () => {
  it('returns empty routes by default', () => {
    expect(read()).toEqual({ routes: [] });
    expect(read({})).toEqual({ routes: [] });
  });

  it('parses, normalizes, and deduplicates valid routes', () => {
    expect(
      read({
        routes: [
          {
            path: '/acme/deploys/:id/',
            label: 'Acme deployment :id',
            queryParams: ['env', 'tab', 'env'],
            actions: [
              'acme:get-deploy',
              'acme:get-deploy-logs',
              'acme:get-deploy',
            ],
          },
        ],
      }),
    ).toEqual({
      routes: [
        {
          path: '/acme/deploys/:id',
          label: 'Acme deployment :id',
          queryParams: ['env', 'tab'],
          actions: ['acme:get-deploy', 'acme:get-deploy-logs'],
        },
      ],
    });
  });

  it('rejects non-object pageContext and unknown keys', () => {
    expect(() => read('invalid')).toThrow(
      /aiChat\.pageContext must be an object/,
    );
    expect(() => read({ extra: true })).toThrow(/aiChat\.pageContext\.extra/);
    expect(() => read({ routes: 'bad' })).toThrow(
      /aiChat\.pageContext\.routes must be an array/,
    );
    expect(() =>
      read({
        routes: [{ path: '/a', actions: ['x:y'], bogus: 1 }],
      }),
    ).toThrow(/aiChat\.pageContext\.routes\[0\]\.bogus/);
  });

  it.each([
    ['relative path', 'acme/deploys/:id', /path starting with '\/'/],
    ['bare root', '/', /at least one path segment/],
    ['query string in path', '/acme/deploys?x=1', /query strings or fragments/],
    ['empty segment', '/acme//deploys', /empty path segments/],
    ['invalid param name', '/acme/:123bad', /invalid parameter segment/],
    ['duplicate param name', '/acme/:id/sub/:id', /repeats parameter segment/],
    ['NUL byte in path', '/acme/\u0000x', /NUL/],
  ])('rejects invalid path (%s)', (_label, path, pattern) => {
    expect(() => read({ routes: [{ path, actions: ['acme:read'] }] })).toThrow(
      pattern,
    );
  });

  it('validates label, queryParams, and actions constraints', () => {
    expect(() =>
      read({ routes: [{ path: '/a', label: '   ', actions: ['x:y'] }] }),
    ).toThrow(/label must be a non-empty string/);
    expect(() =>
      read({
        routes: [{ path: '/a', label: 'x'.repeat(201), actions: ['x:y'] }],
      }),
    ).toThrow(/at most 200 characters/);
    expect(() =>
      read({ routes: [{ path: '/a', queryParams: [], actions: ['x:y'] }] }),
    ).toThrow(/non-empty array of query parameter names/);
    expect(() =>
      read({
        routes: [
          {
            path: '/a',
            queryParams: Array.from({ length: 11 }, (_, i) => `p${i}`),
            actions: ['x:y'],
          },
        ],
      }),
    ).toThrow(/at most 10 entries/);
    expect(() =>
      read({
        routes: [{ path: '/a', queryParams: ['bad key'], actions: ['x:y'] }],
      }),
    ).toThrow(/without whitespace/);
    expect(() => read({ routes: [{ path: '/a', actions: [] }] })).toThrow(
      /non-empty array of tool ids/,
    );
    expect(() =>
      read({
        routes: [
          {
            path: '/a',
            actions: Array.from({ length: 21 }, (_, i) => `a:t${i}`),
          },
        ],
      }),
    ).toThrow(/at most 20 entries/);
  });
});
