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

import fc from 'fast-check';
import {
  REDACTED,
  containsCredential,
  redactCredentials,
  scrubCredentialText,
} from './tokenGuard';
import {
  MAX_SCHEMA_PATTERN_CHARS,
  isSafePattern,
  withoutUnsafePatterns,
} from '../tools/safePattern';

const SEED = 20261209;

const jwtPart = fc.stringMatching(/^[A-Za-z0-9_-]{10,20}$/);
const jwtArb = fc
  .tuple(jwtPart, jwtPart, jwtPart)
  .map(([h, p, s]) => `eyJ${h}.${p}.${s}`);

describe('tokenGuard & safePattern property-based invariants', () => {
  it('terminates fail-closed on arbitrarily deep or circular objects and redacts injected JWTs', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 13, max: 30 }),
        jwtArb,
        fc.stringMatching(/^[A-Za-z0-9_-]{10,24}$/),
        (depth, jwt, secret) => {
          // Deep object (> MAX_DEPTH = 12) must fail-closed
          let deep: Record<string, unknown> = { leaf: 'ok' };
          for (let i = 0; i < depth; i += 1) {
            deep = { nested: deep };
          }
          expect(containsCredential(deep, [])).toBe(true);
          expect(JSON.stringify(redactCredentials(deep, []))).toContain(
            REDACTED,
          );

          // Circular graph must terminate fail-closed without stack overflow
          const cycle: Record<string, unknown> = { a: 1 };
          cycle.self = cycle;
          expect(containsCredential(cycle, [])).toBe(true);
          expect(() => redactCredentials(cycle, [])).not.toThrow();

          // Injected JWT and known secret must be detected and scrubbed
          const payload = { nested: [{ note: `tok=${jwt} key=${secret}` }] };
          expect(containsCredential(payload, [secret])).toBe(true);
          const redacted = redactCredentials(payload, [secret]);
          expect(JSON.stringify(redacted)).not.toContain(jwt);
          expect(JSON.stringify(redacted)).not.toContain(secret);

          const scrubbed = scrubCredentialText(
            `err ${jwt} Bearer ${secret}12345678`,
            [secret],
          );
          expect(scrubbed).not.toContain(jwt);
          expect(scrubbed).not.toContain(secret);
        },
      ),
      { seed: SEED, numRuns: 80 },
    );
  });

  it('rejects nested quantifiers, overlong patterns, backreferences, and lookarounds in linear time', () => {
    const catastrophicArb = fc.oneof(
      fc.stringMatching(/^[a-z]{1,4}$/).map(ch => `(${ch}+)+`),
      fc.stringMatching(/^[a-z]{1,4}$/).map(ch => `(${ch}|${ch}${ch})*`),
      fc.stringMatching(/^[a-z]{1,4}$/).map(ch => `(${ch}*)\\1`),
      fc.stringMatching(/^[a-z]{1,4}$/).map(ch => `(?=${ch}+)${ch}`),
      fc
        .integer({ min: MAX_SCHEMA_PATTERN_CHARS + 1, max: 400 })
        .map(len => 'a'.repeat(len)),
    );

    fc.assert(
      fc.property(catastrophicArb, badPattern => {
        const start = Date.now();
        expect(isSafePattern(badPattern)).toBe(false);
        expect(Date.now() - start).toBeLessThan(50);

        const cleaned = withoutUnsafePatterns({
          type: 'object',
          properties: {
            x: { type: 'string', pattern: badPattern },
          },
          patternProperties: {
            [badPattern]: { type: 'string' },
          },
        }) as Record<string, any>;
        expect(cleaned.properties.x.pattern).toBeUndefined();
        expect(cleaned.patternProperties).toEqual({});
      }),
      { seed: SEED, numRuns: 100 },
    );
  });
});
