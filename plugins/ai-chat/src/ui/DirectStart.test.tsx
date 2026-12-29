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

import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AutoApproveToggle, DirectStart } from './DirectStart';
import { TranslationProvider } from '../__testUtils__/translation';

const source = {
  sourceId: 'coding',
  title: 'Start coding task',
  inputSchema: {
    type: 'object',
    required: ['repo'],
    properties: {
      repo: { type: 'string', title: 'Repository' },
      lanes: { type: 'integer', title: 'Lanes' },
      dryRun: { type: 'boolean', title: 'Dry run' },
      size: { type: 'string', title: 'Size', enum: ['s', 'm'] },
    },
  },
};

describe('DirectStart', () => {
  it('shows a button only for a source that was given, and submits the form', async () => {
    const onStart = jest.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <DirectStart sources={[]} onStart={onStart} />,
      { wrapper: TranslationProvider },
    );
    expect(
      screen.queryByRole('button', { name: 'Start coding task' }),
    ).toBeNull();

    rerender(<DirectStart sources={[source]} onStart={onStart} />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Start coding task' }),
    );
    expect(
      screen.getByRole('form', { name: 'Start coding task' }),
    ).toBeTruthy();
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Repository' }),
      'payments',
    );
    await userEvent.type(
      screen.getByRole('spinbutton', { name: 'Lanes' }),
      '2',
    );
    await userEvent.click(screen.getByRole('checkbox', { name: 'Dry run' }));
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Size' }),
      'm',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(onStart).toHaveBeenCalledWith('coding', {
      repo: 'payments',
      lanes: 2,
      dryRun: true,
      size: 'm',
    });
  });

  it('does not submit on the Enter that ends an IME composition', async () => {
    const onStart = jest.fn().mockResolvedValue(undefined);
    render(<DirectStart sources={[source]} onStart={onStart} />, {
      wrapper: TranslationProvider,
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Start coding task' }),
    );
    const repoInput = screen.getByRole('textbox', { name: 'Repository' });
    await userEvent.type(repoInput, 'payments');

    fireEvent.keyDown(repoInput, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(repoInput, { key: 'Enter', keyCode: 229 });
    expect(onStart).not.toHaveBeenCalled();
  });

  it('does not render a nested <form> inside an outer form and submits without triggering outer form submit', async () => {
    const onStart = jest.fn().mockResolvedValue(undefined);
    const outerSubmit = jest.fn(event => event.preventDefault());
    const { container } = render(
      <form onSubmit={outerSubmit}>
        <DirectStart sources={[source]} onStart={onStart} />
      </form>,
      { wrapper: TranslationProvider },
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Start coding task' }),
    );
    expect(container.querySelectorAll('form')).toHaveLength(1);

    const repoInput = screen.getByRole('textbox', { name: 'Repository' });
    await userEvent.type(repoInput, 'billing{Enter}');
    expect(onStart).toHaveBeenCalledWith('coding', {
      repo: 'billing',
      dryRun: false,
    });
    expect(outerSubmit).not.toHaveBeenCalled();

    // Open again and submit via Start button; outer form still must not submit.
    await userEvent.click(
      screen.getByRole('button', { name: 'Start coding task' }),
    );
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Repository' }),
      'orders',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(onStart).toHaveBeenLastCalledWith('coding', {
      repo: 'orders',
      dryRun: false,
    });
    expect(outerSubmit).not.toHaveBeenCalled();
  });
});

describe('AutoApproveToggle', () => {
  it('reports the next value', async () => {
    const onChange = jest.fn();
    render(<AutoApproveToggle enabled={false} onChange={onChange} />, {
      wrapper: TranslationProvider,
    });
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Auto-approve tasks' }),
    );
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
