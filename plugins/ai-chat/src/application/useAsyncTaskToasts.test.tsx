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

import { alertApiRef, type AlertApi } from '@backstage/core-plugin-api';
import { toastApiRef, type ToastApi } from '@backstage/frontend-plugin-api';
import { TestApiProvider } from '@backstage/test-utils';
import { act, render } from '@testing-library/react';
import { signalApiRef, type SignalApi } from '../adapters/signals';
import { asyncTaskToastOf, useAsyncTaskToasts } from './useAsyncTaskToasts';

function createFakeSignals() {
  const listeners = new Set<(message: unknown) => void>();
  const api: SignalApi = {
    subscribe: (_channel, cb) => {
      const fn = cb as (message: unknown) => void;
      listeners.add(fn);
      return {
        unsubscribe: () => {
          listeners.delete(fn);
        },
      };
    },
  };
  return {
    api,
    emit(message: unknown) {
      for (const listener of [...listeners]) {
        listener(message);
      }
    },
  };
}

function ToastMount(props: { chatRootPath?: string }) {
  useAsyncTaskToasts(props.chatRootPath ?? '/ai-chat');
  return null;
}

describe('useAsyncTaskToasts', () => {
  it('maps completed, failed, and canceled signals to toast descriptors with conversation links', () => {
    expect(
      asyncTaskToastOf(
        { sessionId: 's/1', taskId: 'wf-1', status: 'completed' },
        '/tools/assistant/',
      ),
    ).toEqual({
      title: 'AI chat task completed',
      toastStatus: 'success',
      alertSeverity: 'success',
      href: '/tools/assistant/s%2F1',
      linkLabel: 'Open conversation',
    });
    expect(
      asyncTaskToastOf(
        { sessionId: 's-2', taskId: 'wf-2', status: 'failed' },
        '/ai-chat',
      ),
    ).toMatchObject({
      title: 'AI chat task failed',
      toastStatus: 'danger',
      alertSeverity: 'error',
      href: '/ai-chat/s-2',
    });
    expect(
      asyncTaskToastOf(
        { sessionId: 's-3', taskId: 'wf-3', status: 'canceled' },
        '/',
      ),
    ).toMatchObject({
      title: 'AI chat task canceled',
      toastStatus: 'info',
      alertSeverity: 'info',
      href: '/s-3',
    });
  });

  it('posts clickable toasts via toastApiRef for completed, failed, and canceled signals', () => {
    const signals = createFakeSignals();
    const postToast = jest.fn(() => ({ close: jest.fn() }));
    const toastApi: ToastApi = { post: postToast };
    const postAlert = jest.fn();
    const alertApi: AlertApi = { post: postAlert, alert$: jest.fn() as never };

    render(
      <TestApiProvider
        apis={[
          [signalApiRef, signals.api],
          [toastApiRef, toastApi],
          [alertApiRef, alertApi],
        ]}
      >
        <ToastMount chatRootPath="/ai-chat" />
      </TestApiProvider>,
    );

    act(() => {
      signals.emit({ sessionId: 's-1', activity: 'replied' });
      signals.emit({ sessionId: 's-1', taskId: 'wf-1', status: 'completed' });
      signals.emit({ sessionId: 's-2', taskId: 'wf-2', status: 'failed' });
      signals.emit({ sessionId: 's-3', taskId: 'wf-3', status: 'canceled' });
    });

    expect(postAlert).not.toHaveBeenCalled();
    expect(postToast).toHaveBeenCalledTimes(3);
    expect(postToast).toHaveBeenNthCalledWith(1, {
      title: 'AI chat task completed',
      status: 'success',
      timeout: 8000,
      links: [{ label: 'Open conversation', href: '/ai-chat/s-1' }],
    });
    expect(postToast).toHaveBeenNthCalledWith(2, {
      title: 'AI chat task failed',
      status: 'danger',
      timeout: 8000,
      links: [{ label: 'Open conversation', href: '/ai-chat/s-2' }],
    });
    expect(postToast).toHaveBeenNthCalledWith(3, {
      title: 'AI chat task canceled',
      status: 'info',
      timeout: 8000,
      links: [{ label: 'Open conversation', href: '/ai-chat/s-3' }],
    });
  });

  it('falls back to alertApiRef when toastApiRef is unavailable', () => {
    const signals = createFakeSignals();
    const postAlert = jest.fn();
    const alertApi: AlertApi = { post: postAlert, alert$: jest.fn() as never };

    render(
      <TestApiProvider
        apis={[
          [signalApiRef, signals.api],
          [alertApiRef, alertApi],
        ]}
      >
        <ToastMount />
      </TestApiProvider>,
    );

    act(() => {
      signals.emit({ sessionId: 's-9', taskId: 'wf-9', status: 'failed' });
    });

    expect(postAlert).toHaveBeenCalledTimes(1);
    expect(postAlert).toHaveBeenCalledWith({
      message: 'AI chat task failed',
      severity: 'error',
      display: 'transient',
    });
  });

  it('posts only one toast when mounted in both panel and page, and hands over on unmount', () => {
    const signals = createFakeSignals();
    const postToast = jest.fn(() => ({ close: jest.fn() }));
    const toastApi: ToastApi = { post: postToast };

    const first = render(
      <TestApiProvider
        apis={[
          [signalApiRef, signals.api],
          [toastApiRef, toastApi],
        ]}
      >
        <ToastMount />
      </TestApiProvider>,
    );
    const second = render(
      <TestApiProvider
        apis={[
          [signalApiRef, signals.api],
          [toastApiRef, toastApi],
        ]}
      >
        <ToastMount />
      </TestApiProvider>,
    );

    act(() => {
      signals.emit({ sessionId: 's-1', taskId: 'wf-1', status: 'completed' });
    });
    expect(postToast).toHaveBeenCalledTimes(1);

    // After the first unmounts, the remaining instance takes over.
    first.unmount();
    act(() => {
      signals.emit({ sessionId: 's-2', taskId: 'wf-2', status: 'canceled' });
    });
    expect(postToast).toHaveBeenCalledTimes(2);
    second.unmount();
  });
});
