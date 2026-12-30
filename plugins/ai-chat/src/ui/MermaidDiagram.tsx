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

import { useEffect, useId, useState } from 'react';
import { useAuiState } from '@assistant-ui/react';
import type { SyntaxHighlighterProps } from '@assistant-ui/react-markdown';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { aiChatTranslationRef } from '../translation';
import { DiagramZoomViewer } from './DiagramZoomViewer';
import { cx } from './styles';
import { useThemeMode, type ThemeMode } from './useThemeMode';

type RenderState =
  | { status: 'idle' }
  | { status: 'blocked' }
  | { status: 'ready'; svg: string }
  | { status: 'error'; message?: string };

/**
 * Source that could make the browser fetch something while Mermaid draws it,
 * or from the drawn SVG: image shapes, HTML that loads a file, CSS URLs, and
 * configuration set by the diagram itself (a directive or frontmatter). The
 * last pattern is an escape that could spell one of these in another way.
 */
const LOADS_OUTSIDE: readonly RegExp[] = [
  /img["']?\s*:/i,
  /<\s*(img|image|video|audio|source|picture|iframe|object|embed|link|input|style)\b/i,
  /(url|image-set)\s*\(|@import/i,
  /%%\s*\{\s*["']?\s*init/i,
  /^---/,
  /\\[0-9a-fux]/i,
];

/** Settings a diagram cannot change. Mermaid adds them to its own list. */
const SECURE_KEYS = [
  'secure',
  'securityLevel',
  'startOnLoad',
  'maxTextSize',
  'suppressErrorRendering',
  'maxEdges',
  'themeCSS',
  'themeVariables',
  'fontFamily',
  'altFontFamily',
  'htmlLabels',
  'dompurifyConfig',
];

let renderQueue: Promise<unknown> = Promise.resolve();

/**
 * Serializes Mermaid renders because `mermaid.initialize` mutates global
 * configuration (theme and securityLevel). Always enforces
 * `securityLevel: 'strict'` so model output cannot execute scripts or event
 * handlers.
 */
function renderMermaidSvg(
  id: string,
  source: string,
  themeMode: ThemeMode,
): Promise<string> {
  const job = renderQueue.then(async () => {
    const mod = await import('mermaid');
    const mermaid = mod.default;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      // Labels are SVG text, not HTML that the browser would load files for.
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      secure: SECURE_KEYS,
      theme: themeMode === 'dark' ? 'dark' : 'default',
    });
    const result = await mermaid.render(id, source);
    return result.svg;
  });
  renderQueue = job.catch(() => undefined);
  return job;
}

function shortError(error: unknown): string | undefined {
  let raw = '';
  if (error instanceof Error) {
    raw = error.message;
  } else if (typeof error === 'string') {
    raw = error;
  }
  const line = raw.split(/\r?\n/)[0]?.trim();
  if (!line) return undefined;
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

/**
 * Renders fenced `mermaid` code blocks lazily after streaming ends, with
 * `securityLevel: 'strict'`, Backstage light/dark theme tracking, error
 * fallback to raw code, Diagram/Code view toggle, and Copy button. Source
 * that could load an outside resource is shown as code and never drawn.
 */
export function MermaidDiagram({
  code,
  components: { Pre, Code },
}: SyntaxHighlighterProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const streaming = useAuiState(
    s =>
      s.part.status.type === 'running' || s.message.status?.type === 'running',
  );
  const themeMode = useThemeMode();
  const rawId = useId();
  const diagramId = `mermaid-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [view, setView] = useState<'diagram' | 'code'>('diagram');
  const [copied, setCopied] = useState(false);
  const [state, setState] = useState<RenderState>({ status: 'idle' });

  useEffect(() => {
    if (streaming) {
      setState({ status: 'idle' });
      return undefined;
    }
    const trimmed = code.trim();
    if (!trimmed) {
      setState({ status: 'idle' });
      return undefined;
    }
    if (LOADS_OUTSIDE.some(pattern => pattern.test(trimmed))) {
      setState({ status: 'blocked' });
      return undefined;
    }
    let cancelled = false;
    renderMermaidSvg(diagramId, trimmed, themeMode).then(
      svg => {
        if (!cancelled) {
          setState({ status: 'ready', svg });
        }
      },
      error => {
        if (!cancelled) {
          setState({ status: 'error', message: shortError(error) });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [code, diagramId, streaming, themeMode]);

  const handleCopy = () => {
    const clipboard =
      typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clipboard?.writeText) return;
    clipboard.writeText(code.trimEnd()).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => undefined,
    );
  };

  const canShowDiagram = !streaming && state.status === 'ready';
  const showingDiagram = canShowDiagram && view === 'diagram';

  return (
    <div className={cx('chat-mermaid')}>
      <div className={cx('chat-mermaid-toolbar')}>
        <div
          className={cx('chat-mermaid-tabs')}
          role="group"
          aria-label="Mermaid view"
        >
          <button
            type="button"
            className={cx(
              'chat-mermaid-btn',
              showingDiagram && 'chat-mermaid-btn-active',
            )}
            aria-pressed={showingDiagram}
            disabled={!canShowDiagram}
            onClick={() => setView('diagram')}
          >
            Diagram
          </button>
          <button
            type="button"
            className={cx(
              'chat-mermaid-btn',
              !showingDiagram && 'chat-mermaid-btn-active',
            )}
            aria-pressed={!showingDiagram}
            onClick={() => setView('code')}
          >
            Code
          </button>
        </div>
        <button
          type="button"
          className={cx('chat-mermaid-btn')}
          onClick={handleCopy}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      {state.status === 'error' && !streaming && (
        <div className={cx('chat-mermaid-error')} role="status">
          {t('mermaid.error', {
            error: state.message ?? t('mermaid.invalid'),
          })}
        </div>
      )}
      {state.status === 'blocked' && !streaming && (
        <div className={cx('chat-mermaid-error')} role="status">
          {t('mermaid.blocked')}
        </div>
      )}
      {showingDiagram ? (
        <DiagramZoomViewer svgMarkup={state.svg} label="Mermaid diagram" />
      ) : (
        <Pre>
          <Code>{code}</Code>
        </Pre>
      )}
    </div>
  );
}
