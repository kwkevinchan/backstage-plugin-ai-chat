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
  clampDiagramZoom,
  DEFAULT_DIAGRAM_TRANSFORM,
  formatZoomPercent,
  MAX_DIAGRAM_ZOOM,
  MIN_DIAGRAM_ZOOM,
  panBy,
  zoomByWheel,
  zoomIn,
  zoomOut,
} from './diagramZoom';

describe('diagramZoom domain helpers', () => {
  it('clamps zoom values to [0.25, 4] and handles non-finite inputs', () => {
    expect(clampDiagramZoom(0.1)).toBe(MIN_DIAGRAM_ZOOM);
    expect(clampDiagramZoom(10)).toBe(MAX_DIAGRAM_ZOOM);
    expect(clampDiagramZoom(1.25)).toBe(1.25);
    expect(clampDiagramZoom(Number.NaN)).toBe(1);
    expect(clampDiagramZoom(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('steps zoom in and out without exceeding bounds', () => {
    expect(zoomIn(DEFAULT_DIAGRAM_TRANSFORM).scale).toBe(1.25);
    expect(zoomOut(DEFAULT_DIAGRAM_TRANSFORM).scale).toBe(0.75);
    expect(zoomIn({ scale: MAX_DIAGRAM_ZOOM, x: 10, y: 20 })).toEqual({
      scale: MAX_DIAGRAM_ZOOM,
      x: 10,
      y: 20,
    });
    expect(zoomOut({ scale: MIN_DIAGRAM_ZOOM, x: 10, y: 20 })).toEqual({
      scale: MIN_DIAGRAM_ZOOM,
      x: 10,
      y: 20,
    });
  });

  it('zooms in on negative wheel deltaY and out on positive wheel deltaY', () => {
    expect(zoomByWheel(DEFAULT_DIAGRAM_TRANSFORM, -100).scale).toBe(1.25);
    expect(zoomByWheel(DEFAULT_DIAGRAM_TRANSFORM, 100).scale).toBe(0.75);
    expect(zoomByWheel(DEFAULT_DIAGRAM_TRANSFORM, 0)).toBe(
      DEFAULT_DIAGRAM_TRANSFORM,
    );
  });

  it('pans coordinates and formats percentages cleanly', () => {
    expect(panBy({ scale: 1.5, x: 10, y: -5 }, 25.4, -14.6)).toEqual({
      scale: 1.5,
      x: 35,
      y: -20,
    });
    expect(formatZoomPercent(1)).toBe('100%');
    expect(formatZoomPercent(0.25)).toBe('25%');
    expect(formatZoomPercent(4)).toBe('400%');
  });
});
