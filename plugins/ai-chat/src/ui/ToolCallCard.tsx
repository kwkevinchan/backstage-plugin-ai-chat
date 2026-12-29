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
import { RiArrowRightSLine } from '@remixicon/react';
import type { ChatTool } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatToolResultsApi } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import type { DecisionInfo } from '../domain/sessionState';
import { loadSkillActivatedCount, titleOfCall } from '../domain/toolCallText';
import { needsCard, statusOfCall, titleOfTool } from '../domain/toolView';
import { aiChatTranslationRef } from '../translation';
import { ApprovalCard } from './ApprovalCard';
import { cx } from './styles';
import {
  StatusBadge,
  ToolCallDetails,
  type ToolCallProps,
} from './ToolCallDetails';
import { isPinnedToolResult, ToolResult } from './ToolResult';

/** A compact row of a call that needed no decision, with its details folded. */
export function ToolCallRow({
  call,
  tools,
}: {
  call: ToolCallProps;
  /** The tools of the session by id. */
  tools?: Record<string, ChatTool>;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const toolId = call.toolName;
  const title = titleOfCall(t, call, tools);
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
  /** True when the user is viewing the standalone AI Chat route. */
  onChatRootPath?: boolean;
}

export const ToolCallViewContext = createContext<ToolCallView>({
  disabled: false,
});

/** A card for a call that waited for a decision or got one, a compact row for the others. */
function CallRowOrCard({ call }: { call: ToolCallMessagePartProps }) {
  const view = useContext(ToolCallViewContext);
  return needsCard(call) ? (
    <ApprovalCard
      call={call}
      tool={view.tools?.[call.toolName]}
      decision={view.decisions?.[call.toolCallId]}
      disabled={view.disabled}
      onChatRootPath={view.onChatRootPath}
    />
  ) : (
    <ToolCallRow call={call} tools={view.tools} />
  );
}

/** What the plugin of the tool shows for the result of the call. */
function CallResult({ call }: { call: ToolCallMessagePartProps }) {
  const view = useContext(ToolCallViewContext);
  return (
    <ToolResult
      call={call}
      status={statusOfCall(call)}
      title={view.tools?.[call.toolName]?.title ?? titleOfTool(call.toolName)}
      toolResults={view.toolResults}
      readOnly={view.toolResultsReadOnly}
    />
  );
}

/** The tool component of the message parts: the call and its result. */
export function ToolCall(props: ToolCallMessagePartProps) {
  return (
    <>
      <CallRowOrCard call={props} />
      <CallResult call={props} />
    </>
  );
}

/**
 * Tool call rendered inside a collapsible work-steps group: keeps the status
 * row / approval card and raw input/output inside the group, while omitting
 * any pinned visual result component (which renders outside the group).
 */
export function WorkStepToolCall(props: ToolCallMessagePartProps) {
  const { toolResults } = useContext(ToolCallViewContext);
  return (
    <>
      <CallRowOrCard call={props} />
      {!isPinnedToolResult(props.toolName, toolResults) && (
        <CallResult call={props} />
      )}
    </>
  );
}

/**
 * Renders only the pinned visual result component for a tool call whose status
 * row is grouped inside the collapsible work-steps block.
 */
export function PinnedToolResult(props: ToolCallMessagePartProps) {
  const { toolResults } = useContext(ToolCallViewContext);
  if (!isPinnedToolResult(props.toolName, toolResults)) return null;
  return <CallResult call={props} />;
}
