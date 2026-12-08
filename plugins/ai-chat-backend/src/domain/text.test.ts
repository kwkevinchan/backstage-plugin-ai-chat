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

import { truncateText } from './text';

describe('truncateText', () => {
  it('returns the text as it is when it fits', () => {
    expect(truncateText('abc', 3)).toBe('abc');
    expect(truncateText('', 3)).toBe('');
    expect(truncateText('a😀', 3)).toBe('a😀');
  });

  it('cuts to the limit in UTF-16 code units', () => {
    expect(truncateText('abcdef', 4)).toBe('abcd');
  });

  it('drops the first half of an emoji that the cut would split, so the result is well-formed', () => {
    const cut = truncateText('abc😀def', 4);
    expect(cut).toBe('abc');
    expect(Buffer.from(cut ?? '').toString()).toBe(cut);
    // The whole emoji fits: it stays.
    expect(truncateText('abc😀def', 5)).toBe('abc😀');
  });

  it('is well-formed for every cut of a text of emoji', () => {
    const text = '😀'.repeat(10);
    for (let max = 0; max <= 21; max++) {
      expect(Buffer.from(truncateText(text, max) ?? '').toString()).toBe(
        truncateText(text, max),
      );
    }
  });
});
