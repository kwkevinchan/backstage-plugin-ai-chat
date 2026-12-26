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

import { urlForLog } from './safeUrl';

describe('urlForLog', () => {
  it('keeps the scheme, host, port and path and drops the user, query and fragment', () => {
    expect(
      urlForLog('https://user:pass@llm.example:8443/v1?api_key=abc#frag'),
    ).toBe('https://llm.example:8443/v1');
    expect(urlForLog('http://localhost:11434/v1')).toBe(
      'http://localhost:11434/v1',
    );
  });

  it('does not repeat text that is not a URL', () => {
    expect(urlForLog('not a url with secret')).toBe('invalid URL');
  });
});
