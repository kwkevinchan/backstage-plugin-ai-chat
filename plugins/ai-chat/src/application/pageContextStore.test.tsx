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

import type { ReactNode } from 'react';
import { TestApiProvider } from '@backstage/test-utils';
import { render } from '@testing-library/react';
import {
  aiChatPageContextApiRef,
  useAiChatPageContext,
  type PageContextContribution,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { createAiChatPageContextStore } from './pageContextStore';

function ContextNode({
  contribution,
  children,
}: {
  contribution: PageContextContribution | undefined;
  children?: ReactNode;
}) {
  useAiChatPageContext(contribution);
  return <div>{children}</div>;
}

describe('createAiChatPageContextStore', () => {
  it('resolves direct registrations in LIFO order with idempotent unregister', () => {
    const store = createAiChatPageContextStore();
    expect(store.getCurrent()).toBeUndefined();

    const offA = store.register(() => ({ label: 'A' }));
    const offB = store.register(() => ({ label: 'B' }));
    expect(store.getCurrent()).toEqual({ label: 'B' });

    offB();
    offB();
    expect(store.getCurrent()).toEqual({ label: 'A' });

    offA();
    expect(store.getCurrent()).toBeUndefined();
  });

  it('falls through when the active provider returns undefined or throws', () => {
    const store = createAiChatPageContextStore();
    store.register(() => ({ label: 'Fallback' }));
    store.register(() => undefined);
    store.register(() => {
      throw new Error('boom');
    });

    expect(store.getCurrent()).toEqual({ label: 'Fallback' });
  });

  it('keeps innermost nested React hook on top across same-commit mounts, re-renders, and dynamic drawers', () => {
    const store = createAiChatPageContextStore();

    const { rerender } = render(
      <TestApiProvider apis={[[aiChatPageContextApiRef, store]]}>
        <ContextNode contribution={{ label: 'Outer v1' }}>
          <ContextNode contribution={{ label: 'Inner' }} />
        </ContextNode>
      </TestApiProvider>,
    );

    expect(store.getCurrent()).toEqual({ label: 'Inner' });

    // Re-rendering Outer does not overtake Inner; mounting a new Drawer wins.
    rerender(
      <TestApiProvider apis={[[aiChatPageContextApiRef, store]]}>
        <ContextNode contribution={{ label: 'Outer v2' }}>
          <ContextNode contribution={{ label: 'Inner' }} />
          <ContextNode contribution={{ label: 'Drawer' }} />
        </ContextNode>
      </TestApiProvider>,
    );

    expect(store.getCurrent()).toEqual({ label: 'Drawer' });

    // Unmounting Drawer falls back to Inner.
    rerender(
      <TestApiProvider apis={[[aiChatPageContextApiRef, store]]}>
        <ContextNode contribution={{ label: 'Outer v2' }}>
          <ContextNode contribution={{ label: 'Inner' }} />
        </ContextNode>
      </TestApiProvider>,
    );

    expect(store.getCurrent()).toEqual({ label: 'Inner' });
  });
});
