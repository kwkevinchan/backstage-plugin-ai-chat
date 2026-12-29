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

import type { ChatInputConfig } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  buildApprovalPageContext,
  buildMessagePageContext,
} from './prepareMessagePage';

const inputConfig = {
  pageSnapshot: { enabled: true, maxChars: 900 },
  pageContext: {
    routes: [
      {
        path: '/builds/:id',
        queryParams: ['branch', 'tab'],
        actions: ['ci:get-build'],
      },
    ],
  },
} as unknown as ChatInputConfig;

const captured = {
  title: 'Build 7',
  snapshot: '## Content\nfailed',
  alerts: ['Build failed'],
  dialogs: ['Confirm retry'],
};

const optionsOf = (extra: object = {}) => ({
  current: { path: '/builds/7' },
  search: '?branch=main&secret=x',
  chatRootPath: '/ai-chat',
  inputConfig,
  serialize: jest.fn(() => captured),
  ...extra,
});

const hook = {
  entityRef: 'component:default/payments',
  label: ' Payments build ',
  params: { branch: 'release', step: 'test' },
  actions: ['ci:get-step', 'ci:get-step'],
  data: { attempt: 2, skip: undefined },
};

describe('the page of a message', () => {
  it('has the snapshot and only the allowed query parameters', () => {
    const options = optionsOf();
    expect(buildMessagePageContext(options)).toEqual({
      path: '/builds/7',
      ...captured,
      params: { branch: 'main' },
    });
    expect(options.serialize).toHaveBeenCalledWith({
      mode: 'full',
      maxChars: 900,
    });
  });

  it('reads the full page on a route with no rule', () => {
    const options = optionsOf({ current: { path: '/temporal' } });
    expect(buildMessagePageContext(options)).toEqual({
      path: '/temporal',
      ...captured,
    });
    expect(options.serialize).toHaveBeenCalledWith({
      mode: 'full',
      maxChars: 900,
    });
  });

  it('takes what the page of a plugin says before the route', () => {
    const options = optionsOf({ getHookContribution: () => hook });
    expect(buildMessagePageContext(options)).toEqual({
      path: '/builds/7',
      ...captured,
      entityRef: 'component:default/payments',
      label: 'Payments build',
      params: { branch: 'release', step: 'test' },
      actions: ['ci:get-step'],
      data: { attempt: 2 },
    });
    expect(options.serialize).toHaveBeenCalledWith({
      mode: 'full',
      maxChars: 900,
    });
  });

  it('stays as it is when there is nothing to add, or capture is off', () => {
    const empty = optionsOf({ search: '', serialize: () => ({}) });
    expect(buildMessagePageContext(empty)).toBe(empty.current);
    const off = optionsOf({ inputConfig: undefined });
    expect(buildMessagePageContext(off)).toBe(off.current);
    expect(off.serialize).not.toHaveBeenCalled();
  });
});

describe('the page of an approved read_current_page call', () => {
  it('is always full, has no actions, and drops duplicate alerts and dialogs when a snapshot is present', () => {
    const options = optionsOf({ getHookContribution: () => hook });
    expect(buildApprovalPageContext(options)).toEqual({
      path: '/builds/7',
      title: captured.title,
      snapshot: captured.snapshot,
      entityRef: 'component:default/payments',
      label: 'Payments build',
      params: { branch: 'release', step: 'test' },
      data: { attempt: 2 },
    });
    expect(options.serialize).toHaveBeenCalledWith({
      mode: 'full',
      maxChars: 900,
    });
  });

  it('has the allowed query parameters, and works when the plugin throws', () => {
    const options = optionsOf({
      getHookContribution: () => {
        throw new Error('no context');
      },
    });
    expect(buildApprovalPageContext(options)).toEqual({
      path: '/builds/7',
      title: captured.title,
      snapshot: captured.snapshot,
      params: { branch: 'main' },
    });
  });

  it('is left out on the chat page, without a page and when capture is off', () => {
    for (const extra of [
      { current: { path: '/ai-chat/s-1' } },
      { current: undefined },
      { inputConfig: undefined },
    ]) {
      const options = optionsOf(extra);
      expect(buildApprovalPageContext(options)).toBeUndefined();
      expect(options.serialize).not.toHaveBeenCalled();
    }
  });
});
