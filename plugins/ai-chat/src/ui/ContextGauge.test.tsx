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
import { ContextGauge } from './ContextGauge';
import { TranslationProvider } from '../__testUtils__/translation';

describe('ContextGauge', () => {
  it('renders nothing when inputTokens is absent', () => {
    const { container } = render(<ContextGauge tokenBudget={100_000} />, {
      wrapper: TranslationProvider,
    });
    expect(container.firstChild).toBeNull();
  });

  it('renders neutral percentage pill and formatted tooltip below 70%', () => {
    render(<ContextGauge inputTokens={42_500} tokenBudget={100_000} />, {
      wrapper: TranslationProvider,
    });
    const gauge = screen.getByRole('status', {
      name: 'Context usage: 42.5k / 100k tokens (43%)',
    });
    expect(gauge).toHaveTextContent('43%');
    expect(gauge).toHaveAttribute('title', '42.5k / 100k tokens (43%)');
    expect(gauge).toHaveAttribute('data-level', 'normal');
  });

  it('switches to warning style between 70% and 89%', () => {
    render(<ContextGauge inputTokens={78_000} tokenBudget={100_000} />, {
      wrapper: TranslationProvider,
    });
    const gauge = screen.getByRole('status');
    expect(gauge).toHaveTextContent('78%');
    expect(gauge).toHaveAttribute('data-level', 'warning');
  });

  it('switches to critical style at >= 90%, clamps at 100%, and includes summarization notice', () => {
    render(<ContextGauge inputTokens={120_000} tokenBudget={100_000} />, {
      wrapper: TranslationProvider,
    });
    const gauge = screen.getByRole('status');
    expect(gauge).toHaveTextContent('100%');
    expect(gauge).toHaveAttribute('data-level', 'critical');
    expect(gauge.getAttribute('title')).toContain(
      '120k / 100k tokens (100%) — Approaching context limit',
    );
  });
});
