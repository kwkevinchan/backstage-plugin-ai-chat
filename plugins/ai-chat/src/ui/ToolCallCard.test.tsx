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
import userEvent from '@testing-library/user-event';
import { toToolCall } from '../adapters/assistantUi/toThreadMessage';
import type { ToolPart } from '../domain/types';
import { formatJson, hasInvisibleCharacters } from '../domain/toolCallText';
import { needsCard, statusOfCall } from '../domain/toolView';
import { ApprovalCard } from './ApprovalCard';
import { ToolCallRow } from './ToolCallCard';
import type { ToolCallProps } from './ToolCallDetails';
import { TranslationProvider } from '../__testUtils__/translation';

const base = {
  type: 'tool-dev-actions:restart-service',
  toolCallId: 'c1',
  input: { name: 'payments', force: true },
};
const part = (extra: object) => ({ ...base, ...extra } as unknown as ToolPart);
const waiting = part({ state: 'approval-requested', approval: { id: 'c1' } });

/** The props that the tool component gets for a part, through the adapter. */
const callOf = (
  p: ToolPart,
  respondToApproval = jest.fn().mockResolvedValue(undefined),
) => ({ ...toToolCall(p), respondToApproval } as unknown as ToolCallProps);

describe('ApprovalCard', () => {
  it('shows the action, the status and the exact input', () => {
    render(<ApprovalCard call={callOf(waiting)} />, {
      wrapper: TranslationProvider,
    });
    expect(screen.getByText('Restart service')).toBeInTheDocument();
    expect(screen.getByText('dev-actions:restart-service')).toBeInTheDocument();
    expect(screen.getByText('Waiting for approval')).toBeInTheDocument();
    expect(screen.getByText(/"name": "payments"/).textContent).toBe(
      JSON.stringify({ name: 'payments', force: true }, null, 2),
    );
    expect(screen.getByRole('button', { name: 'Allow' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Deny' })).toBeEnabled();
  });

  it('shows the title and the description of the tool, and why it asks', () => {
    const tool = {
      id: 'dev-actions:restart-service',
      title: 'Restart a service',
      description: 'Restarts one of the example services.',
      readOnly: false,
    };
    const { rerender } = render(
      <ApprovalCard call={callOf(waiting)} tool={tool} />,
      { wrapper: TranslationProvider },
    );
    expect(screen.getByText('Restart a service')).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'Approval: Restart a service' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Restarts one of the example services.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /This action changes something. It runs only after you approve/,
      ),
    ).toBeInTheDocument();

    rerender(
      <ApprovalCard
        call={callOf(waiting)}
        tool={{ ...tool, readOnly: true }}
      />,
    );
    expect(
      screen.getByText(/policy of your administrator asks/),
    ).toBeInTheDocument();
  });

  it('says nothing about why it asks when the tool is not known', () => {
    render(<ApprovalCard call={callOf(waiting)} />, {
      wrapper: TranslationProvider,
    });
    expect(screen.queryByText(/changes something/)).toBeNull();
    expect(screen.queryByText(/policy of your administrator/)).toBeNull();
  });

  it('shows who decided and when, when the log says', () => {
    render(
      <ApprovalCard
        call={callOf(
          part({
            state: 'output-available',
            output: 1,
            approval: { id: 'c1', approved: true },
          }),
        )}
        decision={{ by: 'user:default/guest', at: '2026-01-01T10:00:00.000Z' }}
      />,
      { wrapper: TranslationProvider },
    );
    expect(
      screen.getByText(
        `Allowed by user:default/guest at ${new Date(
          '2026-01-01T10:00:00.000Z',
        ).toLocaleString()}.`,
      ),
    ).toBeInTheDocument();
  });

  it('shows an automatic approval without the user prefix', () => {
    render(
      <ApprovalCard
        call={callOf(
          part({
            state: 'output-available',
            output: 1,
            approval: { id: 'c1', approved: true },
          }),
        )}
        decision={{
          by: 'auto:user:default/guest',
          at: '2026-01-01T10:00:00.000Z',
        }}
      />,
      { wrapper: TranslationProvider },
    );
    expect(screen.getByText('Auto-approved.')).toBeInTheDocument();
  });

  it('answers the approval through the props of the tool component', async () => {
    const respond = jest.fn().mockResolvedValue(undefined);
    render(<ApprovalCard call={callOf(waiting, respond)} />, {
      wrapper: TranslationProvider,
    });
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await userEvent.click(screen.getByRole('button', { name: 'Deny' }));
    expect(respond.mock.calls).toEqual([
      [{ approved: true }],
      [{ approved: false }],
    ]);
  });

  it('keeps working when the runtime refuses a decision, also with a throw', async () => {
    const throws = jest.fn(() => {
      throw new Error('decided already');
    });
    const rejects = jest.fn().mockRejectedValue(new Error('decided already'));
    const { rerender } = render(
      <ApprovalCard call={callOf(waiting, throws)} />,
      { wrapper: TranslationProvider },
    );
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(throws).toHaveBeenCalledTimes(1);
    rerender(<ApprovalCard call={callOf(waiting, rejects)} />);
    await userEvent.click(screen.getByRole('button', { name: 'Deny' }));
    expect(rejects).toHaveBeenCalledWith({ approved: false });
    expect(screen.getByRole('button', { name: 'Allow' })).toBeEnabled();
  });

  it('disables the buttons while a decision is being sent', () => {
    render(<ApprovalCard call={callOf(waiting)} disabled />, {
      wrapper: TranslationProvider,
    });
    expect(screen.getByRole('button', { name: 'Allow' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Deny' })).toBeDisabled();
  });

  it('shows what was decided, and no buttons, after the decision', () => {
    render(
      <ApprovalCard
        call={callOf(
          part({
            state: 'output-available',
            output: { ok: true },
            approval: { id: 'c1', approved: true },
          }),
        )}
      />,
      { wrapper: TranslationProvider },
    );
    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(screen.getByText('Allowed.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  });

  it('says that a rejected call did not run (legacy without reason and user denial)', () => {
    const { rerender } = render(
      <ApprovalCard
        call={callOf(
          part({
            state: 'output-denied',
            approval: { id: 'c1', approved: false },
          }),
        )}
      />,
      { wrapper: TranslationProvider },
    );
    expect(screen.getByText('Denied')).toBeInTheDocument();
    expect(screen.getByText('Denied.')).toBeInTheDocument();

    rerender(
      <ApprovalCard
        call={callOf(
          part({
            state: 'output-denied',
            approval: { id: 'c1', approved: false, reason: 'user' },
          }),
        )}
      />,
    );
    expect(screen.getByText('Denied')).toBeInTheDocument();
    expect(screen.getByText('Denied.')).toBeInTheDocument();
  });

  it.each([
    ['step_limit', 'tool call limit for this step'],
    ['run_limit', 'call limit for this run'],
    ['earlier_write_timed_out', 'an earlier write in this step timed out'],
    ['policy', 'blocked by policy'],
    ['hook', 'blocked by a hook'],
  ] as const)(
    'shows the reason when a call was allowed by the user but blocked by %s',
    (reason, expectedText) => {
      render(
        <ApprovalCard
          call={callOf(
            part({
              state: 'output-denied',
              approval: { id: 'c1', approved: true, reason },
            }),
          )}
        />,
        { wrapper: TranslationProvider },
      );
      expect(screen.getByText('Blocked')).toBeInTheDocument();
      expect(
        screen.getByText(`Allowed, but blocked: ${expectedText}.`),
      ).toBeInTheDocument();
    },
  );

  it('shows Blocked with reason when a call was blocked before user approval', () => {
    render(
      <ApprovalCard
        call={callOf(
          part({
            state: 'output-denied',
            approval: { id: 'c1', approved: false, reason: 'policy' },
          }),
        )}
      />,
      { wrapper: TranslationProvider },
    );
    expect(screen.getByText('Blocked')).toBeInTheDocument();
    expect(screen.getByText('Blocked: blocked by policy.')).toBeInTheDocument();
  });

  it('shows a call that was allowed and has no result yet', () => {
    render(
      <ApprovalCard
        call={callOf(
          part({
            state: 'approval-responded',
            approval: { id: 'c1', approved: true },
          }),
        )}
      />,
      { wrapper: TranslationProvider },
    );
    expect(
      screen.getByText('Allowed', { selector: 'span' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  });

  it('shows the result unknown, and the call that did not run, with a reason', () => {
    const { rerender } = render(
      <ApprovalCard
        call={callOf(
          part({
            state: 'output-error',
            errorText: 'The result of the call is not known.',
            approval: { id: 'c1', approved: true },
          }),
        )}
      />,
      { wrapper: TranslationProvider },
    );
    expect(screen.getByText('Result unknown')).toBeInTheDocument();
    expect(
      screen.getByText(/The call may have run, but its result was not stored/),
    ).toBeInTheDocument();

    rerender(
      <ApprovalCard
        call={callOf(
          part({
            state: 'output-error',
            errorText: 'The call did not run.',
          }),
        )}
      />,
    );
    expect(screen.getByText('Did not run')).toBeInTheDocument();
    expect(
      screen.getByText('The run ended before the call ran.'),
    ).toBeInTheDocument();

    rerender(
      <ApprovalCard
        call={callOf(
          part({
            state: 'output-error',
            errorText: 'The call did not run.',
            approval: { id: 'c1', reason: 'approval_timeout' },
          }),
        )}
      />,
    );
    expect(screen.getByText('Did not run')).toBeInTheDocument();
    expect(
      screen.getByText('Approval expired before the call ran.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  });
});

describe('statusOfCall', () => {
  it.each([
    ['input-streaming', {}, 'running'],
    ['input-available', {}, 'running'],
    ['approval-requested', { approval: { id: 'c1' } }, 'waiting'],
    [
      'approval-responded',
      { approval: { id: 'c1', approved: true } },
      'allowed',
    ],
    [
      'approval-responded',
      { approval: { id: 'c1', approved: false } },
      'rejected',
    ],
    ['output-available', { output: { ok: true } }, 'done'],
    [
      'output-available',
      { output: { ok: true }, approval: { id: 'c1', approved: true } },
      'done',
    ],
    ['output-denied', { approval: { id: 'c1', approved: false } }, 'rejected'],
    ['output-error', { errorText: 'boom' }, 'failed'],
    [
      'output-error',
      { errorText: 'The result of the call is not known.' },
      'unknown',
    ],
    ['output-error', { errorText: 'The call did not run.' }, 'not_run'],
  ])('reads %s %j as %s', (state, extra, status) => {
    expect(statusOfCall(toToolCall(part({ state, ...extra })))).toBe(status);
  });
});

describe('needsCard', () => {
  it('is true for a call that waited for a decision or got one', () => {
    expect(needsCard(toToolCall(waiting))).toBe(true);
    expect(
      needsCard(
        toToolCall(
          part({
            state: 'output-denied',
            approval: { id: 'c1', approved: false },
          }),
        ),
      ),
    ).toBe(true);
    expect(
      needsCard(
        toToolCall(
          part({
            state: 'output-available',
            output: 1,
            approval: { id: 'c1', approved: true },
          }),
        ),
      ),
    ).toBe(true);
  });
  it('is false for a call that ran without asking', () => {
    expect(
      needsCard(toToolCall(part({ state: 'output-available', output: 1 }))),
    ).toBe(false);
    expect(needsCard(toToolCall(part({ state: 'input-available' })))).toBe(
      false,
    );
  });
});

describe('invisible characters in the input', () => {
  const tricky = part({
    state: 'approval-requested',
    approval: { id: 'c1' },
    input: { name: 'pay\u200Bments', note: 'a\u202Eb', tag: '\u{E0041}' },
  });

  it('are shown as escapes, with a warning line', () => {
    render(<ApprovalCard call={callOf(tricky)} />, {
      wrapper: TranslationProvider,
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The input has invisible characters',
    );
    const shown = screen.getByText(/"name": "pay/).textContent!;
    expect(shown).toContain('pay\\u200Bments');
    expect(shown).toContain('a\\u202Eb');
    expect(shown).toContain('\\u{E0041}');
    expect(shown).not.toContain('\u200B');
    expect(shown).not.toContain('\u202E');
  });

  it('have no warning when the input is plain, also with a line break', () => {
    render(
      <ApprovalCard
        call={callOf(
          part({
            state: 'approval-requested',
            approval: { id: 'c1' },
            input: { text: 'a\nb' },
          }),
        )}
      />,
      { wrapper: TranslationProvider },
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['\u2028', '\\u2028'],
    ['\u2029', '\\u2029'],
    ['\u3164', '\\u3164'],
    ['\u115F', '\\u115F'],
    ['\u1160', '\\u1160'],
    ['\uFFA0', '\\uFFA0'],
  ])('include the look-alike blank %j', (char, escaped) => {
    expect(hasInvisibleCharacters({ name: `a${char}b` })).toBe(true);
    expect(formatJson({ name: `a${char}b` })).toContain(`a${escaped}b`);
    expect(formatJson({ name: `a${char}b` })).not.toContain(char);
  });

  it('are found in keys and nested values, and escaped in the output too', () => {
    expect(hasInvisibleCharacters({ a: [{ 'k\u200B': 1 }] })).toBe(true);
    expect(hasInvisibleCharacters({ a: ['x\u0007'] })).toBe(true);
    expect(hasInvisibleCharacters({ a: ['x'] })).toBe(false);
    expect(formatJson({ a: 'x\u2066' })).toContain('x\\u2066');
  });
});

describe('ToolCallRow', () => {
  const read = part({
    type: 'tool-dev-actions:list-services',
    state: 'output-available',
    input: {},
    output: {
      services: [
        { name: 'payments', statusUrl: 'https://example.test/payments' },
      ],
    },
  });

  it('is a compact row with the input and output folded, and clickable links', () => {
    const { container } = render(<ToolCallRow call={callOf(read)} />, {
      wrapper: TranslationProvider,
    });
    expect(container.querySelector('details')).not.toHaveAttribute('open');
    expect(screen.getByText('List services')).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'https://example.test/payments' }),
    ).toHaveAttribute('href', 'https://example.test/payments');
  });

  it('shows the error of a failed call', () => {
    render(
      <ToolCallRow
        call={callOf(
          part({
            state: 'output-error',
            errorText: 'There is no tool named nope',
          }),
        )}
      />,
      { wrapper: TranslationProvider },
    );
    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.getByText('There is no tool named nope')).toBeInTheDocument();
  });

  it('says that an output was cut', () => {
    render(
      <ToolCallRow
        call={callOf(
          part({
            state: 'output-available',
            output: { text: '{"a":', originalLength: 5000 },
          }),
        )}
      />,
      { wrapper: TranslationProvider },
    );
    expect(
      screen.getByText('Output (cut: the first part of 5000 characters)'),
    ).toBeInTheDocument();
  });

  it('wraps approval input so long whitespace cannot hide trailing arguments off-screen', () => {
    const padded = part({
      state: 'approval-requested',
      input: { command: `ls${' '.repeat(300)}; rm -rf /` },
      approval: { id: 'c1' },
    });
    const { container } = render(<ApprovalCard call={callOf(padded)} />, {
      wrapper: TranslationProvider,
    });
    const pre = container.querySelector('pre');
    expect(pre).not.toBeNull();
    expect(pre?.className).toContain('chat-approval-input');
    expect(pre?.textContent).toContain('; rm -rf /');
  });

  it('formats load_tools row titles for activated tools, listed sources, and wildcard listing', () => {
    const makeCall = (toolId: string, output: unknown): ToolCallProps =>
      callOf({
        type: `tool-${toolId}`,
        toolCallId: 'lt-1',
        input: { ids: ['github:create_issue', 'github:list_issues'] },
        state: 'output-available',
        output,
      } as unknown as ToolPart);

    const { rerender } = render(
      <ToolCallRow
        call={makeCall('load_tools', {
          activated: ['github:create_issue', 'github:list_issues'],
          tools: [
            { id: 'github:create_issue', title: 'Create issue' },
            { id: 'github:list_issues', title: 'List issues' },
          ],
        })}
      />,
      { wrapper: TranslationProvider },
    );
    expect(
      screen.getByText('Loaded 2 tools: Create issue, List issues'),
    ).toBeInTheDocument();

    rerender(
      <ToolCallRow
        call={makeCall('load_tools', {
          activated: [],
          listed: { k8s: [{ id: 'k8s:list_pods', description: 'List pods' }] },
        })}
      />,
    );
    expect(screen.getByText('Listed tools of k8s')).toBeInTheDocument();

    rerender(
      <ToolCallRow
        call={makeCall('load_tools', {
          activated: [],
          sources: [{ source: 'k8s', count: 12 }],
        })}
      />,
    );
    expect(
      screen.getByText('Listed available tool sources'),
    ).toBeInTheDocument();

    rerender(
      <ToolCallRow
        call={makeCall('load_tools', {
          activated: [],
          matches: [
            { id: 'k8s:rollback_deploy', description: 'Rollback deployment' },
            { id: 'k8s:get_deploy', description: 'Get deployment' },
          ],
        })}
      />,
    );
    expect(screen.getByText('Searched tools (2 matches)')).toBeInTheDocument();

    rerender(
      <ToolCallRow
        call={makeCall('load_tools', {
          activated: [],
          matches: [{ id: 'k8s:get_deploy', description: 'Get deployment' }],
        })}
      />,
    );
    expect(screen.getByText('Searched tools (1 match)')).toBeInTheDocument();
  });

  it('shows (+N tools) alongside load_skill when activatedTools is present', () => {
    const skillCall = callOf({
      type: 'tool-load_skill',
      toolCallId: 'sk-1',
      input: { id: 'k8s-ops' },
      state: 'output-available',
      output: {
        id: 'k8s-ops',
        description: 'K8s ops',
        content: '# SOP',
        activatedTools: Array.from({ length: 12 }, (_, i) => `k8s:tool_${i}`),
      },
    } as unknown as ToolPart);

    const { rerender } = render(<ToolCallRow call={skillCall} />, {
      wrapper: TranslationProvider,
    });
    expect(screen.getByText('(+12 tools)')).toBeInTheDocument();

    const plainSkillCall = callOf({
      type: 'tool-load_skill',
      toolCallId: 'sk-2',
      input: { id: 'plain' },
      state: 'output-available',
      output: {
        id: 'plain',
        description: 'Plain SOP',
        content: '# SOP',
      },
    } as unknown as ToolPart);
    rerender(<ToolCallRow call={plainSkillCall} />);
    expect(screen.queryByText(/\(\+\d+ tool/)).toBeNull();
  });

  it('shows read_current_page approval explanation and reason text', () => {
    const rcp = callOf({
      type: 'tool-read_current_page',
      toolCallId: 'rcp-1',
      input: { reason: 'Inspect newly opened error modal' },
      state: 'approval-requested',
      approval: { id: 'rcp-1' },
    } as unknown as ToolPart);

    render(<ApprovalCard call={rcp} />, { wrapper: TranslationProvider });
    expect(
      screen.getByText(
        'Allow AI to read the content of the page you are currently viewing.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Reason: Inspect newly opened error modal'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('shows standalone chat page guidance only for waiting read_current_page calls on chat root path', () => {
    const waitingRcp = callOf({
      type: 'tool-read_current_page',
      toolCallId: 'rcp-2',
      input: { reason: 'Check panel form values' },
      state: 'approval-requested',
      approval: { id: 'rcp-2' },
    } as unknown as ToolPart);

    const { rerender } = render(
      <ApprovalCard call={waitingRcp} onChatRootPath />,
      { wrapper: TranslationProvider },
    );
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent(/standalone AI Chat page/i);
    expect(note).toHaveTextContent(/sidebar panel/i);
    expect(note).toHaveTextContent(/Deny/i);

    // Hidden when on a target page (not chat root path).
    rerender(<ApprovalCard call={waitingRcp} onChatRootPath={false} />);
    expect(screen.queryByRole('note')).toBeNull();

    // Hidden once decided.
    const decidedRcp = callOf({
      type: 'tool-read_current_page',
      toolCallId: 'rcp-2',
      input: { reason: 'Check panel form values' },
      state: 'output-denied',
      approval: { id: 'rcp-2', approved: false, reason: 'user' },
    } as unknown as ToolPart);
    rerender(<ApprovalCard call={decidedRcp} onChatRootPath />);
    expect(screen.queryByRole('note')).toBeNull();

    // Hidden for non-read_current_page tools.
    rerender(
      <ApprovalCard
        call={callOf(part({ state: 'approval-requested' }))}
        onChatRootPath
      />,
    );
    expect(screen.queryByRole('note')).toBeNull();
  });
});
