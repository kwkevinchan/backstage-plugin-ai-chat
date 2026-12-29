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

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DiagramZoomViewer } from './DiagramZoomViewer';
import { TranslationProvider } from '../__testUtils__/translation';

const SAMPLE_SVG =
  '<svg data-testid="sample-svg" viewBox="0 0 100 60"><rect width="100" height="60" /></svg>';

describe('DiagramZoomViewer', () => {
  it('supports zoom in, zoom out, bounds clamping, and reset via Fit button', async () => {
    render(<DiagramZoomViewer svgMarkup={SAMPLE_SVG} label="Architecture" />, {
      wrapper: TranslationProvider,
    });

    const pct = screen.getByTestId('diagram-zoom-percent');
    const zoomInBtn = screen.getByRole('button', { name: 'Zoom in' });
    const zoomOutBtn = screen.getByRole('button', { name: 'Zoom out' });
    const resetBtn = screen.getByRole('button', { name: 'Reset zoom' });
    const stage = screen.getByRole('img', { name: 'Architecture' });

    expect(pct).toHaveTextContent('100%');
    expect(stage.style.transform).toBe('translate(0px, 0px) scale(1)');

    await userEvent.click(zoomInBtn);
    expect(pct).toHaveTextContent('125%');
    expect(stage.style.transform).toBe('translate(0px, 0px) scale(1.25)');

    // Click zoom out down to the 25% minimum floor.
    for (let i = 0; i < 6; i += 1) {
      if (!zoomOutBtn.hasAttribute('disabled')) {
        await userEvent.click(zoomOutBtn);
      }
    }
    expect(pct).toHaveTextContent('25%');
    expect(zoomOutBtn).toBeDisabled();

    // Reset back to 100%.
    await userEvent.click(resetBtn);
    expect(pct).toHaveTextContent('100%');
    expect(zoomOutBtn).toBeEnabled();

    // Zoom in up to the 400% ceiling.
    for (let i = 0; i < 14; i += 1) {
      if (!zoomInBtn.hasAttribute('disabled')) {
        await userEvent.click(zoomInBtn);
      }
    }
    expect(pct).toHaveTextContent('400%');
    expect(zoomInBtn).toBeDisabled();
  });

  it('pans by dragging and resets on double-click', () => {
    render(<DiagramZoomViewer svgMarkup={SAMPLE_SVG} label="Flow" />, {
      wrapper: TranslationProvider,
    });

    const viewport = screen.getByTestId('diagram-inline-viewport');
    const stage = screen.getByRole('img', { name: 'Flow' });

    fireEvent.mouseDown(viewport, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 145, clientY: 120 });
    fireEvent.mouseUp(window);

    expect(stage.style.transform).toBe('translate(45px, 20px) scale(1)');

    fireEvent.doubleClick(viewport);
    expect(stage.style.transform).toBe('translate(0px, 0px) scale(1)');
  });

  it('ignores plain wheel scroll in inline mode and zooms only on Ctrl/Meta + wheel', () => {
    render(<DiagramZoomViewer svgMarkup={SAMPLE_SVG} label="Inline Scroll" />, {
      wrapper: TranslationProvider,
    });

    const viewport = screen.getByTestId('diagram-inline-viewport');
    const pct = screen.getByTestId('diagram-zoom-percent');

    const plainWheel = new WheelEvent('wheel', {
      deltaY: -100,
      bubbles: true,
      cancelable: true,
    });
    fireEvent(viewport, plainWheel);
    expect(plainWheel.defaultPrevented).toBe(false);
    expect(pct).toHaveTextContent('100%');

    const ctrlWheel = new WheelEvent('wheel', {
      deltaY: -100,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    fireEvent(viewport, ctrlWheel);
    expect(ctrlWheel.defaultPrevented).toBe(true);
    expect(pct).toHaveTextContent('125%');
  });

  it('opens fullscreen dialog with direct wheel zoom, closes on Escape, and restores focus', async () => {
    render(<DiagramZoomViewer svgMarkup={SAMPLE_SVG} label="Deploy Map" />, {
      wrapper: TranslationProvider,
    });

    const fullscreenBtn = screen.getByRole('button', { name: 'Fullscreen' });
    await userEvent.click(fullscreenBtn);

    const dialog = screen.getByRole('dialog', {
      name: 'Deploy Map (fullscreen)',
    });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByTestId('sample-svg')).toBeInTheDocument();

    const fsViewport = within(dialog).getByTestId(
      'diagram-fullscreen-viewport',
    );
    const fsWheel = new WheelEvent('wheel', {
      deltaY: -100,
      bubbles: true,
      cancelable: true,
    });
    fireEvent(fsViewport, fsWheel);
    expect(fsWheel.defaultPrevented).toBe(true);
    expect(
      within(dialog).getByTestId('diagram-zoom-percent'),
    ).toHaveTextContent('125%');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(
      screen.queryByRole('dialog', { name: 'Deploy Map (fullscreen)' }),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(fullscreenBtn).toHaveFocus());
  });

  it('portals fullscreen overlay and keeps Escape and backdrop pointerdown from reaching host panels', async () => {
    const onAsideEscape = jest.fn();
    const onDocumentEscape = jest.fn();
    const onDocumentPointerDown = jest.fn();

    const { container } = render(
      <aside data-testid="host-panel">
        <DiagramZoomViewer svgMarkup={SAMPLE_SVG} label="Panel Diagram" />
      </aside>,
      { wrapper: TranslationProvider },
    );
    const aside = screen.getByTestId('host-panel');
    const asideKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onAsideEscape();
    };
    const docKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onDocumentEscape();
    };
    aside.addEventListener('keydown', asideKeyDown);
    document.addEventListener('keydown', docKeyDown);
    document.addEventListener('pointerdown', onDocumentPointerDown);

    try {
      const fullscreenBtn = screen.getByRole('button', { name: 'Fullscreen' });
      await userEvent.click(fullscreenBtn);

      const dialog = screen.getByRole('dialog', {
        name: 'Panel Diagram (fullscreen)',
      });
      // Portaled to document.body rather than inside the host panel container.
      expect(container.contains(dialog)).toBe(false);
      expect(document.body.contains(dialog)).toBe(true);

      // Escape pressed on the focused Close button must not leak to aside or document.
      const closeBtn = within(dialog).getByRole('button', {
        name: 'Close fullscreen',
      });
      fireEvent.keyDown(closeBtn, { key: 'Escape', bubbles: true });
      expect(
        screen.queryByRole('dialog', { name: 'Panel Diagram (fullscreen)' }),
      ).not.toBeInTheDocument();
      expect(onAsideEscape).not.toHaveBeenCalled();
      expect(onDocumentEscape).not.toHaveBeenCalled();

      // Reopen and click backdrop: closes fullscreen without leaking pointerdown.
      await userEvent.click(fullscreenBtn);
      onDocumentPointerDown.mockClear();
      const backdrop = screen.getByTestId('diagram-fullscreen-backdrop');
      fireEvent.pointerDown(backdrop, { bubbles: true });
      fireEvent.click(backdrop);
      expect(
        screen.queryByRole('dialog', { name: 'Panel Diagram (fullscreen)' }),
      ).not.toBeInTheDocument();
      expect(onDocumentPointerDown).not.toHaveBeenCalled();
    } finally {
      aside.removeEventListener('keydown', asideKeyDown);
      document.removeEventListener('keydown', docKeyDown);
      document.removeEventListener('pointerdown', onDocumentPointerDown);
    }
  });
});
