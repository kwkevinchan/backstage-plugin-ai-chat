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

import type { ToolDescriptor } from '@kwkevinchan/ai-chat-harness';
import { SchemaChecker, limitToolResult, schemaHashOf } from './toolGuard';

function tool(id: string, inputSchema: object): ToolDescriptor {
  return {
    id,
    description: id,
    inputSchema: inputSchema as ToolDescriptor['inputSchema'],
    schemaHash: schemaHashOf(inputSchema as never),
    readOnly: true,
  };
}

describe('SchemaChecker with schemas from an outside server', () => {
  const evil = tool('mcp:evil', {
    type: 'object',
    properties: { text: { type: 'string', pattern: '^(a+)+$' } },
  });

  it('does not run a pattern that backtracks without bound', () => {
    const checker = new SchemaChecker({ untrustedSchemas: true });
    const started = Date.now();
    // 40 `a` and a `!`: the pattern would need about 2^40 steps.
    const result = checker.check(evil, { text: `${'a'.repeat(40)}!` });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(result).toEqual({ valid: true });
  });

  it('still enforces a safe pattern and the rest of the schema', () => {
    const checker = new SchemaChecker({ untrustedSchemas: true });
    const safe = tool('mcp:safe', {
      type: 'object',
      properties: { id: { type: 'string', pattern: '^[a-z]+$' } },
      required: ['id'],
    });
    expect(checker.check(safe, { id: 'abc' })).toEqual({ valid: true });
    expect(checker.check(safe, { id: 'ABC' }).valid).toBe(false);
    expect(checker.check(safe, {}).valid).toBe(false);
  });

  it('cannot check a schema nested far too deep', () => {
    let deep: Record<string, unknown> = { type: 'string' };
    for (let i = 0; i < 80; i += 1) deep = { items: deep };
    const checker = new SchemaChecker({ untrustedSchemas: true });
    expect(
      checker.check(
        tool('mcp:deep', { type: 'object', properties: { deep } }),
        {},
      ).valid,
    ).toBe(false);
  });

  it('keeps at most 256 compiled schemas and compiles an evicted one again', () => {
    const checker = new SchemaChecker({ untrustedSchemas: true });
    const tools = Array.from({ length: 300 }, (_, index) =>
      tool(`mcp:t${index}`, {
        type: 'object',
        properties: { [`p${index}`]: { type: 'string' } },
        required: [`p${index}`],
      }),
    );
    for (const item of tools) checker.check(item, {});
    const cache = (checker as unknown as { validators: Map<string, unknown> })
      .validators;
    expect(cache.size).toBe(256);
    expect(checker.check(tools[0], {}).valid).toBe(false);
    expect(checker.check(tools[0], { p0: 'x' })).toEqual({ valid: true });
  });
});

describe('limitToolResult', () => {
  it('leaves a short output and an output with no untrusted marker as before', () => {
    const short = { status: 'ok' as const, output: { a: 1 } };
    expect(limitToolResult(short, { maxChars: 100, redact: [] })).toBe(short);
    const cut = limitToolResult(
      { status: 'ok', output: 'x'.repeat(500) },
      { maxChars: 100, redact: [] },
    );
    expect(cut.truncated).toBe(true);
    expect(JSON.stringify(cut.output).length).toBeLessThanOrEqual(100);
  });
});
