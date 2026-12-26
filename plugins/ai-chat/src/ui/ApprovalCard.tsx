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
import type { DecisionInfo } from '../domain/sessionState';
import {
  decisionText,
  formatJson,
  readCurrentPageReason,
  whyAsks,
} from '../domain/toolCallText';
import { statusOfCall, titleOfTool, type ToolStatus } from '../domain/toolView';
import { cx } from './styles';
import {
  InvisibleWarning,
  StatusBadge,
  ToolCallDetails,
  type ToolCallProps,
} from './ToolCallDetails';

export interface ApprovalCardProps {
  call: ToolCallProps;
  /** What the session knows of the tool: its title, what it does, whether it only reads. */
  tool?: ChatTool;
  /** Who decided the call and when, when the log says. */
  decision?: DecisionInfo;
  /** Set while a decision is being sent, or a response is under way. */
  disabled?: boolean;
  /** True when the user is viewing the standalone AI Chat route rather than a target page panel. */
  onChatRootPath?: boolean;
}

const STANDALONE_READ_PAGE_GUIDANCE =
  'You are on the standalone AI Chat page, which cannot capture another page. To share a target page, return to that page and click Allow in the sidebar panel, or click Deny here so the assistant can continue without page content.';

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
  const { call, disabled, onChatRootPath } = props;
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
  const showStandaloneReadPageHint =
    waiting && toolId === 'read_current_page' && onChatRootPath === true;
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
      {showStandaloneReadPageHint && (
        <p className={cx('chat-approval-note')} role="note">
          {STANDALONE_READ_PAGE_GUIDANCE}
        </p>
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
