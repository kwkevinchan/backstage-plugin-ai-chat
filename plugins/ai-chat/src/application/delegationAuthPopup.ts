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

/*
 * The sign-in of a delegation in a popup window, so that the app is not
 * loaded again. The backend sends the popup back to this origin, and the page
 * in the popup tells the page that opened it. An identity provider with
 * `Cross-Origin-Opener-Policy` cuts `window.opener` and makes the popup look
 * closed, so the message also goes over a `BroadcastChannel`.
 */

const NAME = 'ai-chat-delegation-oauth';
const MESSAGE_TYPE = 'ai-chat-delegation-oauth-complete';
/** Only the time a popup was opened; never a token or any other value. */
const FLAG_KEY = 'ai-chat.delegation-oauth-popup';
const FLAG_TTL_MS = 10 * 60_000;
const POLL_MS = 500;

/** The outcome of a sign-in, as the popup tells it. */
export interface DelegationAuthResult {
  type: typeof MESSAGE_TYPE;
  /** The conversation the popup came back to, when it is known. */
  sessionId?: string;
  status: 'ok' | 'error';
  error?: string;
}

const listeners = new Set<(result: DelegationAuthResult) => void>();
let stopWaiting: (() => void) | undefined;

/** Hears the outcome of a popup that this page opened. */
export function subscribeDelegationAuthResult(
  listener: (result: DelegationAuthResult) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function isResult(data: unknown): data is DelegationAuthResult {
  const value = data as Partial<DelegationAuthResult> | null;
  return (
    value?.type === MESSAGE_TYPE &&
    (value.status === 'ok' || value.status === 'error')
  );
}

function writeFlag(value: string | undefined): void {
  try {
    if (value === undefined) window.localStorage.removeItem(FLAG_KEY);
    else window.localStorage.setItem(FLAG_KEY, value);
  } catch {
    // Storage may be blocked; `window.opener` is then the only sign.
  }
}

function hasFreshFlag(): boolean {
  try {
    const openedAt = Number(window.localStorage.getItem(FLAG_KEY));
    return openedAt > 0 && Date.now() - openedAt < FLAG_TTL_MS;
  } catch {
    return false;
  }
}

/** Listens for the outcome until it comes or the flag runs out. */
function waitForResult(popup: Window): void {
  stopWaiting?.();
  const channel =
    typeof BroadcastChannel === 'undefined'
      ? undefined
      : new BroadcastChannel(NAME);
  const receive = (data: unknown) => {
    if (!isResult(data)) return;
    stopWaiting?.();
    listeners.forEach(listener => listener(data));
  };
  const onMessage = (event: MessageEvent) => {
    if (event.origin === window.location.origin) receive(event.data);
  };
  if (channel) channel.onmessage = event => receive(event.data);
  window.addEventListener('message', onMessage);
  // A closed popup can also be one that `Cross-Origin-Opener-Policy` cut off
  // while the sign-in goes on, so the channel stays.
  const poll = window.setInterval(() => {
    if (!popup.closed) return;
    window.clearInterval(poll);
    window.removeEventListener('message', onMessage);
  }, POLL_MS);
  const timeout = window.setTimeout(() => stopWaiting?.(), FLAG_TTL_MS);
  stopWaiting = () => {
    window.clearInterval(poll);
    window.clearTimeout(timeout);
    window.removeEventListener('message', onMessage);
    channel?.close();
    stopWaiting = undefined;
  };
}

/** Opens the sign-in in a popup, or goes there when the popup is blocked. */
export function startDelegationAuthorization(authorizationUrl: string): void {
  if (typeof window === 'undefined') return;
  const popup = window.open(
    authorizationUrl,
    NAME,
    'popup,width=600,height=720',
  );
  if (!popup) {
    writeFlag(undefined);
    window.location.assign(authorizationUrl);
    return;
  }
  writeFlag(String(Date.now()));
  waitForResult(popup);
}

/**
 * In the popup that came back from the sign-in: tells the page that opened it
 * and closes the window. Does nothing in any other page. When the browser
 * does not let the window close, the page stays and shows the outcome itself.
 */
export function finishDelegationAuthPopup(sessionId?: string): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  const error = params.get('delegationAuthError') ?? undefined;
  if (!error && params.get('delegationAuth') !== 'ok') return;
  if (!hasFreshFlag() && !window.opener) return;

  const result: DelegationAuthResult = {
    type: MESSAGE_TYPE,
    ...(sessionId ? { sessionId } : {}),
    status: error ? 'error' : 'ok',
    ...(error ? { error } : {}),
  };
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(NAME);
    channel.postMessage(result);
    channel.close();
  }
  window.opener?.postMessage(result, window.location.origin);
  writeFlag(undefined);
  window.close();
}
