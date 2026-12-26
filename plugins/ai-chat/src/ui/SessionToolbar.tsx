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
import { RiGitBranchLine, RiShareForwardLine } from '@remixicon/react';
import type {
  ChatTool,
  ChatToolset,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { cx } from './styles';
import {
  McpAccountsPanel,
  type McpAccountsPanelProps,
} from './McpAccountsPanel';
import { ToolsetPanel } from './ToolsetPanel';

/** The row above the messages: the toolsets, and the buttons to copy and share. */
export function SessionToolbar(props: {
  toolsets: ChatToolset[];
  enabledToolsets: string[];
  /** A run goes on: its tools do not change. */
  running: boolean;
  /** The tools of the session by id. */
  tools: Record<string, ChatTool>;
  onToolsetsChange(next: string[]): void;
  mcpAccounts?: Omit<McpAccountsPanelProps, 'disabled'>;
  forking: boolean;
  onFork(): void;
  onShare(): void;
}) {
  const { forking, mcpAccounts } = props;
  const onDemandToolCount = Object.values(props.tools).filter(
    tool => tool.onDemand === true,
  ).length;
  return (
    <div className={cx('session-toolbar')}>
      <ToolsetPanel
        toolsets={props.toolsets}
        enabled={props.enabledToolsets}
        disabled={props.running}
        onDemandCount={onDemandToolCount}
        onChange={props.onToolsetsChange}
      />
      {mcpAccounts && (
        <McpAccountsPanel {...mcpAccounts} disabled={props.running} />
      )}
      <div className={cx('session-toolbar-actions')}>
        <Button
          variant="tertiary"
          size="small"
          iconStart={<RiGitBranchLine size="1em" />}
          isDisabled={forking}
          onPress={props.onFork}
        >
          {forking ? 'Forking…' : 'Fork'}
        </Button>
        <Button
          className={cx('session-toolbar-share')}
          variant="tertiary"
          size="small"
          iconStart={<RiShareForwardLine size="1em" />}
          onPress={props.onShare}
        >
          Share
        </Button>
      </div>
    </div>
  );
}
