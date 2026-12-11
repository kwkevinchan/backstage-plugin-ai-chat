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

export const MIN_DIAGRAM_ZOOM = 0.25;
export const MAX_DIAGRAM_ZOOM = 4;
export const DIAGRAM_ZOOM_STEP = 0.25;

export interface DiagramTransform {
  scale: number;
  x: number;
  y: number;
}

export const DEFAULT_DIAGRAM_TRANSFORM: DiagramTransform = {
  scale: 1,
  x: 0,
  y: 0,
};

/** Clamps a diagram zoom scale to `[MIN_DIAGRAM_ZOOM, MAX_DIAGRAM_ZOOM]`. */
export function clampDiagramZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  const rounded = Math.round(scale * 100) / 100;
  return Math.min(MAX_DIAGRAM_ZOOM, Math.max(MIN_DIAGRAM_ZOOM, rounded));
}

export function zoomIn(transform: DiagramTransform): DiagramTransform {
  return {
    ...transform,
    scale: clampDiagramZoom(transform.scale + DIAGRAM_ZOOM_STEP),
  };
}

export function zoomOut(transform: DiagramTransform): DiagramTransform {
  return {
    ...transform,
    scale: clampDiagramZoom(transform.scale - DIAGRAM_ZOOM_STEP),
  };
}

/** Adjusts zoom scale by one step based on vertical wheel direction. */
export function zoomByWheel(
  transform: DiagramTransform,
  deltaY: number,
): DiagramTransform {
  if (deltaY < 0) return zoomIn(transform);
  if (deltaY > 0) return zoomOut(transform);
  return transform;
}

export function panBy(
  transform: DiagramTransform,
  dx: number,
  dy: number,
): DiagramTransform {
  return {
    ...transform,
    x: Math.round(transform.x + dx),
    y: Math.round(transform.y + dy),
  };
}

export function formatZoomPercent(scale: number): string {
  return `${Math.round(clampDiagramZoom(scale) * 100)}%`;
}
