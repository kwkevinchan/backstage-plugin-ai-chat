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

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import {
  DEFAULT_DIAGRAM_TRANSFORM,
  formatZoomPercent,
  MAX_DIAGRAM_ZOOM,
  MIN_DIAGRAM_ZOOM,
  panBy,
  zoomByWheel,
  zoomIn,
  zoomOut,
  type DiagramTransform,
} from '../domain/diagramZoom';
import { aiChatTranslationRef } from '../translation';
import { cx } from './styles';

export interface DiagramZoomViewerProps {
  /** Sanitized / locally generated SVG markup to display. */
  svgMarkup: string;
  /** Accessible label for the rendered diagram and fullscreen dialog title. */
  label: string;
}

interface ZoomViewportProps {
  svgMarkup: string;
  label: string;
  transform: DiagramTransform;
  onChange: React.Dispatch<React.SetStateAction<DiagramTransform>>;
  /** When true (fullscreen), plain wheel zooms; when false (inline), requires Ctrl/Cmd + wheel. */
  directWheelZoom: boolean;
  fullscreen?: boolean;
}

function ZoomViewport(props: ZoomViewportProps) {
  const { svgMarkup, label, transform, onChange, directWheelZoom, fullscreen } =
    props;
  const viewportRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef<{ x: number; y: number } | undefined>(undefined);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    const handleWheel = (event: WheelEvent) => {
      if (!directWheelZoom && !(event.ctrlKey || event.metaKey)) {
        return;
      }
      event.preventDefault();
      onChange(prev => zoomByWheel(prev, event.deltaY));
    };
    const handleMouseDown = (event: MouseEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      dragOrigin.current = { x: event.clientX, y: event.clientY };
      setDragging(true);
    };
    const handleDoubleClick = () => {
      onChange(DEFAULT_DIAGRAM_TRANSFORM);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    el.addEventListener('mousedown', handleMouseDown);
    el.addEventListener('dblclick', handleDoubleClick);
    return () => {
      el.removeEventListener('wheel', handleWheel);
      el.removeEventListener('mousedown', handleMouseDown);
      el.removeEventListener('dblclick', handleDoubleClick);
    };
  }, [directWheelZoom, onChange]);

  useEffect(() => {
    if (!dragging) return undefined;
    const handleMouseMove = (event: MouseEvent) => {
      const prev = dragOrigin.current;
      if (!prev) return;
      const dx = event.clientX - prev.x;
      const dy = event.clientY - prev.y;
      dragOrigin.current = { x: event.clientX, y: event.clientY };
      if (dx === 0 && dy === 0) return;
      onChange(current => panBy(current, dx, dy));
    };
    const handleMouseUp = () => {
      dragOrigin.current = undefined;
      setDragging(false);
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [dragging, onChange]);

  return (
    <div
      ref={viewportRef}
      className={cx(
        'chat-diagram-zoom-viewport',
        fullscreen && 'chat-diagram-zoom-viewport-fullscreen',
        dragging && 'chat-diagram-zoom-dragging',
      )}
      data-testid={
        fullscreen ? 'diagram-fullscreen-viewport' : 'diagram-inline-viewport'
      }
    >
      <div
        className={cx('chat-diagram-zoom-stage')}
        role="img"
        aria-label={label}
        style={{
          transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
        }}
        // SVG is either sanitized by Mermaid (securityLevel: 'strict') or
        // generated locally by Excalidraw exportToSvg from validated JSON.
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: svgMarkup }}
      />
    </div>
  );
}

interface ZoomControlsProps {
  transform: DiagramTransform;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
}

function ZoomControls(props: ZoomControlsProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { transform, onZoomIn, onZoomOut, onReset } = props;
  const atMin = transform.scale <= MIN_DIAGRAM_ZOOM;
  const atMax = transform.scale >= MAX_DIAGRAM_ZOOM;
  return (
    <div
      className={cx('chat-diagram-zoom-controls')}
      role="group"
      aria-label="Diagram zoom controls"
    >
      <button
        type="button"
        className={cx('chat-diagram-zoom-btn')}
        aria-label="Zoom out"
        title="Zoom out"
        disabled={atMin}
        onClick={onZoomOut}
      >
        −
      </button>
      <span
        className={cx('chat-diagram-zoom-pct')}
        aria-live="polite"
        data-testid="diagram-zoom-percent"
      >
        {formatZoomPercent(transform.scale)}
      </span>
      <button
        type="button"
        className={cx('chat-diagram-zoom-btn')}
        aria-label="Zoom in"
        title="Zoom in"
        disabled={atMax}
        onClick={onZoomIn}
      >
        +
      </button>
      <button
        type="button"
        className={cx('chat-diagram-zoom-btn')}
        aria-label="Reset zoom"
        title={t('diagram.reset')}
        onClick={onReset}
      >
        Fit
      </button>
    </div>
  );
}

/**
 * Shared pure-React pan, zoom, and fullscreen viewer for SVG diagrams
 * (Mermaid and Excalidraw). Preserves vector sharpness via CSS transforms and
 * avoids hijacking chat scroll by requiring Ctrl/Cmd + wheel while inline.
 */
export function DiagramZoomViewer(props: DiagramZoomViewerProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { svgMarkup, label } = props;
  const [inlineTransform, setInlineTransform] = useState<DiagramTransform>(
    DEFAULT_DIAGRAM_TRANSFORM,
  );
  const [fullscreen, setFullscreen] = useState(false);
  const [modalTransform, setModalTransform] = useState<DiagramTransform>(
    DEFAULT_DIAGRAM_TRANSFORM,
  );
  const fullscreenBtnRef = useRef<HTMLButtonElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);

  const closeFullscreen = useCallback(() => {
    setFullscreen(false);
    setTimeout(() => {
      fullscreenBtnRef.current?.focus();
    }, 0);
  }, []);

  const openFullscreen = useCallback(() => {
    setModalTransform(DEFAULT_DIAGRAM_TRANSFORM);
    setFullscreen(true);
  }, []);

  useEffect(() => {
    if (!fullscreen) return undefined;
    closeBtnRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeFullscreen();
      }
    };
    const backdrop = backdropRef.current;
    const handleBackdropPointerDown = (event: PointerEvent) => {
      event.stopPropagation();
    };
    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target === backdrop) {
        closeFullscreen();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    backdrop?.addEventListener('pointerdown', handleBackdropPointerDown);
    backdrop?.addEventListener('click', handleBackdropClick);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      backdrop?.removeEventListener('pointerdown', handleBackdropPointerDown);
      backdrop?.removeEventListener('click', handleBackdropClick);
    };
  }, [closeFullscreen, fullscreen]);

  const fullscreenOverlay = fullscreen ? (
    <div
      ref={backdropRef}
      className={cx('chat-diagram-fullscreen-backdrop')}
      data-testid="diagram-fullscreen-backdrop"
      data-ai-chat-root="true"
      data-react-aria-top-layer="true"
    >
      <div
        className={cx('chat-diagram-fullscreen-modal')}
        role="dialog"
        aria-modal="true"
        aria-label={`${label} (fullscreen)`}
      >
        <div className={cx('chat-diagram-fullscreen-bar')}>
          <span className={cx('chat-diagram-fullscreen-title')}>{label}</span>
          <div className={cx('chat-diagram-zoom-bar-right')}>
            <ZoomControls
              transform={modalTransform}
              onZoomIn={() => setModalTransform(zoomIn)}
              onZoomOut={() => setModalTransform(zoomOut)}
              onReset={() => setModalTransform(DEFAULT_DIAGRAM_TRANSFORM)}
            />
            <button
              ref={closeBtnRef}
              type="button"
              className={cx('chat-diagram-zoom-btn')}
              aria-label="Close fullscreen"
              onClick={closeFullscreen}
            >
              Close
            </button>
          </div>
        </div>
        <ZoomViewport
          svgMarkup={svgMarkup}
          label={label}
          transform={modalTransform}
          onChange={setModalTransform}
          directWheelZoom
          fullscreen
        />
      </div>
    </div>
  ) : null;

  return (
    <div className={cx('chat-diagram-zoom')}>
      <div className={cx('chat-diagram-zoom-bar')}>
        <span className={cx('chat-diagram-zoom-hint')}>
          {t('diagram.hint')}
        </span>
        <div className={cx('chat-diagram-zoom-bar-right')}>
          <ZoomControls
            transform={inlineTransform}
            onZoomIn={() => setInlineTransform(zoomIn)}
            onZoomOut={() => setInlineTransform(zoomOut)}
            onReset={() => setInlineTransform(DEFAULT_DIAGRAM_TRANSFORM)}
          />
          <button
            ref={fullscreenBtnRef}
            type="button"
            className={cx('chat-diagram-zoom-btn')}
            aria-label="Fullscreen"
            title="Open diagram in fullscreen"
            onClick={openFullscreen}
          >
            Fullscreen
          </button>
        </div>
      </div>

      {fullscreen ? (
        <div className={cx('chat-diagram-zoom-placeholder')}>
          {t('diagram.inFullscreen')}
        </div>
      ) : (
        <ZoomViewport
          svgMarkup={svgMarkup}
          label={label}
          transform={inlineTransform}
          onChange={setInlineTransform}
          directWheelZoom={false}
        />
      )}

      {fullscreenOverlay &&
        (typeof document !== 'undefined'
          ? createPortal(fullscreenOverlay, document.body)
          : fullscreenOverlay)}
    </div>
  );
}
