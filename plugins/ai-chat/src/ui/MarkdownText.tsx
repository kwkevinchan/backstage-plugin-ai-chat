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

import { useCallback, type ComponentProps } from 'react';
import { configApiRef, useApiHolder } from '@backstage/core-plugin-api';
import { useAuiState } from '@assistant-ui/react';
import {
  MarkdownTextPrimitive,
  type CodeHeaderProps,
} from '@assistant-ui/react-markdown';
import { RiCheckLine, RiFileCopyLine } from '@remixicon/react';
import remarkGfm from 'remark-gfm';
import { useCopyToClipboard } from '../application/useCopyToClipboard';
import { Anchor } from './LinkedText';
import { MermaidDiagram } from './MermaidDiagram';
import { cx } from './styles';

const SAFE_URL = /^(https?:\/\/|mailto:)/i;
// eslint-disable-next-line no-control-regex -- reject control characters stripped by URL parsers
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const UNSAFE_ROOT_PREFIX = /^\/(?:[/\\]|%2f|%5c)/i;

/**
 * Only `http:`, `https:` and `mailto:` targets are kept (S-02). When
 * `appBaseUrl` is given, a root-relative path starting with a single `/`
 * (not `//`, `/\`, or their percent-encoded forms) is resolved under
 * `appBaseUrl` and kept only when the result is same-origin with `appBaseUrl`
 * and passes the scheme check. Any other target, such as `javascript:`,
 * `data:` or a relative path without `appBaseUrl`, becomes empty, and the link
 * shows its label only.
 */
export function safeUrl(url: string, appBaseUrl?: string): string {
  if (SAFE_URL.test(url)) {
    return url;
  }
  if (
    !appBaseUrl ||
    !url.startsWith('/') ||
    UNSAFE_ROOT_PREFIX.test(url) ||
    CONTROL_CHARS.test(url)
  ) {
    return '';
  }
  let base: URL;
  try {
    base = new URL(appBaseUrl);
  } catch {
    return '';
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    return '';
  }
  const basePath = base.pathname.replace(/\/+$/, '');
  let resolved: URL;
  try {
    resolved = new URL(`${base.origin}${basePath}${url}`);
  } catch {
    return '';
  }
  if (resolved.origin !== base.origin) {
    return '';
  }
  return SAFE_URL.test(resolved.href) ? resolved.href : '';
}

type Props<T extends 'a' | 'h2' | 'li' | 'section'> = ComponentProps<T> & {
  'data-footnote-backref'?: unknown;
  'data-footnotes'?: unknown;
};

function Link(props: Props<'a'>) {
  // The way back from a footnote to its reference: a link inside the page,
  // which this component does not make.
  if (props['data-footnote-backref'] !== undefined) return null;
  const { href, children } = props;
  return href ? <Anchor href={href}>{children}</Anchor> : <>{children}</>;
}

// GFM footnotes get ids (`user-content-fn-1`, `footnote-label`) that repeat in
// every answer with a footnote, and a heading for screen readers only. The
// notes show as a plain list at the end of the answer: no ids, no heading,
// no links inside the page.
function Section({ children, ...props }: Props<'section'>) {
  if (props['data-footnotes'] === undefined)
    return <section>{children}</section>;
  return <div className={cx('chat-footnotes')}>{children}</div>;
}

function Heading2({ children, className }: Props<'h2'>) {
  if (className === 'sr-only') return null;
  return <h2>{children}</h2>;
}

function ListItem({ children }: Props<'li'>) {
  return <li>{children}</li>;
}

function CodeBlockHeader({ language, code }: CodeHeaderProps) {
  const streaming = useAuiState(
    s =>
      s.part.status.type === 'running' || s.message.status?.type === 'running',
  );
  const { copied, copy } = useCopyToClipboard();
  const textToCopy = code.replace(/\n$/, '');

  return (
    <div className={cx('chat-code-header')}>
      <span className={cx('chat-code-language')}>{language || ''}</span>
      {!streaming && (
        <button
          type="button"
          className={cx(
            'chat-copy-button',
            copied && 'chat-copy-button-copied',
          )}
          aria-label={copied ? 'Copied' : 'Copy code'}
          onClick={() => void copy(textToCopy)}
        >
          {copied ? (
            <RiCheckLine size="1em" aria-hidden="true" />
          ) : (
            <RiFileCopyLine size="1em" aria-hidden="true" />
          )}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      )}
      <span className={cx('chat-sr-only')} role="status" aria-live="polite">
        {copied ? 'Copied' : ''}
      </span>
    </div>
  );
}

const EmptyCodeHeader = () => null;
const plugins = [remarkGfm];
const disallowed = ['img'];
const components = {
  a: Link,
  section: Section,
  h2: Heading2,
  li: ListItem,
  CodeHeader: CodeBlockHeader,
};
const componentsByLanguage = {
  mermaid: {
    SyntaxHighlighter: MermaidDiagram,
    CodeHeader: EmptyCodeHeader,
  },
};

/**
 * The text of an assistant message as Markdown with GFM (tables, lists,
 * strike-through, bare addresses as links). It loads nothing (S-02): images
 * are not rendered, HTML in the text is shown as text (there is no
 * `rehype-raw`), and a link keeps only an `http:`, `https:` or `mailto:`
 * target (with single-`/` paths resolved under `app.baseUrl` when same-origin).
 * Fenced `mermaid` blocks render lazily as SVG diagrams after streaming ends.
 */
export function MarkdownText() {
  const appBaseUrl = useApiHolder()
    .get(configApiRef)
    ?.getOptionalString('app.baseUrl');
  const urlTransform = useCallback(
    (url: string) => safeUrl(url, appBaseUrl),
    [appBaseUrl],
  );
  return (
    <MarkdownTextPrimitive
      className={cx('chat-markdown')}
      smooth={false}
      remarkPlugins={plugins}
      disallowedElements={disallowed}
      urlTransform={urlTransform}
      components={components}
      componentsByLanguage={componentsByLanguage}
    />
  );
}
