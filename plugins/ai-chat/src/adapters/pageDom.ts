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

// Reads visible text from the document, across open Shadow DOM trees.

/** Maximum URL length retained inline as `[text](url)` before falling back to plain text. */
const MAX_LINK_URL_LENGTH = 200;

const EXCLUDED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'SVG',
  'TEMPLATE',
  'IFRAME',
  'CANVAS',
  'AUDIO',
  'VIDEO',
  'OBJECT',
  'EMBED',
]);

// eslint-disable-next-line no-control-regex
const UNSAFE_URL_CHARS = /[\s\u0000-\u001f\u007f-\u009f]/;

function isHiddenElement(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  if (EXCLUDED_TAGS.has(tag)) return true;
  if (el.hasAttribute('data-ai-chat-root')) return true;
  if (el.hasAttribute('data-ai-chat-ignore')) return true;
  if (el.hasAttribute('hidden')) return true;
  if (el.getAttribute('aria-hidden') === 'true') return true;
  if (
    tag === 'INPUT' &&
    ['password', 'hidden'].includes(
      (el.getAttribute('type') ?? '').toLowerCase(),
    )
  ) {
    return true;
  }
  const htmlEl = el as HTMLElement;
  if (htmlEl.style) {
    if (
      htmlEl.style.display === 'none' ||
      htmlEl.style.visibility === 'hidden'
    ) {
      return true;
    }
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.getComputedStyle === 'function'
  ) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return true;
    }
  }
  return false;
}

/** Walks up the DOM tree, crossing open ShadowRoot boundaries via `root.host`. */
function parentElementAcrossShadow(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode?.();
  if (root && 'host' in root && root.host instanceof Element) {
    return root.host;
  }
  return null;
}

export function isExcludedByAncestor(el: Element): boolean {
  let current: Element | null = el;
  while (current) {
    if (isHiddenElement(current)) return true;
    current = parentElementAcrossShadow(current);
  }
  return false;
}

export function isInsideCaptured(
  el: Element,
  captured: ReadonlySet<Element>,
): boolean {
  let current: Element | null = el;
  while (current) {
    if (captured.has(current)) return true;
    current = parentElementAcrossShadow(current);
  }
  return false;
}

/**
 * Traverses `root` in document order, descending into open `shadowRoot` trees
 * while pruning excluded/hidden subtrees early.
 */
export function queryAllAcrossShadow(
  root: Element,
  selector: string,
): Element[] {
  const matches: Element[] = [];
  const visit = (container: ParentNode) => {
    const children = container.children;
    for (let i = 0; i < children.length; i++) {
      const el = children[i];
      if (isHiddenElement(el)) continue;
      if (el.matches(selector)) {
        matches.push(el);
      }
      if (el.shadowRoot) {
        visit(el.shadowRoot);
      }
      visit(el);
    }
  };
  if (!isHiddenElement(root)) {
    if (root.matches(selector)) matches.push(root);
    if (root.shadowRoot) visit(root.shadowRoot);
    visit(root);
  }
  return matches;
}

export function normalizeInline(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function normalizeBlock(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Returns a safe link URL for `[text](url)` output, keeping only same-origin
 * relative paths starting with a single `/` or `http:` / `https:` URLs within
 * {@link MAX_LINK_URL_LENGTH}. Drops anchors (`#...`), `javascript:`, `data:`,
 * `mailto:`, protocol-relative (`//...`), and overlong URLs.
 */
function safeLinkHref(rawHref: string | null): string | undefined {
  if (!rawHref) return undefined;
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed.length > MAX_LINK_URL_LENGTH) return undefined;
  if (trimmed.startsWith('#') || UNSAFE_URL_CHARS.test(trimmed)) {
    return undefined;
  }
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? undefined : trimmed;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return trimmed;
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Collects visible text from an element subtree (including open Shadow DOM),
 * formatting safe links as `[text](url)` and skipping excluded nodes and
 * password inputs.
 */
export function visibleTextOf(
  root: Element,
  skipRoots?: ReadonlySet<Element>,
): string {
  const parts: string[] = [];

  function walkChildren(container: ParentNode, hostLightFallback?: Element) {
    for (let child = container.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 1 && (child as Element).tagName === 'SLOT') {
        const slot = child as HTMLSlotElement;
        if (skipRoots?.has(slot) || isHiddenElement(slot)) {
          continue;
        }
        if (typeof slot.assignedNodes === 'function') {
          for (const node of slot.assignedNodes({ flatten: true })) {
            walk(node);
          }
        } else if (
          !slot.getAttribute('name') &&
          hostLightFallback &&
          hostLightFallback.childNodes.length > 0
        ) {
          for (
            let light = hostLightFallback.firstChild;
            light;
            light = light.nextSibling
          ) {
            walk(light);
          }
        } else {
          for (
            let fallback = slot.firstChild;
            fallback;
            fallback = fallback.nextSibling
          ) {
            walk(fallback);
          }
        }
        continue;
      }
      walk(child, hostLightFallback);
    }
  }

  function walk(node: Node, hostLightFallback?: Element) {
    if (node.nodeType === 3 /* TEXT_NODE */) {
      const value = node.nodeValue ?? '';
      if (value.trim().length > 0) {
        parts.push(value);
      }
      return;
    }
    if (node.nodeType !== 1 /* ELEMENT_NODE */) return;
    const el = node as Element;
    if (skipRoots?.has(el)) return;
    if (isHiddenElement(el)) return;
    if (el.tagName === 'BR') {
      parts.push('\n');
      return;
    }
    if (el.tagName === 'A' && el !== root) {
      const linkText = normalizeInline(visibleTextOf(el, skipRoots));
      if (!linkText) return;
      const href = safeLinkHref(el.getAttribute('href'));
      if (href && href !== linkText) {
        parts.push(`[${linkText}](${href})`);
      } else {
        parts.push(linkText);
      }
      return;
    }
    const isBlock =
      el.tagName === 'P' ||
      el.tagName === 'DIV' ||
      el.tagName === 'LI' ||
      el.tagName === 'TR' ||
      el.tagName === 'PRE' ||
      el.tagName === 'SECTION' ||
      el.tagName === 'ARTICLE' ||
      /^H[1-6]$/.test(el.tagName);
    if (isBlock && parts.length > 0) parts.push('\n');
    if (el.shadowRoot) {
      walkChildren(el.shadowRoot, el);
    } else {
      walkChildren(el, hostLightFallback);
    }
    if (isBlock) parts.push('\n');
  }

  walk(root);
  return normalizeBlock(parts.join(' ').replace(/ *\n */g, '\n'));
}

export function serializeTable(table: Element): string {
  const rows: string[] = [];
  const trList = queryAllAcrossShadow(table, 'tr');
  for (const tr of trList) {
    if (isExcludedByAncestor(tr)) continue;
    const cells: string[] = [];
    const cellList = queryAllAcrossShadow(tr, 'th, td');
    for (const cell of cellList) {
      // Only include cells directly belonging to this row (avoid nested table double-count).
      if (cell.closest('tr') !== tr) continue;
      if (isHiddenElement(cell)) continue;
      const text = normalizeInline(visibleTextOf(cell));
      if (text) cells.push(text);
    }
    if (cells.length > 0) {
      rows.push(`| ${cells.join(' | ')} |`);
    }
  }
  return rows.join('\n');
}
