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
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { AiChatToolResultProps } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import {
  loadExcalidraw,
  loadExcalidrawEditor,
} from '../adapters/diagramLoaders';
import { layoutExcalidrawDiagram } from '../adapters/excalidrawLayout';
import {
  buildExcalidrawElements,
  type ExcalidrawElementRecord,
} from '../domain/excalidrawElements';
import {
  excalidrawFilename,
  parseExcalidrawSpec,
} from '../domain/excalidrawSpec';
import { aiChatTranslationRef, type Translate } from '../translation';
import { textOf, type UiText } from '../domain/uiText';
import { DiagramZoomViewer } from './DiagramZoomViewer';
import { useAppLanguage } from '../application/useAppLanguage';
import { cx } from './styles';
import { useThemeMode, type ThemeMode } from './useThemeMode';

const LazyExcalidrawCanvas = lazy(async () => {
  const mod = await loadExcalidrawEditor();
  return { default: mod.Excalidraw };
});

type RenderState =
  | { status: 'loading' }
  | {
      status: 'ready';
      svgMarkup: string;
      elements: ExcalidrawElementRecord[];
    }
  | { status: 'error'; message: UiText };

async function renderElementsToSvg(
  elements: readonly ExcalidrawElementRecord[],
  themeMode: ThemeMode,
): Promise<string> {
  const { exportToSvg } = await loadExcalidraw();
  const svg = await exportToSvg({
    elements,
    appState: {
      exportBackground: true,
      exportWithDarkMode: themeMode === 'dark',
      exportEmbedScene: true,
      // Excalidraw's dark mode applies CSS invert(93%) hue-rotate(180deg) to
      // light-space colors. Passing #ffffff here yields a crisp dark canvas
      // (~#121212) with high-contrast light text in dark mode instead of
      // double-inverting a dark background back to light gray.
      viewBackgroundColor: '#ffffff',
    },
    files: null,
  });
  return new XMLSerializer().serializeToString(svg);
}

function triggerSvgDownload(svgMarkup: string, filename: string): void {
  const blob = new Blob([svgMarkup], {
    type: 'image/svg+xml;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Custom `AiChatToolResult` renderer for `diagram:render-excalidraw`: lazily
 * computes a non-overlapping ELK compound layout, builds Excalidraw elements
 * with bound text and arrows, renders an embedded-scene SVG via `exportToSvg`,
 * and offers `.excalidraw.svg` download plus an optional live editor modal.
 */
export function ExcalidrawToolResult(props: AiChatToolResultProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const language = useAppLanguage();
  const themeMode = useThemeMode();
  const spec = useMemo(
    () => parseExcalidrawSpec(props.output) ?? parseExcalidrawSpec(props.input),
    [props.input, props.output],
  );
  const [state, setState] = useState<RenderState>({ status: 'loading' });
  const [editing, setEditing] = useState(false);
  const editedElementsRef = useRef<ExcalidrawElementRecord[] | undefined>(
    undefined,
  );
  const [customElements, setCustomElements] = useState<
    ExcalidrawElementRecord[] | undefined
  >(undefined);

  useEffect(() => {
    if (props.status === 'running') {
      setState({ status: 'loading' });
      return undefined;
    }
    if (props.status === 'unknown') {
      setState({
        status: 'error',
        message: { say: tr => tr('excalidraw.resultUnknown') },
      });
      return undefined;
    }
    if (props.status === 'failed') {
      setState({
        status: 'error',
        message: props.errorText ?? { say: tr => tr('excalidraw.failed') },
      });
      return undefined;
    }
    if (!spec) {
      setState({
        status: 'error',
        message: { say: tr => tr('excalidraw.invalid') },
      });
      return undefined;
    }

    let cancelled = false;
    setState({ status: 'loading' });

    const run = async () => {
      const elements =
        customElements ??
        buildExcalidrawElements(await layoutExcalidrawDiagram(spec));
      const svgMarkup = await renderElementsToSvg(elements, themeMode);
      if (!cancelled) {
        setState({ status: 'ready', svgMarkup, elements });
      }
    };

    run().catch(error => {
      if (!cancelled) {
        const message =
          error instanceof Error
            ? error.message
            : { say: (tr: Translate) => tr('excalidraw.notRendered') };
        setState({ status: 'error', message });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [customElements, props.errorText, props.status, spec, themeMode]);

  const filename = excalidrawFilename(spec?.title);

  const handleDownload = useCallback(() => {
    if (state.status !== 'ready') return;
    triggerSvgDownload(state.svgMarkup, filename);
  }, [filename, state]);

  const handleApplyEdit = useCallback(() => {
    if (editedElementsRef.current && editedElementsRef.current.length > 0) {
      setCustomElements([...editedElementsRef.current]);
    }
    setEditing(false);
  }, []);

  return (
    <div className={cx('chat-excalidraw')}>
      <div className={cx('chat-excalidraw-toolbar')}>
        <span className={cx('chat-excalidraw-title')}>
          {spec?.title ?? 'Excalidraw diagram'}
        </span>
        <div className={cx('chat-excalidraw-actions')}>
          {!props.readOnly && state.status === 'ready' && (
            <button
              type="button"
              className={cx('chat-excalidraw-btn')}
              onClick={() => {
                editedElementsRef.current = state.elements;
                setEditing(true);
              }}
            >
              Edit
            </button>
          )}
          <button
            type="button"
            className={cx('chat-excalidraw-btn')}
            disabled={state.status !== 'ready'}
            onClick={handleDownload}
          >
            Download .excalidraw.svg
          </button>
        </div>
      </div>

      {state.status === 'loading' && (
        <div className={cx('chat-excalidraw-status')} role="status">
          {t('excalidraw.loading')}
        </div>
      )}
      {state.status === 'error' && (
        <div className={cx('chat-excalidraw-error')} role="alert">
          {textOf(t, state.message)}
        </div>
      )}
      {state.status === 'ready' && (
        <DiagramZoomViewer
          svgMarkup={state.svgMarkup}
          label={spec?.title ?? 'Excalidraw diagram'}
        />
      )}

      {editing && state.status === 'ready' && (
        <div
          className={cx('chat-excalidraw-modal-backdrop')}
          role="dialog"
          aria-modal="true"
          aria-label="Edit Excalidraw diagram"
        >
          <div className={cx('chat-excalidraw-modal')}>
            <div className={cx('chat-excalidraw-modal-bar')}>
              <span className={cx('chat-excalidraw-title')}>
                {spec?.title ?? 'Edit diagram'}
              </span>
              <div className={cx('chat-excalidraw-actions')}>
                <button
                  type="button"
                  className={cx('chat-excalidraw-btn')}
                  onClick={handleApplyEdit}
                >
                  Apply &amp; close
                </button>
                <button
                  type="button"
                  className={cx('chat-excalidraw-btn')}
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
            <div className={cx('chat-excalidraw-modal-body')}>
              <Suspense
                fallback={
                  <div className={cx('chat-excalidraw-status')} role="status">
                    {t('excalidraw.loadingEditor')}
                  </div>
                }
              >
                <LazyExcalidrawCanvas
                  theme={themeMode}
                  langCode={language}
                  initialData={{
                    elements: state.elements as never,
                    appState: {
                      viewBackgroundColor: '#ffffff',
                    },
                  }}
                  onChange={elements => {
                    editedElementsRef.current =
                      elements as unknown as ExcalidrawElementRecord[];
                  }}
                />
              </Suspense>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
