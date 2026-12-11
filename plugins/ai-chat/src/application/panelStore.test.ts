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
  ACTIVE_SESSION_STORAGE_KEY,
  createAiChatPanelStore,
  getAiChatPanelStore,
  readStoredActiveSessionId,
  writeStoredActiveSessionId,
} from './panelStore';

describe('createAiChatPanelStore', () => {
  beforeEach(() => {
    window.sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
  });

  it('open, close, and setSession notify the store, while api.subscribe only fires when isOpen changes', () => {
    const api = createAiChatPanelStore();
    const store = getAiChatPanelStore(api);
    const first = store.getSnapshot();
    const storeSeen: unknown[] = [];
    const openSeen: boolean[] = [];
    store.subscribe(() => storeSeen.push(store.getSnapshot()));
    api.subscribe(() => openSeen.push(api.isOpen()));

    api.open();
    api.open();
    expect(storeSeen).toHaveLength(1);
    expect(openSeen).toEqual([true]);
    expect(api.isOpen()).toBe(true);
    expect(store.getSnapshot()).toEqual({ open: true, launchId: 0 });
    expect(store.getSnapshot()).not.toBe(first);
    expect(store.getSnapshot()).toBe(store.getSnapshot());

    store.setSession('s-1');
    store.setSession('s-1');
    expect(storeSeen).toHaveLength(2);
    expect(openSeen).toEqual([true]);
    expect(store.getSnapshot().sessionId).toBe('s-1');

    // A launch while already open updates store state without re-notifying isOpen subscribers.
    api.open({ prompt: 'hello' });
    expect(storeSeen).toHaveLength(3);
    expect(openSeen).toEqual([true]);

    const open = store.getSnapshot();
    api.close();
    api.close();
    expect(storeSeen).toHaveLength(4);
    expect(openSeen).toEqual([true, false]);
    expect(api.isOpen()).toBe(false);
    expect(store.getSnapshot()).toEqual({
      open: false,
      launchId: 1,
      launch: { prompt: 'hello' },
    });
    expect(store.getSnapshot()).not.toBe(open);
  });

  it('treats open with prompt or entityRef as a launch and trims/validates', () => {
    const api = createAiChatPanelStore();
    const store = getAiChatPanelStore(api);
    api.open({
      prompt: '  where  ',
      entityRef: 'component:default/example.com',
    });
    expect(store.getSnapshot()).toEqual({
      open: true,
      launchId: 1,
      launch: {
        prompt: 'where',
        entityRef: 'component:default/example.com',
      },
    });

    store.setSession('s-1');
    api.open();
    expect(store.getSnapshot()).toEqual({
      open: true,
      launchId: 1,
      sessionId: 's-1',
      launch: {
        prompt: 'where',
        entityRef: 'component:default/example.com',
      },
    });
  });

  it('runs one task per launch and shares it with a second caller', async () => {
    const store = getAiChatPanelStore(createAiChatPanelStore());
    let runs = 0;
    const task = () => {
      runs += 1;
      return Promise.resolve('ok');
    };
    const first = store.start(1, task);
    const second = store.start(1, task);
    await expect(first).resolves.toBe('ok');
    await expect(second).resolves.toBe('ok');
    expect(runs).toBe(1);
    expect(first).toBe(second);
  });

  it('forgets a launch whose task failed', async () => {
    const store = getAiChatPanelStore(createAiChatPanelStore());
    let runs = 0;
    const task = () => {
      runs += 1;
      return Promise.reject(new Error('nope'));
    };
    await expect(store.start(1, task)).rejects.toThrow('nope');
    await expect(store.start(1, task)).rejects.toThrow('nope');
    expect(runs).toBe(2);
  });

  it('cleans up settled launch promises so the map does not grow unbounded', async () => {
    const store = getAiChatPanelStore(createAiChatPanelStore());
    let runs = 0;
    const task = () => {
      runs += 1;
      return Promise.resolve(`ok-${runs}`);
    };
    await expect(store.start(1, task)).resolves.toBe('ok-1');
    // Once settled, the entry is removed rather than retained indefinitely.
    await expect(store.start(1, task)).resolves.toBe('ok-2');
    expect(runs).toBe(2);
  });

  it('selectSession and reset update the panel store without firing isOpen listeners', () => {
    const api = createAiChatPanelStore();
    const store = getAiChatPanelStore(api);
    const openSeen: boolean[] = [];
    api.subscribe(() => openSeen.push(api.isOpen()));

    api.open({ prompt: 'hello' });
    store.selectSession('s-history');
    expect(store.getSnapshot()).toEqual({
      open: true,
      sessionId: 's-history',
      launchId: 2,
    });
    store.reset();
    expect(store.getSnapshot()).toEqual({
      open: true,
      launchId: 3,
    });
    expect(openSeen).toEqual([true]);
  });

  it('syncs activeSessionId with sessionStorage and auto-resumes on plain open but not on prompt/entity launches', () => {
    const api = createAiChatPanelStore();
    const store = getAiChatPanelStore(api);

    store.setActiveSessionId('s-page');
    expect(store.getActiveSessionId()).toBe('s-page');
    expect(window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY)).toBe(
      's-page',
    );
    // Setting activeSessionId from full page does not mount the closed panel early.
    expect(store.getSnapshot()).toEqual({ open: false, launchId: 0 });

    // Plain open adopts activeSessionId.
    api.open();
    expect(store.getSnapshot()).toEqual({
      open: true,
      sessionId: 's-page',
      launchId: 1,
    });

    // Clearing matching activeSessionId resets the panel and clears sessionStorage.
    store.clearActiveSessionId('s-page');
    expect(store.getActiveSessionId()).toBeUndefined();
    expect(
      window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY),
    ).toBeNull();
    expect(store.getSnapshot().sessionId).toBeUndefined();

    // Launching with prompt or entityRef does not auto-adopt activeSessionId.
    api.close();
    store.setActiveSessionId('s-later');
    api.open({ entityRef: 'component:default/example' });
    expect(store.getSnapshot().sessionId).toBeUndefined();
    expect(store.getSnapshot().launch).toEqual({
      entityRef: 'component:default/example',
    });
  });

  it('handles sessionStorage read/write failures safely', () => {
    const getSpy = jest
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('blocked');
      });
    const setSpy = jest
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('quota');
      });
    try {
      expect(readStoredActiveSessionId()).toBeUndefined();
      expect(() => writeStoredActiveSessionId('s-1')).not.toThrow();
    } finally {
      getSpy.mockRestore();
      setSpy.mockRestore();
    }
  });
});
