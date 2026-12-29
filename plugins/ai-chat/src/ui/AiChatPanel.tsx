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

import {
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useLocation } from 'react-router-dom';
import {
  identityApiRef,
  useApi,
  useApiHolder,
} from '@backstage/core-plugin-api';
import { RiChat3Line } from '@remixicon/react';
import type { SessionSignalActivity } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { aiChatPanelApiRef } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { aiChatApiRef } from '../api';
import { useBindIdpToken } from '../adapters/useBindIdpToken';
import { finishDelegationAuthPopup } from '../application/delegationAuthPopup';
import { getAiChatPanelStore } from '../application/panelStore';
import {
  isOnChatRootPath,
  useChatRootPath,
  useIsChatPageMounted,
} from '../application/useChatRootPath';
import {
  panelTabAriaLabel,
  usePanelActivity,
} from '../application/usePanelActivity';
import { usePanelPinned } from '../application/usePanelPinned';
import { usePanelWidth } from '../application/usePanelWidth';
import { isUnhandledEscape, OVERLAY_SELECTOR } from './overlays';
import { PanelConversation } from './PanelConversation';
import { cx } from './styles';

/**
 * The side panel of the chat. Render it once, inside the router and outside
 * the routes, so a conversation stays mounted when the page changes. The new
 * frontend system mounts this at the app root.
 *
 * Nothing renders while the user has not finished signing in. A conversation
 * that has started stays mounted while the panel is closed, so a run is not
 * stopped by closing it or by changing page. Before the first message the
 * closed panel is only the button on the edge.
 *
 * @public
 */
export function AiChatPanel(): JSX.Element | null {
  const identityApi = useApiHolder().get(identityApiRef);
  const [signedIn, setSignedIn] = useState(!identityApi);

  useEffect(() => {
    if (!identityApi) {
      setSignedIn(true);
      return () => undefined;
    }
    let cancelled = false;
    setSignedIn(false);
    identityApi.getBackstageIdentity().then(
      () => {
        if (!cancelled) setSignedIn(true);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [identityApi]);

  if (!signedIn) return null;
  // The first use of a language loads its texts. The panel sits beside the pages
  // of the app: without a boundary of its own, the whole app would wait.
  return (
    <Suspense fallback={null}>
      <AiChatPanelInner />
    </Suspense>
  );
}

function isEditableElement(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;
  const tag = element.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isInsidePanelPortal(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(OVERLAY_SELECTOR));
}

function AiChatPanelInner() {
  const location = useLocation();
  const chatRootPath = useChatRootPath();
  const api = useApi(aiChatApiRef);
  useBindIdpToken(api);
  const panelApi = useApi(aiChatPanelApiRef);
  const store = getAiChatPanelStore(panelApi);
  const state = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  const [starting, setStarting] = useState(false);
  const [localActivity, setLocalActivity] = useState<
    SessionSignalActivity | undefined
  >(undefined);
  const panelWidth = usePanelWidth();
  const { pinned, togglePinned } = usePanelPinned();
  const indicator = usePanelActivity({
    open: state.open,
    sessionId: state.sessionId,
    starting,
    api,
    localActivity,
  });
  const chatPageMounted = useIsChatPageMounted();
  const onChatPage =
    chatPageMounted || isOnChatRootPath(location.pathname, chatRootPath);
  const showConversation =
    state.open || state.sessionId !== undefined || starting;
  const tabRef = useRef<HTMLButtonElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(state.open);

  // The sign-in popup of a delegation comes back to the page it started on,
  // which can be any page of the app.
  useEffect(() => {
    finishDelegationAuthPopup();
  }, []);

  // An MCP sign-in that failed comes back with `?mcpAuthError=`, and the panel
  // is closed after the reload: open it to show the error. The chat page shows
  // the error itself.
  useEffect(() => {
    if (onChatPage) return;
    if (new URLSearchParams(location.search).has('mcpAuthError')) {
      panelApi.open();
    }
  }, [location.search, onChatPage, panelApi]);

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = state.open;

    if (state.open && !wasOpen) {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        !asideRef.current?.contains(active)
      ) {
        openerRef.current = active;
      }
      const input =
        asideRef.current?.querySelector<HTMLTextAreaElement>('textarea');
      input?.focus();
    } else if (!state.open && wasOpen) {
      const active = document.activeElement;
      const shouldRestore =
        !active ||
        active === document.body ||
        Boolean(asideRef.current?.contains(active));
      const target =
        openerRef.current && openerRef.current.isConnected
          ? openerRef.current
          : tabRef.current;
      openerRef.current = null;
      if (shouldRestore) {
        target?.focus();
      }
    }
  }, [state.open]);

  const handleAsideKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (
      !state.open ||
      event.defaultPrevented ||
      !isUnhandledEscape(event.nativeEvent)
    ) {
      return;
    }
    if (
      !(event.target instanceof Node) ||
      !asideRef.current?.contains(event.target)
    ) {
      return;
    }
    panelApi.close();
  };

  // When unpinned, clicking outside the panel (excluding its portaled menus
  // and dialogs) or pressing Escape outside inputs/popups auto-collapses the
  // panel while keeping any active conversation mounted in the background.
  useEffect(() => {
    if (!state.open || pinned) return undefined;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (asideRef.current?.contains(target)) return;
      if (isInsidePanelPortal(target)) return;
      if (target instanceof Element && target.closest('[aria-expanded]')) {
        return;
      }
      panelApi.close();
    };

    const onDocumentKeyDown = (event: KeyboardEvent) => {
      if (!isUnhandledEscape(event)) return;
      const active = document.activeElement;
      if (asideRef.current?.contains(active)) return;
      if (isEditableElement(active)) return;
      if (isInsidePanelPortal(active)) return;
      if (document.querySelector(OVERLAY_SELECTOR)) return;
      panelApi.close();
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onDocumentKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onDocumentKeyDown);
    };
  }, [panelApi, pinned, state.open]);

  return (
    <>
      {!state.open && !onChatPage && (
        <button
          ref={tabRef}
          type="button"
          data-ai-chat-root="true"
          className={cx(
            'panel-tab',
            indicator !== 'idle' && `panel-tab-${indicator}`,
          )}
          aria-label={panelTabAriaLabel(indicator)}
          aria-expanded={false}
          onClick={() => {
            openerRef.current = null;
            panelApi.open();
          }}
        >
          {indicator !== 'idle' && (
            <span
              className={cx('panel-tab-dot', `panel-tab-dot-${indicator}`)}
              data-testid="panel-status-indicator"
              data-status={indicator}
              aria-hidden="true"
            />
          )}
          <RiChat3Line size="1em" aria-hidden="true" />
          <span>AI chat</span>
        </button>
      )}
      {showConversation && (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <aside
          ref={asideRef}
          data-ai-chat-root="true"
          className={cx(
            'panel-frame',
            panelWidth.resizing && 'panel-frame-resizing',
          )}
          style={{ width: `${panelWidth.width}px`, maxWidth: '100vw' }}
          hidden={!state.open}
          aria-label="AI chat"
          onKeyDown={handleAsideKeyDown}
        >
          <div
            className={cx('panel-resize-handle')}
            {...panelWidth.handleProps}
          />
          <PanelConversation
            panelApi={panelApi}
            store={store}
            state={state}
            chatRootPath={chatRootPath}
            asideRef={asideRef}
            pinned={pinned}
            onTogglePinned={togglePinned}
            onStartingChange={setStarting}
            onActivityChange={setLocalActivity}
          />
        </aside>
      )}
    </>
  );
}
