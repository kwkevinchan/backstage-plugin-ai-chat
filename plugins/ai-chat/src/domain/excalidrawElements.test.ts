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

import { estimateNodeSize } from './excalidrawElements';
import { excalidrawFilename } from './excalidrawSpec';

describe('excalidrawDiagram domain', () => {
  it('sizes CJK text wider than equivalent-length ASCII so labels are not truncated', () => {
    const ascii = estimateNodeSize('ServiceA');
    const cjk = estimateNodeSize('金流核心服務系統');
    expect(cjk.width).toBeGreaterThan(ascii.width);
    expect(cjk.height).toBeGreaterThanOrEqual(56);
  });

  it('produces clean .excalidraw.svg filenames', () => {
    expect(excalidrawFilename('Payments Architecture')).toBe(
      'payments-architecture.excalidraw.svg',
    );
    expect(excalidrawFilename('金流部署圖 v2')).toBe(
      '金流部署圖-v2.excalidraw.svg',
    );
    expect(excalidrawFilename(undefined)).toBe('diagram.excalidraw.svg');
  });
});
