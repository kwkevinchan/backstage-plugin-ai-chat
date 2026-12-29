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
import { ExcalidrawToolResult } from './ExcalidrawToolResult';
import { TranslationProvider } from '../__testUtils__/translation';

const exportToSvg = jest.fn();
const editorCssLoaded = jest.fn();
const excalidrawEditorProps = jest.fn();

jest.mock(
  '@excalidraw/excalidraw/index.css',
  () => {
    editorCssLoaded();
    return {};
  },
  { virtual: true },
);

jest.mock('@excalidraw/excalidraw', () => ({
  __esModule: true,
  exportToSvg: (opts: unknown) => exportToSvg(opts),
  Excalidraw: (props: unknown) => {
    excalidrawEditorProps(props);
    return <div data-testid="excalidraw-editor">Editor</div>;
  },
}));

const SAMPLE_SPEC = {
  title: 'Payments Architecture',
  direction: 'LR',
  groups: [{ id: 'cluster', title: 'Production Cluster', color: 'blue' }],
  nodes: [
    { id: 'gw', text: 'API Gateway', color: 'green' },
    { id: 'pay', text: '金流服務', group: 'cluster' },
  ],
  arrows: [{ from: 'gw', to: 'pay', label: 'HTTPS' }],
};

function darkThemeApi(): AppThemeApi {
  return {
    getInstalledThemes: () => [
      { id: 'dark', title: 'Dark', variant: 'dark', Provider: () => null },
    ],
    getActiveThemeId: () => 'dark',
    activeThemeId$: () => ({
      subscribe: () => ({ unsubscribe: () => undefined, closed: false }),
      [Symbol.observable]() {
        return this;
      },
    }),
    setActiveThemeId: jest.fn(),
  } as unknown as AppThemeApi;
}

describe('ExcalidrawToolResult', () => {
  beforeEach(() => {
    exportToSvg.mockReset();
    excalidrawEditorProps.mockReset();
    exportToSvg.mockImplementation(async () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('data-testid', 'excalidraw-svg');
      const metadata = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'metadata',
      );
      metadata.textContent = 'excalidraw-scene-payload';
      svg.appendChild(metadata);
      return svg;
    });
    document.documentElement.removeAttribute('data-theme-mode');
  });

  it('renders an embedded-scene Excalidraw SVG with real ELK layout and downloads .excalidraw.svg', async () => {
    const createObjectURL = jest.fn(() => 'blob:mock-diagram');
    const revokeObjectURL = jest.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      value: createObjectURL,
      configurable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: revokeObjectURL,
      configurable: true,
    });
    const clickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    render(
      <TestApiProvider apis={[]}>
        <ExcalidrawToolResult
          actionId="diagram:render-excalidraw"
          input={SAMPLE_SPEC}
          output={SAMPLE_SPEC}
          status="complete"
        />
      </TestApiProvider>,
      { wrapper: TranslationProvider },
    );

    await waitFor(() =>
      expect(screen.getByTestId('excalidraw-svg')).toBeInTheDocument(),
    );
    expect(exportToSvg).toHaveBeenCalledWith(
      expect.objectContaining({
        appState: expect.objectContaining({
          exportBackground: true,
          exportEmbedScene: true,
          exportWithDarkMode: false,
          viewBackgroundColor: '#ffffff',
        }),
      }),
    );

    const downloadBtn = screen.getByRole('button', {
      name: 'Download .excalidraw.svg',
    });
    expect(downloadBtn).toBeEnabled();
    await userEvent.click(downloadBtn);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    clickSpy.mockRestore();
  });

  it('loads Excalidraw editor stylesheet lazily only when Edit is clicked', async () => {
    render(
      <TestApiProvider apis={[]}>
        <ExcalidrawToolResult
          actionId="diagram:render-excalidraw"
          input={SAMPLE_SPEC}
          output={SAMPLE_SPEC}
          status="complete"
        />
      </TestApiProvider>,
      { wrapper: TranslationProvider },
    );

    await waitFor(() =>
      expect(screen.getByTestId('excalidraw-svg')).toBeInTheDocument(),
    );
    expect(editorCssLoaded).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));

    await waitFor(() =>
      expect(screen.getByTestId('excalidraw-editor')).toBeInTheDocument(),
    );
    expect(editorCssLoaded).toHaveBeenCalledTimes(1);
  });

  it('follows Backstage dark theme mode with light-space viewBackgroundColor so dark mode inverts once cleanly', async () => {
    render(
      <TestApiProvider apis={[[appThemeApiRef, darkThemeApi()]]}>
        <ExcalidrawToolResult
          actionId="diagram:render-excalidraw"
          input={SAMPLE_SPEC}
          output={SAMPLE_SPEC}
          status="complete"
        />
      </TestApiProvider>,
      { wrapper: TranslationProvider },
    );

    await waitFor(() =>
      expect(screen.getByTestId('excalidraw-svg')).toBeInTheDocument(),
    );
    expect(exportToSvg).toHaveBeenCalledWith(
      expect.objectContaining({
        appState: expect.objectContaining({
          exportBackground: true,
          exportEmbedScene: true,
          exportWithDarkMode: true,
          viewBackgroundColor: '#ffffff',
        }),
      }),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await waitFor(() =>
      expect(screen.getByTestId('excalidraw-editor')).toBeInTheDocument(),
    );
    expect(excalidrawEditorProps).toHaveBeenCalledWith(
      expect.objectContaining({
        theme: 'dark',
        initialData: expect.objectContaining({
          appState: expect.objectContaining({
            viewBackgroundColor: '#ffffff',
          }),
        }),
      }),
    );
  });

  it('shows a loading indicator while running and an alert on failure', () => {
    const { rerender } = render(
      <TestApiProvider apis={[]}>
        <ExcalidrawToolResult
          actionId="diagram:render-excalidraw"
          input={SAMPLE_SPEC}
          status="running"
        />
      </TestApiProvider>,
      { wrapper: TranslationProvider },
    );
    expect(screen.getByText('Rendering diagram...')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Download .excalidraw.svg' }),
    ).toBeDisabled();

    rerender(
      <TestApiProvider apis={[]}>
        <ExcalidrawToolResult
          actionId="diagram:render-excalidraw"
          input={SAMPLE_SPEC}
          status="failed"
          errorText="Unknown group"
        />
      </TestApiProvider>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Unknown group');
  });
});
