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

import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { aiChatPanelApiRef } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { aiChatApiRef } from '../api';
import { createAiChatPanelStore } from '../application/panelStore';
import {
  clampPanelWidth,
  PANEL_DEFAULT_WIDTH,
  PANEL_MIN_WIDTH,
  PANEL_WIDTH_STORAGE_KEY,
  readStoredPanelWidth,
} from '../application/usePanelWidth';
import { mockApi } from '../testData';
import { AiChatPanel } from './AiChatPanel';

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', {
    value: width,
    writable: true,
    configurable: true,
  });
}

describe('usePanelWidth helpers', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setViewportWidth(1400);
  });

  it('clamps widths between 360px and 80vw', () => {
    expect(clampPanelWidth(200, 1400)).toBe(PANEL_MIN_WIDTH);
    expect(clampPanelWidth(600, 1400)).toBe(600);
    expect(clampPanelWidth(2000, 1400)).toBe(1120); // 80% of 1400
    expect(clampPanelWidth(Number.NaN, 1400)).toBe(PANEL_DEFAULT_WIDTH);
  });

  it('recovers safely when localStorage contains invalid data or throws', () => {
    window.localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, 'not-a-number');
    expect(readStoredPanelWidth(1400)).toBe(PANEL_DEFAULT_WIDTH);

    const spy = jest
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('storage disabled');
      });
    expect(readStoredPanelWidth(1400)).toBe(PANEL_DEFAULT_WIDTH);
    spy.mockRestore();
  });
});

describe('AiChatPanel drag-to-resize', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setViewportWidth(1400);
  });

  async function renderOpenPanel() {
    const api = mockApi();
    const panelApi = createAiChatPanelStore();
    panelApi.open();
    await renderInTestApp(
      <TestApiProvider
        apis={[
          [aiChatApiRef, api],
          [aiChatPanelApiRef, panelApi],
        ]}
      >
        <AiChatPanel />
      </TestApiProvider>,
      { routeEntries: ['/catalog'] },
    );
    return { api, panelApi };
  }

  it('resizes via left-edge pointer drag within [360px, 80vw] and persists to localStorage', async () => {
    await renderOpenPanel();

    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    const handle = screen.getByRole('separator', {
      name: 'Resize AI chat panel',
    });
    expect(handle).toHaveAttribute('aria-orientation', 'vertical');
    expect(handle).toHaveAttribute(
      'aria-valuenow',
      String(PANEL_DEFAULT_WIDTH),
    );
    expect(aside).toHaveStyle({ width: `${PANEL_DEFAULT_WIDTH}px` });

    // Drag left to widen to 620px (1400 - 780).
    fireEvent.pointerDown(handle, { button: 0, clientX: 960 });
    fireEvent.pointerMove(window, { clientX: 780 });
    expect(aside).toHaveStyle({ width: '620px' });
    expect(handle).toHaveAttribute('aria-valuenow', '620');

    // Drag past 80vw (1120px) — clamped to 1120px.
    fireEvent.pointerMove(window, { clientX: 100 });
    expect(aside).toHaveStyle({ width: '1120px' });

    // Drag past min width (360px) — clamped to 360px.
    fireEvent.pointerMove(window, { clientX: 1350 });
    expect(aside).toHaveStyle({ width: '360px' });

    // Set final width to 580px and release.
    fireEvent.pointerMove(window, { clientX: 820 });
    fireEvent.pointerUp(window);
    expect(window.localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBe('580');
  });

  it('restores the saved width on remount and supports keyboard resizing', async () => {
    window.localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, '640');
    await renderOpenPanel();

    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    const handle = screen.getByRole('separator', {
      name: 'Resize AI chat panel',
    });
    expect(aside).toHaveStyle({ width: '640px' });

    handle.focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(aside).toHaveStyle({ width: '664px' });
    expect(window.localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBe('664');

    await userEvent.keyboard('{Home}');
    expect(aside).toHaveStyle({ width: `${PANEL_MIN_WIDTH}px` });
    expect(window.localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBe(
      String(PANEL_MIN_WIDTH),
    );
  });
});
