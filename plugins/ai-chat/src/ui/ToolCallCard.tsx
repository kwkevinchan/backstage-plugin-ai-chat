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

import { createContext, useContext } from 'react';
import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import { Button } from '@backstage/ui';
import {
  RiAlertLine,
  RiArrowRightSLine,
  RiCheckLine,
  RiCloseLine,
  RiShieldCheckLine,
  RiShieldCrossLine,
} from '@remixicon/react';
import type { ChatTool } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatToolResultsApi } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import type { DecisionInfo } from '../domain/itemsToMessages';
import {
  deniedReasonText,
  isDelegationInformationMissing,
  isSystemDeniedReason,
  NOT_RUN,
  RESULT_NOT_KNOWN,
  titleOfTool,
  type ToolStatus,
} from '../domain/toolView';
import { LinkedText } from './LinkedText';
import { cx } from './styles';
import { isPinnedToolResult, ToolResult } from './ToolResult';

/** What a tool card reads of the call: the props of a tool component of assistant-ui. */
export type ToolCallProps = Pick<
  ToolCallMessagePartProps,
  | 'toolCallId'
  | 'toolName'
  | 'args'
  | 'result'
  | 'isError'
  | 'approval'
  | 'respondToApproval'
>;

/**
 * How the screen shows a call. A failed call carries its error text as the
 * result, so a call whose result is not known and a call that did not run
 * are told apart from a failure by that text.
 */
export function statusOfCall(
  call: Pick<ToolCallProps, 'result' | 'isError' | 'approval'>,
): ToolStatus {
  if (call.isError) {
    if (call.result === RESULT_NOT_KNOWN) return 'unknown';
    if (call.result === NOT_RUN) return 'not_run';
    return 'failed';
  }
  if (call.result !== undefined) {
    return isDelegationInformationMissing(call.result) ? 'needs_info' : 'done';
  }
  if (call.approval) {
    if (call.approval.approved === undefined) return 'waiting';
    if (isSystemDeniedReason(call.approval.reason)) return 'blocked';
    return call.approval.approved ? 'allowed' : 'rejected';
  }
  return 'running';
}

const STATUS: Record<
  ToolStatus,
  { label: string; tone: 'success' | 'danger' | 'warning' | 'info' | undefined }
> = {
  waiting: { label: 'Waiting for approval', tone: 'warning' },
  allowed: { label: 'Allowed', tone: 'info' },
  running: { label: 'Running', tone: 'info' },
  done: { label: 'Done', tone: 'success' },
  needs_info: { label: 'More info needed', tone: 'warning' },
  failed: { label: 'Failed', tone: 'danger' },
  rejected: { label: 'Denied', tone: 'danger' },
  blocked: { label: 'Blocked', tone: 'danger' },
  unknown: { label: 'Result unknown', tone: 'warning' },
  not_run: { label: 'Did not run', tone: undefined },
};

export function StatusBadge({ status }: { status: ToolStatus }) {
  const { label, tone } = STATUS[status];
  return (
    <span className={cx('chat-badge', tone && `chat-tone-${tone}`)}>
      {label}
    </span>
  );
}

// Format characters (zero width, direction marks), control characters, the
// line and paragraph separators and the Hangul filler characters look like
// nothing or like a space; a person who reads the card must see them.
const INVISIBLE = /[\p{Cf}\p{Cc}\u2028\u2029\u115F\u1160\u3164\uFFA0]/u;
const INVISIBLE_ALL = /[\p{Cf}\p{Cc}\u2028\u2029\u115F\u1160\u3164\uFFA0]/gu;

function escapeInvisible(text: string): string {
  return text.replace(INVISIBLE_ALL, char => {
    if (char === '\n') return char;
    const code = char.codePointAt(0)!;
    return code > 0xffff
      ? `\\u{${code.toString(16).toUpperCase()}}`
      : `\\u${code.toString(16).toUpperCase().padStart(4, '0')}`;
  });
}

/** JSON text for the card, with invisible characters written as \uXXXX. */
export function formatJson(value: unknown): string {
  return escapeInvisible(JSON.stringify(value, null, 2) ?? 'null');
}

/** Whether a key or a string in `value` has an invisible character. */
export function hasInvisibleCharacters(value: unknown): boolean {
  if (typeof value === 'string')
    return INVISIBLE.test(value.replace(/\n/g, ''));
  if (Array.isArray(value)) return value.some(hasInvisibleCharacters);
  if (value && typeof value === 'object') {
    return Object.entries(value).some(
      ([key, item]) =>
        hasInvisibleCharacters(key) || hasInvisibleCharacters(item),
    );
  }
  return false;
}

function InvisibleWarning({ input }: { input: unknown }) {
  if (!hasInvisibleCharacters(input)) return null;
  return (
    <div className={cx('chat-warning')} role="alert">
      The input has invisible characters. They are shown as \uXXXX below.
    </div>
  );
}

// The backend replaces an output over its limit with the first part of its
// JSON and the full length; the stream does not carry the `truncated` flag of
// the item, so the shape tells.
function isCutOutput(
  output: unknown,
): output is { text: string; originalLength: number } {
  if (typeof output !== 'object' || output === null || Array.isArray(output)) {
    return false;
  }
  const { text, originalLength } = output as {
    text?: unknown;
    originalLength?: unknown;
  };
  return (
    Object.keys(output).length === 2 &&
    typeof text === 'string' &&
    typeof originalLength === 'number'
  );
}

/** The input, and the output or the error, of a call. */
export function ToolCallDetails({ call }: { call: ToolCallProps }) {
  const output = call.isError ? undefined : call.result;
  return (
    <>
      <div>
        <div className={cx('chat-tool-label')}>Input</div>
        <InvisibleWarning input={call.args} />
        <pre className={cx('chat-code')}>{formatJson(call.args)}</pre>
      </div>
      {statusOfCall(call) === 'failed' && (
        <div>
          <div className={cx('chat-tool-label')}>Error</div>
          <pre className={cx('chat-code')}>{String(call.result)}</pre>
        </div>
      )}
      {output !== undefined && (
        <div>
          <div className={cx('chat-tool-label')}>
            {isCutOutput(output)
              ? `Output (cut: the first part of ${output.originalLength} characters)`
              : 'Output'}
          </div>
          <pre className={cx('chat-code')}>
            <LinkedText
              text={isCutOutput(output) ? output.text : formatJson(output)}
            />
          </pre>
        </div>
      )}
    </>
  );
}

function formatLoadToolsTitle(
  call: ToolCallProps,
  tools?: Record<string, ChatTool>,
  fallbackTitle?: string,
): string {
  if (
    call.isError ||
    !call.result ||
    typeof call.result !== 'object' ||
    Array.isArray(call.result)
  ) {
    return fallbackTitle ?? titleOfTool(call.toolName);
  }
  const out = call.result as Record<string, unknown>;
  const activated = Array.isArray(out.activated)
    ? out.activated.filter((x): x is string => typeof x === 'string')
    : [];
  const toolsMeta = Array.isArray(out.tools)
    ? (out.tools as Array<{ id?: unknown; title?: unknown }>)
    : [];
  const metaTitleById = new Map<string, string>();
  for (const entry of toolsMeta) {
    if (
      entry &&
      typeof entry.id === 'string' &&
      typeof entry.title === 'string' &&
      entry.title.trim().length > 0
    ) {
      metaTitleById.set(entry.id, entry.title.trim());
    }
  }
  if (activated.length > 0) {
    const names = activated.map(
      id => metaTitleById.get(id) ?? tools?.[id]?.title ?? titleOfTool(id),
    );
    const shown =
      names.length <= 4
        ? names.join(', ')
        : `${names.slice(0, 3).join(', ')}, +${names.length - 3} more`;
    return `Loaded ${activated.length} ${
      activated.length === 1 ? 'tool' : 'tools'
    }: ${shown}`;
  }
  if (
    out.listed &&
    typeof out.listed === 'object' &&
    !Array.isArray(out.listed)
  ) {
    const sources = Object.keys(out.listed as Record<string, unknown>);
    if (sources.length > 0) {
      return `Listed tools of ${sources.join(', ')}`;
    }
  }
  if (Array.isArray(out.sources) && out.sources.length > 0) {
    return 'Listed available tool sources';
  }
  return fallbackTitle ?? titleOfTool(call.toolName);
}

function loadSkillActivatedCount(call: ToolCallProps): number {
  if (
    call.toolName !== 'load_skill' ||
    call.isError ||
    !call.result ||
    typeof call.result !== 'object' ||
    Array.isArray(call.result)
  ) {
    return 0;
  }
  const activatedTools = (call.result as Record<string, unknown>)
    .activatedTools;
  return Array.isArray(activatedTools) ? activatedTools.length : 0;
}

/** A compact row of a call that needed no decision, with its details folded. */
export function ToolCallRow({
  call,
  tool,
  tools,
}: {
  call: ToolCallProps;
  tool?: ChatTool;
  tools?: Record<string, ChatTool>;
}) {
  const toolId = call.toolName;
  const title =
    toolId === 'load_tools'
      ? formatLoadToolsTitle(call, tools, tool?.title)
      : tool?.title ?? titleOfTool(toolId);
  const skillToolsCount = loadSkillActivatedCount(call);
  return (
    <details className={cx('chat-tool')}>
      <summary>
        <RiArrowRightSLine
          size="1.1em"
          className={cx('chat-tool-chevron')}
          aria-hidden="true"
        />
        <StatusBadge status={statusOfCall(call)} />
        <span className={cx('chat-tool-title')}>{title}</span>
        {skillToolsCount > 0 && (
          <span className={cx('chat-id')}>
            (+{skillToolsCount} {skillToolsCount === 1 ? 'tool' : 'tools'})
          </span>
        )}
        <span className={cx('chat-id')}>{toolId}</span>
      </summary>
      <div className={cx('chat-tool-body')}>
        <ToolCallDetails call={call} />
      </div>
    </details>
  );
}

/** Whether a call shows as a card: it waited for a decision, or got one. */
export function needsCard(call: Pick<ToolCallProps, 'approval'>): boolean {
  return Boolean(call.approval);
}

export interface ApprovalCardProps {
  call: ToolCallProps;
  /** What the session knows of the tool: its title, what it does, whether it only reads. */
  tool?: ChatTool;
  /** Who decided the call and when, when the log says. */
  decision?: DecisionInfo;
  /** Set while a decision is being sent, or a response is under way. */
  disabled?: boolean;
}

const EXPLANATION: Partial<Record<ToolStatus, string>> = {
  unknown: 'The call may have run, but its result was not stored.',
  not_run: 'The run ended before the call ran.',
};

function decisionText(
  call: ToolCallProps,
  status: ToolStatus,
  info?: DecisionInfo,
): string | undefined {
  if (status === 'waiting') return undefined;
  const approved = call.approval?.approved;
  const reason = call.approval?.reason;
  const auto = info?.by.startsWith('auto:') === true;
  if (status === 'blocked' && isSystemDeniedReason(reason)) {
    const why = deniedReasonText(reason);
    if (approved) {
      if (auto) return `Auto-approved, but blocked: ${why}.`;
      return info
        ? `Allowed by ${info.by} at ${new Date(
            info.at,
          ).toLocaleString()}, but blocked: ${why}.`
        : `Allowed, but blocked: ${why}.`;
    }
    return `Blocked: ${why}.`;
  }
  let decision: string | undefined;
  if (approved !== undefined) {
    if (approved && auto) {
      decision = 'Auto-approved.';
    } else {
      const word = approved ? 'Allowed' : 'Denied';
      decision = info
        ? `${word} by ${info.by} at ${new Date(info.at).toLocaleString()}.`
        : `${word}.`;
    }
  }
  const explanation =
    status === 'not_run' && reason === 'approval_timeout'
      ? 'Approval expired before the call ran.'
      : EXPLANATION[status];
  return [decision, explanation].filter(Boolean).join(' ') || undefined;
}

/** Why the call asks, when the tool is known. */
function whyAsks(toolId: string, tool?: ChatTool): string | undefined {
  if (toolId === 'read_current_page') {
    return 'Allow AI to read the content of the page you are currently viewing.';
  }
  if (!tool) return undefined;
  return tool.readOnly
    ? 'The policy of your administrator asks for your approval before this action runs.'
    : 'This action changes something. It runs only after you approve it.';
}

function readCurrentPageReason(args: unknown): string | undefined {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return undefined;
  }
  const raw = (args as Record<string, unknown>).reason;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function ApprovalIcon({ status }: { status: ToolStatus }) {
  if (status === 'done' || status === 'allowed' || status === 'running') {
    return <RiShieldCheckLine size="1.1em" />;
  }
  if (status === 'rejected' || status === 'blocked' || status === 'failed') {
    return <RiShieldCrossLine size="1.1em" />;
  }
  return <RiAlertLine size="1.1em" />;
}

function approvalToneClass(status: ToolStatus): string {
  if (status === 'waiting' || status === 'unknown') {
    return 'chat-approval-warning';
  }
  if (status === 'done' || status === 'allowed' || status === 'running') {
    return 'chat-approval-success';
  }
  if (status === 'rejected' || status === 'blocked' || status === 'failed') {
    return 'chat-approval-danger';
  }
  return 'chat-approval-neutral';
}

/**
 * The card for an action that is not read-only. While the call waits it
 * shows the exact input that will run and the Allow and Deny buttons; after
 * the decision it shows what was decided.
 */
export function ApprovalCard(props: ApprovalCardProps) {
  const { call, disabled } = props;
  const status = statusOfCall(call);
  const toolId = call.toolName;
  const title = props.tool?.title ?? titleOfTool(toolId);
  const waiting = status === 'waiting';
  const decision = decisionText(call, status, props.decision);
  const reasonText =
    toolId === 'read_current_page'
      ? readCurrentPageReason(call.args)
      : undefined;
  const asksText = whyAsks(toolId, props.tool);
  // A decision that the runtime refuses (the call is decided already) leaves
  // the card as the next state of the messages shows it.
  const decide = (approved: boolean) =>
    Promise.resolve()
      .then(() => call.respondToApproval({ approved }))
      .catch(() => undefined);
  return (
    <section
      className={cx(
        'chat-approval',
        approvalToneClass(status),
        !waiting && 'chat-approval-decided',
      )}
      aria-label={`Approval: ${title}`}
    >
      <div className={cx('chat-approval-head')}>
        <span className={cx('chat-approval-icon')} aria-hidden="true">
          <ApprovalIcon status={status} />
        </span>
        <span className={cx('chat-approval-title')}>{title}</span>
        <span className={cx('chat-id')}>{toolId}</span>
        <span className={cx('chat-approval-status')}>
          <StatusBadge status={status} />
        </span>
      </div>
      {props.tool?.description && (
        <p className={cx('chat-approval-description')}>
          {props.tool.description}
        </p>
      )}
      {waiting && asksText && (
        <p className={cx('chat-approval-description')}>{asksText}</p>
      )}
      {waiting && reasonText && (
        <p className={cx('chat-approval-description')}>Reason: {reasonText}</p>
      )}
      {waiting ? (
        <div className={cx('chat-approval-payload')}>
          <div className={cx('chat-tool-label')}>
            Input that will run, exactly as shown
          </div>
          <InvisibleWarning input={call.args} />
          <pre className={cx('chat-code', 'chat-approval-input')}>
            {formatJson(call.args)}
          </pre>
        </div>
      ) : (
        <details className={cx('chat-approval-details')}>
          <summary className={cx('chat-approval-details-summary')}>
            <RiArrowRightSLine
              size="1em"
              className={cx('chat-tool-chevron')}
              aria-hidden="true"
            />
            <span className={cx('chat-tool-label')}>Input and result</span>
          </summary>
          <div className={cx('chat-tool-body')}>
            <ToolCallDetails call={call} />
          </div>
        </details>
      )}
      {waiting && (
        <div className={cx('chat-approval-actions')}>
          <Button
            variant="primary"
            size="small"
            iconStart={<RiCheckLine size="1em" />}
            isDisabled={disabled}
            onPress={() => decide(true)}
          >
            Allow
          </Button>
          <Button
            variant="secondary"
            size="small"
            iconStart={<RiCloseLine size="1em" />}
            isDisabled={disabled}
            onPress={() => decide(false)}
          >
            Deny
          </Button>
        </div>
      )}
      {decision && (
        <div className={cx('chat-approval-decision')}>{decision}</div>
      )}
    </section>
  );
}

/** What the session knows around the calls: the tools, who decided, and whether a card can be used now. */
export interface ToolCallView {
  /** The tools of the session by id. */
  tools?: Record<string, ChatTool>;
  /** Who decided which call, and when, when the log says. */
  decisions?: Record<string, DecisionInfo>;
  /** Set while a decision is being sent, or a response is under way. */
  disabled: boolean;
  /** The result components of the plugins. */
  toolResults?: AiChatToolResultsApi;
  /** The screen cannot change anything (expired or shared session). */
  toolResultsReadOnly?: boolean;
}

export const ToolCallViewContext = createContext<ToolCallView>({
  disabled: false,
});

/**
 * The tool component of the message parts: a card for a call that waited
 * for a decision or got one, a compact row for the others.
 */
export function ToolCall(props: ToolCallMessagePartProps) {
  const view = useContext(ToolCallViewContext);
  const tool = view.tools?.[props.toolName];
  return (
    <>
      {needsCard(props) ? (
        <ApprovalCard
          call={props}
          tool={tool}
          decision={view.decisions?.[props.toolCallId]}
          disabled={view.disabled}
        />
      ) : (
        <ToolCallRow call={props} tool={tool} tools={view.tools} />
      )}
      <ToolResult
        call={props}
        status={statusOfCall(props)}
        title={tool?.title ?? titleOfTool(props.toolName)}
        toolResults={view.toolResults}
        readOnly={view.toolResultsReadOnly}
      />
    </>
  );
}

/**
 * Tool call rendered inside a collapsible work-steps group: keeps the status
 * row / approval card and raw input/output inside the group, while omitting
 * any pinned visual result component (which renders outside the group).
 */
export function WorkStepToolCall(props: ToolCallMessagePartProps) {
  const view = useContext(ToolCallViewContext);
  const tool = view.tools?.[props.toolName];
  const pinned = isPinnedToolResult(props.toolName, view.toolResults);
  return (
    <>
      {needsCard(props) ? (
        <ApprovalCard
          call={props}
          tool={tool}
          decision={view.decisions?.[props.toolCallId]}
          disabled={view.disabled}
        />
      ) : (
        <ToolCallRow call={props} tool={tool} tools={view.tools} />
      )}
      {!pinned && (
        <ToolResult
          call={props}
          status={statusOfCall(props)}
          title={tool?.title ?? titleOfTool(props.toolName)}
          toolResults={view.toolResults}
          readOnly={view.toolResultsReadOnly}
        />
      )}
    </>
  );
}

/**
 * Renders only the pinned visual result component for a tool call whose status
 * row is grouped inside the collapsible work-steps block.
 */
export function PinnedToolResult(props: ToolCallMessagePartProps) {
  const view = useContext(ToolCallViewContext);
  const tool = view.tools?.[props.toolName];
  if (!isPinnedToolResult(props.toolName, view.toolResults)) return null;
  return (
    <ToolResult
      call={props}
      status={statusOfCall(props)}
      title={tool?.title ?? titleOfTool(props.toolName)}
      toolResults={view.toolResults}
      readOnly={view.toolResultsReadOnly}
    />
  );
}
