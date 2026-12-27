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

import { createElement, Fragment } from 'react';
import { render } from '@testing-library/react';
import {
  isOnChatRootPath,
  useIsChatPageMounted,
  useRegisterChatPageMount,
} from './useChatRootPath';

const SAMPLE_UUID = '123e4567-e89b-12d3-a456-426614174000';

describe('isOnChatRootPath', () => {
  describe('when mounted on a sub-path (/ai-chat)', () => {
    it.each([
      ['/ai-chat', '/ai-chat', true],
      ['/ai-chat/', '/ai-chat', true],
      [`/ai-chat/${SAMPLE_UUID}`, '/ai-chat', true],
      ['/ai-chat/custom-session-id', '/ai-chat', true],
      [`/ai-chat/expired/${SAMPLE_UUID}`, '/ai-chat', true],
      ['/ai-chat/s-1', '/ai-chat/', true],
      ['/ai-chat-other', '/ai-chat', false],
      ['/catalog', '/ai-chat', false],
      ['/', '/ai-chat', false],
    ])('isOnChatRootPath(%s, %s) === %s', (pathname, rootPath, expected) => {
      expect(isOnChatRootPath(pathname, rootPath)).toBe(expected);
    });
  });

  describe('when mounted on the site root (/)', () => {
    it.each([
      ['/', '', true],
      ['/', '/', true],
      [`/${SAMPLE_UUID}`, '', true],
      [`/${SAMPLE_UUID.toUpperCase()}`, '/', true],
      [`/expired/${SAMPLE_UUID}`, '', true],
      [`/expired/${SAMPLE_UUID}`, '/', true],
      ['/catalog', '', false],
      ['/catalog', '/', false],
      ['/docs', '', false],
      ['/settings', '', false],
      ['/create', '', false],
      ['/search', '', false],
      ['/explore', '', false],
      ['/expired', '', false],
      ['/expired/not-a-uuid', '', false],
      [`/expired/${SAMPLE_UUID}/extra`, '', false],
      ['/catalog/default/component/payments', '', false],
      ['relative/path', '', false],
    ])('isOnChatRootPath(%s, %s) === %s', (pathname, rootPath, expected) => {
      expect(isOnChatRootPath(pathname, rootPath)).toBe(expected);
    });
  });
});

describe('ChatPage mount signal', () => {
  function Probe() {
    const mounted = useIsChatPageMounted();
    return createElement('span', { 'data-testid': 'mounted' }, String(mounted));
  }

  function FakeChatPage() {
    useRegisterChatPageMount();
    return null;
  }

  it('tracks mount and unmount of ChatPageContent via ref count', () => {
    const { getByTestId, rerender } = render(createElement(Probe));
    expect(getByTestId('mounted')).toHaveTextContent('false');

    rerender(
      createElement(
        Fragment,
        null,
        createElement(Probe),
        createElement(FakeChatPage),
      ),
    );
    expect(getByTestId('mounted')).toHaveTextContent('true');

    rerender(createElement(Probe));
    expect(getByTestId('mounted')).toHaveTextContent('false');
  });
});
