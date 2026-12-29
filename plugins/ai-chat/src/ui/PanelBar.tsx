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

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '@backstage/core-plugin-api';
import { Button, ButtonIcon, Menu, MenuItem, MenuTrigger } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import {
  RiAddLine,
  RiArrowDownSLine,
  RiChat3Line,
  RiCheckLine,
  RiCloseLine,
  RiExternalLinkLine,
  RiPushpinFill,
  RiPushpinLine,
  RiTaskLine,
} from '@remixicon/react';
import type {
  BackgroundTaskCounts,
  ChatSession,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { aiChatApiRef } from '../api';
import { describeError } from '../application/describeError';
import { DEFAULT_SESSION_TITLE } from '../domain/sessionDefaults';
import { textOf, type UiText } from '../domain/uiText';
import { aiChatTranslationRef } from '../translation';
import { BackgroundTasksBadge } from './BackgroundTasksBadge';
import { cx } from './styles';

const RECENT_SESSIONS_LIMIT = 20;
const MENU_LOADING = '__loading';
const MENU_ERROR = '__error';
const MENU_EMPTY = '__empty';

function sessionDisplayTitle(
  item: Pick<ChatSession, 'title' | 'previewTitle'>,
): string {
  return item.title || item.previewTitle || DEFAULT_SESSION_TITLE;
}

/** The top bar of the panel: the menu of the recent conversations, and the buttons. */
export function PanelBar(props: {
  sessionId: string | undefined;
  /** The session that is open, once it was read. */
  session: ChatSession | undefined;
  pinned: boolean;
  onSelectSession(sessionId: string): void;
  onNewChat(): void;
  onOpenFullPage(): void;
  onTogglePinned(): void;
  onClose(): void;
  /** When provided, renders the Background tasks button. */
  backgroundTasks?: {
    counts?: BackgroundTaskCounts;
    onOpen(): void;
  };
}) {
  const { sessionId, session, pinned, onSelectSession } = props;
  const { t } = useTranslationRef(aiChatTranslationRef);
  const api = useApi(aiChatApiRef);
  const [recentSessions, setRecentSessions] = useState<ChatSession[]>();
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [sessionsError, setSessionsError] = useState<UiText>();
  const listRequestId = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const loadRecentSessions = useCallback(() => {
    const requestId = listRequestId.current + 1;
    listRequestId.current = requestId;
    setLoadingSessions(true);
    setSessionsError(undefined);
    api
      .listSessions({ limit: RECENT_SESSIONS_LIMIT })
      .then(list => {
        if (!mounted.current || listRequestId.current !== requestId) return;
        setRecentSessions(list);
        setLoadingSessions(false);
      })
      .catch(cause => {
        if (!mounted.current || listRequestId.current !== requestId) return;
        setSessionsError(describeError(cause));
        setLoadingSessions(false);
      });
  }, [api]);

  const selectSession = (targetId: string) => {
    if (
      targetId === MENU_LOADING ||
      targetId === MENU_ERROR ||
      targetId === MENU_EMPTY
    ) {
      return;
    }
    onSelectSession(targetId);
  };

  const matchedRecent = sessionId
    ? recentSessions?.find(item => item.id === sessionId)
    : undefined;
  const switcherLabel = sessionId
    ? session?.title ||
      matchedRecent?.title ||
      session?.previewTitle ||
      matchedRecent?.previewTitle ||
      DEFAULT_SESSION_TITLE
    : 'AI chat';

  const renderSessionMenuItems = () => {
    if (loadingSessions && !recentSessions) {
      return (
        <MenuItem key={MENU_LOADING} id={MENU_LOADING} isDisabled>
          {t('conversationList.loading')}
        </MenuItem>
      );
    }
    if (sessionsError) {
      return (
        <MenuItem key={MENU_ERROR} id={MENU_ERROR} isDisabled>
          {textOf(t, sessionsError)}
        </MenuItem>
      );
    }
    if (!recentSessions || recentSessions.length === 0) {
      return (
        <MenuItem key={MENU_EMPTY} id={MENU_EMPTY} isDisabled>
          {t('conversationList.recentEmpty')}
        </MenuItem>
      );
    }
    return recentSessions.map(item => {
      const label = sessionDisplayTitle(item);
      return (
        <MenuItem
          key={item.id}
          id={item.id}
          iconStart={
            item.id === sessionId ? <RiCheckLine size="1em" /> : undefined
          }
        >
          <span className={cx('panel-session-item-label')} title={label}>
            {label}
          </span>
        </MenuItem>
      );
    });
  };

  return (
    <div className={cx('panel-bar')}>
      <div className={cx('panel-bar-left')}>
        <MenuTrigger
          onOpenChange={open => {
            if (open) loadRecentSessions();
          }}
        >
          <Button
            variant="tertiary"
            size="small"
            className={cx('panel-session-trigger')}
            iconStart={<RiChat3Line size="1em" />}
            iconEnd={<RiArrowDownSLine size="1em" />}
            aria-label="Switch conversation"
          >
            <span
              className={cx('panel-session-trigger-label')}
              title={switcherLabel}
            >
              {switcherLabel}
            </span>
          </Button>
          <Menu
            aria-label="Recent conversations"
            onAction={key => selectSession(String(key))}
          >
            {renderSessionMenuItems()}
          </Menu>
        </MenuTrigger>
      </div>
      <div className={cx('panel-bar-actions')}>
        {props.backgroundTasks && (
          <span className={cx('chat-background-button')}>
            <ButtonIcon
              variant="tertiary"
              size="small"
              icon={<RiTaskLine size="1em" />}
              aria-label="Background tasks"
              onPress={props.backgroundTasks.onOpen}
            />
            <BackgroundTasksBadge counts={props.backgroundTasks.counts} />
          </span>
        )}
        <ButtonIcon
          variant="tertiary"
          size="small"
          icon={<RiAddLine size="1em" />}
          aria-label="New chat"
          onPress={props.onNewChat}
        />
        <ButtonIcon
          variant="tertiary"
          size="small"
          icon={<RiExternalLinkLine size="1em" />}
          aria-label="Open in full page"
          onPress={props.onOpenFullPage}
        />
        <ButtonIcon
          variant="tertiary"
          size="small"
          className={cx(pinned && 'panel-pin-active')}
          icon={
            pinned ? <RiPushpinFill size="1em" /> : <RiPushpinLine size="1em" />
          }
          aria-label="Pin AI chat panel"
          aria-pressed={pinned}
          onPress={props.onTogglePinned}
        />
        <ButtonIcon
          variant="tertiary"
          size="small"
          icon={<RiCloseLine size="1em" />}
          aria-label="Close AI chat"
          onPress={props.onClose}
        />
      </div>
    </div>
  );
}
