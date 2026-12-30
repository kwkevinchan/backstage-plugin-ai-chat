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

import { appThemeApiRef, type AppThemeApi } from '@backstage/core-plugin-api';
import { TestApiProvider } from '@backstage/test-utils';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  assistantText,
  renderThread,
  ThreadHarness,
} from './__testUtils__/renderThread';

const initialize = jest.fn();
const mermaidRender = jest.fn<Promise<{ svg: string }>, [string, string]>();

jest.mock('mermaid', () => ({
  __esModule: true,
  default: {
    initialize: (...args: unknown[]) => initialize(...args),
    render: (id: string, code: string) => mermaidRender(id, code),
  },
}));

const DIAGRAM_MD = '```mermaid\ngraph TD\n  A[Start] --> B[End]\n```';

function themeApi(variant: 'light' | 'dark'): AppThemeApi {
  return {
    getInstalledThemes: () => [
      { id: 'light', title: 'Light', variant: 'light', Provider: () => null },
      { id: 'dark', title: 'Dark', variant: 'dark', Provider: () => null },
    ],
    getActiveThemeId: () => variant,
    activeThemeId$: () => ({
      subscribe: () => ({ unsubscribe: () => undefined, closed: false }),
      [Symbol.observable]() {
        return this;
      },
    }),
    setActiveThemeId: jest.fn(),
  } as unknown as AppThemeApi;
}

describe('MermaidDiagram in MarkdownText', () => {
  beforeEach(() => {
    initialize.mockReset();
    mermaidRender.mockReset();
    mermaidRender.mockResolvedValue({
      svg: '<svg data-testid="rendered-mermaid"><text>Start -> End</text></svg>',
    });
    document.documentElement.removeAttribute('data-theme-mode');
  });

  it('lazily renders a mermaid code block as SVG with strict security and allows toggling Diagram/Code and copying source', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    renderThread([assistantText(DIAGRAM_MD)]);

    await waitFor(() =>
      expect(screen.getByTestId('rendered-mermaid')).toBeInTheDocument(),
    );
    expect(initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        startOnLoad: false,
        securityLevel: 'strict',
        htmlLabels: false,
        flowchart: { htmlLabels: false },
        secure: expect.arrayContaining(['themeCSS', 'htmlLabels']),
        theme: 'default',
      }),
    );
    expect(mermaidRender).toHaveBeenCalledWith(
      expect.stringMatching(/^mermaid-/),
      'graph TD\n  A[Start] --> B[End]',
    );

    const diagramBtn = screen.getByRole('button', { name: 'Diagram' });
    const codeBtn = screen.getByRole('button', { name: 'Code' });
    expect(diagramBtn).toHaveAttribute('aria-pressed', 'true');
    expect(codeBtn).toHaveAttribute('aria-pressed', 'false');

    // Switch to Code view.
    await userEvent.click(codeBtn);
    expect(codeBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('rendered-mermaid')).not.toBeInTheDocument();
    expect(screen.getByText(/A\[Start\] --> B\[End\]/)).toBeInTheDocument();

    // Switch back to Diagram view.
    await userEvent.click(diagramBtn);
    expect(screen.getByTestId('rendered-mermaid')).toBeInTheDocument();

    // Copy raw Mermaid source.
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('graph TD\n  A[Start] --> B[End]');
    expect(
      await screen.findByRole('button', { name: 'Copied' }),
    ).toBeInTheDocument();
  });

  it('uses dark Mermaid theme when Backstage active theme is dark', async () => {
    render(
      <TestApiProvider apis={[[appThemeApiRef, themeApi('dark')]]}>
        <ThreadHarness messages={[assistantText(DIAGRAM_MD)]} options={{}} />
      </TestApiProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('rendered-mermaid')).toBeInTheDocument(),
    );
    expect(initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        securityLevel: 'strict',
        theme: 'dark',
      }),
    );
  });

  it('defers rendering while streaming and renders once the run completes', async () => {
    const { rerender } = renderThread([assistantText(DIAGRAM_MD)], {
      isRunning: true,
    });

    // While running, raw code is displayed and mermaid.render is not called.
    expect(screen.getByText(/A\[Start\] --> B\[End\]/)).toBeInTheDocument();
    expect(mermaidRender).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Diagram' })).toBeDisabled();

    rerender(
      <ThreadHarness
        messages={[assistantText(DIAGRAM_MD)]}
        options={{ isRunning: false }}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId('rendered-mermaid')).toBeInTheDocument(),
    );
    expect(mermaidRender).toHaveBeenCalledTimes(1);
  });

  it('falls back to the code block with a brief error note on invalid syntax', async () => {
    mermaidRender.mockRejectedValueOnce(new Error('Parse error on line 2'));

    renderThread([assistantText('```mermaid\ngraph ???\n```')]);

    expect(
      await screen.findByText(/Mermaid syntax error: Parse error on line 2/),
    ).toBeInTheDocument();
    expect(screen.getByText('graph ???')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Diagram' })).toBeDisabled();
  });

  it.each([
    'flowchart TD\n  A@{ img: "https://example.test/a.png" }',
    'flowchart TD\n  A@{ "img" : "https://example.test/a.png" }',
    'flowchart TD\n  A@{ "\\x69mg": "https://example.test/a.png" }',
    'flowchart TD\n  A["<img src=\'https://example.test/a.png\'>"]',
    'flowchart TD\n  A\n  style A fill:url(https://example.test/a)',
    '%%{init: {"themeCSS": "x"}}%%\nflowchart TD\n  A',
    '%%{ initialize: {} }%%\nflowchart TD\n  A',
    '---\nconfig:\n  theme: dark\n---\nflowchart TD\n  A',
  ])('shows source that could load from outside as code: %s', async source => {
    renderThread([assistantText(`\`\`\`mermaid\n${source}\n\`\`\``)]);

    expect(
      await screen.findByText(/could load an outside resource/),
    ).toBeInTheDocument();
    expect(mermaidRender).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Diagram' })).toBeDisabled();
  });
});
