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

import { act, renderHook, waitFor } from '@testing-library/react';
import type { ChatInputConfig } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi, ChatMemory, ChatMemoryListResponse } from '../api';
import { usePersonalMemories } from './usePersonalMemories';

const memory = { id: 'm1', content: 'Prefers short answers' } as ChatMemory;

describe('usePersonalMemories', () => {
  it('stops loading when a memory is added while a reload is out', async () => {
    let finishReload: (value: ChatMemoryListResponse) => void = () => {};
    const listMemoriesWithUsage = jest
      .fn<Promise<ChatMemoryListResponse>, []>()
      .mockResolvedValueOnce({ memories: [] })
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finishReload = resolve;
          }),
      )
      .mockResolvedValue({ memories: [memory] });
    const api = {
      listMemoriesWithUsage,
      createMemory: jest.fn().mockResolvedValue(memory),
    } as unknown as AiChatApi;
    const inputConfig = {} as ChatInputConfig;
    const { result } = renderHook(() => usePersonalMemories(api, inputConfig));
    await waitFor(() => expect(result.current.supported).toBe(true));

    let reload: Promise<void> = Promise.resolve();
    act(() => {
      reload = result.current.reload();
    });
    expect(result.current.loading).toBe(true);
    await act(async () => {
      await result.current.create({ content: memory.content });
    });
    await act(async () => {
      finishReload({ memories: [] });
      await reload;
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.items).toEqual([memory]);
  });
});
