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

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QuickPrompts } from './QuickPrompts';
import { TranslationProvider } from '../__testUtils__/translation';

describe('QuickPrompts', () => {
  it('renders nothing when prompts are omitted or empty', () => {
    const onSelect = jest.fn();
    const { container, rerender } = render(
      <QuickPrompts onSelect={onSelect} />,
      { wrapper: TranslationProvider },
    );
    expect(container).toBeEmptyDOMElement();

    rerender(<QuickPrompts prompts={[]} onSelect={onSelect} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('groups cards by category in order of first appearance and invokes onSelect on click', async () => {
    const onSelect = jest.fn();
    const prompts = [
      {
        title: 'Find service owner',
        description: 'Look up who owns a component.',
        prompt: 'Who owns the payments service?',
        category: 'Catalog',
      },
      {
        title: 'Check workflow',
        description: 'Inspect a Temporal workflow run.',
        prompt: 'List recent failed Temporal workflows.',
        category: 'Workflows',
      },
      {
        title: 'Search TechDocs',
        description: 'Search internal docs.',
        prompt: 'Search TechDocs for deployment checklist.',
        category: 'Catalog',
      },
      {
        title: 'General help',
        description: 'Ask what tools are available.',
        prompt: 'What tools can you use right now?',
      },
    ];

    render(<QuickPrompts prompts={prompts} onSelect={onSelect} />, {
      wrapper: TranslationProvider,
    });

    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings.map(h => h.textContent)).toEqual(['Catalog', 'Workflows']);

    const catalogGroup = screen.getByRole('region', { name: 'Catalog' });
    expect(
      within(catalogGroup)
        .getAllByRole('button')
        .map(b => b.textContent),
    ).toEqual([
      'Find service ownerLook up who owns a component.',
      'Search TechDocsSearch internal docs.',
    ]);

    const uncategorized = screen.getByRole('region', {
      name: 'Suggested prompts',
    });
    expect(
      within(uncategorized).getByRole('button', { name: /General help/ }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: /Check workflow/ }),
    );
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(prompts[1]);
  });

  it('disables all prompt cards when disabled is true', async () => {
    const onSelect = jest.fn();
    render(
      <QuickPrompts
        disabled
        prompts={[
          {
            title: 'Find service owner',
            description: 'Look up who owns a component.',
            prompt: 'Who owns payments?',
          },
        ]}
        onSelect={onSelect}
      />,
      { wrapper: TranslationProvider },
    );

    const card = screen.getByRole('button', { name: /Find service owner/ });
    expect(card).toBeDisabled();
    await userEvent.click(card);
    expect(onSelect).not.toHaveBeenCalled();
  });
});
