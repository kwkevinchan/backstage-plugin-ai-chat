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

import { useCallback, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { configApiRef, useApiHolder } from '@backstage/core-plugin-api';
import { appTreeApiRef } from '@backstage/frontend-plugin-api';
import type {
  ChatInputConfig,
  ChatPageContext,
  ChatTool,
  PortalSummary,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { aiChatPageContextApiRef } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import {
  buildApprovalPageContext,
  buildMessagePageContext,
} from '../application/prepareMessagePage';
import {
  describePortalFromAppTree,
  describePortalFromSidebarDom,
} from './describePortal';
import { serializeCurrentPage } from './serializeCurrentPage';

/**
 * What a message says of the place that the user is in: the page, read from
 * the document when the message goes, and the pages that the portal has.
 */
export function usePageCapture(options: {
  /** The page that the user is on. */
  page: ChatPageContext | undefined;
  chatRootPath: string;
  inputConfig: ChatInputConfig | undefined;
  /** The tools of the session by id. */
  tools: Record<string, ChatTool>;
}) {
  const { page, chatRootPath, inputConfig, tools } = options;
  const location = useLocation();
  const apis = useApiHolder();
  const pageContextApi = apis.get(aiChatPageContextApiRef);
  const prepareMessagePage = useCallback(
    (current: ChatPageContext): ChatPageContext =>
      buildMessagePageContext({
        current,
        search: location.search,
        chatRootPath,
        inputConfig,
        tools,
        getHookContribution: () => pageContextApi?.getCurrent(),
        serialize: serializeCurrentPage,
      }),
    [chatRootPath, inputConfig, location.search, pageContextApi, tools],
  );
  const prepareApprovalPage = useCallback(
    (): ChatPageContext | undefined =>
      buildApprovalPageContext({
        current: page,
        search: location.search,
        chatRootPath,
        inputConfig,
        getHookContribution: () => pageContextApi?.getCurrent(),
        serialize: serializeCurrentPage,
      }),
    [chatRootPath, inputConfig, location.search, page, pageContextApi],
  );
  const appTree = apis.get(appTreeApiRef);
  const config = apis.get(configApiRef);
  // Read at the first send and kept: at the first render the sidebar of a
  // legacy app may not be in the document yet.
  const getPortal = useMemo(() => {
    let portal: PortalSummary | undefined;
    return () => {
      if (portal) return portal;
      try {
        const title = config?.getOptionalString('app.title');
        const read = appTree
          ? describePortalFromAppTree(appTree.getTree().tree, { title })
          : describePortalFromSidebarDom(document, { title });
        // A list with no page says nothing: the backend has its own default.
        if (read.pages.length > 0) portal = read;
      } catch {
        // The message goes without the list.
      }
      return portal;
    };
  }, [appTree, config]);

  return { prepareMessagePage, prepareApprovalPage, getPortal };
}
