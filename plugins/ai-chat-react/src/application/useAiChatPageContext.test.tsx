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
  type AiChatPageContextApi,
  type PageContextContribution,
} from '../pageContext';
import { useAiChatPageContext } from './useAiChatPageContext';

const PAGE_CONTEXT_ORDER = Symbol.for(
  '@kwkevinchan/backstage-plugin-ai-chat/page-context-order',
);

function createFakePageContextApi(): AiChatPageContextApi & {
  registerCount: number;
  unregisterCount: number;
} {
  const entries: Array<{
    id: symbol;
    read: () => PageContextContribution | undefined;
    order?: number;
  }> = [];

  const api = {
    registerCount: 0,
    unregisterCount: 0,
    register(provider: () => PageContextContribution | undefined) {
      api.registerCount += 1;
      const id = Symbol('entry');
      const rawOrder = (provider as unknown as Record<symbol, unknown>)[
        PAGE_CONTEXT_ORDER
      ];
      const order = typeof rawOrder === 'number' ? rawOrder : undefined;
      const entry = { id, read: provider, order };
      if (order === undefined) {
        entries.push(entry);
      } else {
        let insertAt = entries.length;
        while (insertAt > 0) {
          const prev = entries[insertAt - 1];
          if (prev.order !== undefined && prev.order > order) {
            insertAt -= 1;
          } else {
            break;
          }
        }
        entries.splice(insertAt, 0, entry);
      }
      return () => {
        api.unregisterCount += 1;
        const idx = entries.findIndex(item => item.id === id);
        if (idx !== -1) entries.splice(idx, 1);
      };
    },
    getCurrent() {
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        const value = entries[i].read();
        if (value !== undefined) return value;
      }
      return undefined;
    },
  };
  return api;
}

function StaticPage({
  contribution,
  children,
}: {
  contribution: PageContextContribution | undefined;
  children?: ReactNode;
}) {
  useAiChatPageContext(contribution);
  return <div>{children}</div>;
}

function LazyPage({
  value,
  onEvaluate,
}: {
  value: string;
  onEvaluate: jest.Mock;
}) {
  useAiChatPageContext(() => {
    onEvaluate(value);
    return {
      label: `Draft ${value}`,
      data: { draft: value },
    };
  });
  return <div>{value}</div>;
}

describe('useAiChatPageContext', () => {
  it('registers static contribution on mount and clears it on unmount', () => {
    const api = createFakePageContextApi();
    const { unmount } = render(
      <TestApiProvider apis={[[aiChatPageContextApiRef, api]]}>
        <StaticPage
          contribution={{
            label: 'Workflow wf-1',
            params: { workflowId: 'wf-1' },
            actions: ['temporal:get-workflow'],
          }}
        />
      </TestApiProvider>,
    );

    expect(api.registerCount).toBe(1);
    expect(api.getCurrent()).toEqual({
      label: 'Workflow wf-1',
      params: { workflowId: 'wf-1' },
      actions: ['temporal:get-workflow'],
    });

    unmount();
    expect(api.unregisterCount).toBe(1);
    expect(api.getCurrent()).toBeUndefined();
  });

  it('evaluates lazy callbacks only on demand without re-registering across re-renders', () => {
    const api = createFakePageContextApi();
    const onEvaluate = jest.fn();

    const { rerender } = render(
      <TestApiProvider apis={[[aiChatPageContextApiRef, api]]}>
        <LazyPage value="v1" onEvaluate={onEvaluate} />
      </TestApiProvider>,
    );

    expect(api.registerCount).toBe(1);
    expect(onEvaluate).not.toHaveBeenCalled();

    rerender(
      <TestApiProvider apis={[[aiChatPageContextApiRef, api]]}>
        <LazyPage value="v2" onEvaluate={onEvaluate} />
      </TestApiProvider>,
    );

    expect(api.registerCount).toBe(1);
    expect(api.unregisterCount).toBe(0);
    expect(onEvaluate).not.toHaveBeenCalled();

    expect(api.getCurrent()).toEqual({
      label: 'Draft v2',
      data: { draft: 'v2' },
    });
    expect(onEvaluate).toHaveBeenCalledTimes(1);
    expect(onEvaluate).toHaveBeenCalledWith('v2');
  });

  it('prefers the innermost nested component and falls through when it returns undefined or unmounts', () => {
    const api = createFakePageContextApi();

    const { rerender } = render(
      <TestApiProvider apis={[[aiChatPageContextApiRef, api]]}>
        <StaticPage contribution={{ label: 'Outer' }}>
          <StaticPage contribution={{ label: 'Inner' }} />
        </StaticPage>
      </TestApiProvider>,
    );

    expect(api.getCurrent()).toEqual({ label: 'Inner' });

    rerender(
      <TestApiProvider apis={[[aiChatPageContextApiRef, api]]}>
        <StaticPage contribution={{ label: 'Outer' }}>
          <StaticPage contribution={undefined} />
        </StaticPage>
      </TestApiProvider>,
    );

    expect(api.getCurrent()).toEqual({ label: 'Outer' });

    rerender(
      <TestApiProvider apis={[[aiChatPageContextApiRef, api]]}>
        <StaticPage contribution={{ label: 'Outer' }} />
      </TestApiProvider>,
    );

    expect(api.getCurrent()).toEqual({ label: 'Outer' });
  });

  it('is a no-op when aiChatPageContextApiRef is not installed', () => {
    const onEvaluate = jest.fn();
    expect(() =>
      render(
        <TestApiProvider apis={[]}>
          <LazyPage value="standalone" onEvaluate={onEvaluate} />
        </TestApiProvider>,
      ),
    ).not.toThrow();
    expect(onEvaluate).not.toHaveBeenCalled();
  });
});
