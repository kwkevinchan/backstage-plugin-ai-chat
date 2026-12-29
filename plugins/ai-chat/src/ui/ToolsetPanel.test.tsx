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

import { render, screen } from '@testing-library/react';
import { ToolsetPanel } from './ToolsetPanel';
import { TranslationProvider } from '../__testUtils__/translation';

describe('ToolsetPanel', () => {
  const toolsets = [
    { id: 'catalog', title: 'Catalog', default: true, egress: false },
    { id: 'github', title: 'GitHub', default: false, egress: false },
  ];

  it('shows the on-demand tool count line only when onDemandCount > 0', () => {
    const { rerender } = render(
      <ToolsetPanel
        toolsets={toolsets}
        enabled={['catalog']}
        onDemandCount={100}
        onChange={jest.fn()}
      />,
      { wrapper: TranslationProvider },
    );
    expect(
      screen.getByText(
        '100 tools. The assistant loads a tool only when it needs it.',
      ),
    ).toBeInTheDocument();

    rerender(
      <ToolsetPanel
        toolsets={toolsets}
        enabled={['catalog']}
        onDemandCount={1}
        onChange={jest.fn()}
      />,
    );
    expect(
      screen.getByText(
        '1 tool. The assistant loads a tool only when it needs it.',
      ),
    ).toBeInTheDocument();

    rerender(
      <ToolsetPanel
        toolsets={toolsets}
        enabled={['catalog']}
        onDemandCount={0}
        onChange={jest.fn()}
      />,
    );
    expect(
      screen.queryByText(/The assistant loads a tool only when it needs it/i),
    ).toBeNull();
  });
});
