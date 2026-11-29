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

import { placeButton } from './buttonPlacement';

const button = { width: 72, height: 32 };
const viewport = { width: 1440, height: 900 };

describe('placeButton', () => {
  it('puts the button 6px under the selection when it fits there', () => {
    expect(
      placeButton({ left: 200, top: 400, bottom: 420 }, button, viewport),
    ).toEqual({ left: 200, top: 426 });
  });

  it('keeps the button under the selection when it ends on the bottom edge', () => {
    // 862 + 6 + 32 = 900
    expect(
      placeButton({ left: 200, top: 842, bottom: 862 }, button, viewport),
    ).toEqual({ left: 200, top: 868 });
  });

  it('puts the button 6px over the selection when it does not fit under it', () => {
    expect(
      placeButton({ left: 200, top: 860, bottom: 880 }, button, viewport),
    ).toEqual({ left: 200, top: 860 - 6 - 32 });
  });

  it('uses the height of the button to decide', () => {
    const selection = { left: 200, top: 820, bottom: 840 };
    expect(placeButton(selection, button, viewport)).toEqual({
      left: 200,
      top: 846,
    });
    const tall = { width: 72, height: 60 };
    expect(placeButton(selection, tall, viewport)).toEqual({
      left: 200,
      top: 820 - 6 - 60,
    });
  });

  it('keeps the right edge of the button inside the window', () => {
    expect(
      placeButton({ left: 1420, top: 400, bottom: 420 }, button, viewport),
    ).toEqual({ left: 1440 - 72, top: 426 });
  });

  it('keeps the left edge of the button inside the window', () => {
    expect(
      placeButton({ left: -40, top: 400, bottom: 420 }, button, viewport),
    ).toEqual({ left: 0, top: 426 });
  });
});
