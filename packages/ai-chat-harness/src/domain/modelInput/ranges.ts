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

import type { SeqRange } from './types';

/**
 * The ranges of consecutive numbers of `seqs`: `[1, 2, 3, 5]` gives
 * `[[1, 3], [5, 5]]`.
 */
export function runsOf(seqs: readonly number[]): SeqRange[] {
  const sorted = [...new Set(seqs)].sort((a, b) => a - b);
  const ranges: SeqRange[] = [];
  for (const seq of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && last[1] === seq - 1) last[1] = seq;
    else ranges.push([seq, seq]);
  }
  return ranges;
}

/**
 * The ranges of the `selected` among `all`, in the order of `seq`: a range
 * ends where a number of `all` that is not selected comes, so a number of
 * `all` is in a range exactly when it is selected.
 */
export function rangesOf(
  selected: ReadonlySet<number>,
  all: readonly number[],
) {
  const ranges: SeqRange[] = [];
  let open: SeqRange | undefined;
  for (const seq of [...new Set(all)].sort((a, b) => a - b)) {
    if (!selected.has(seq)) {
      open = undefined;
    } else if (open) {
      open[1] = seq;
    } else {
      open = [seq, seq];
      ranges.push(open);
    }
  }
  return ranges;
}

export function inRanges(ranges: readonly SeqRange[], seq: number): boolean {
  return ranges.some(([from, to]) => seq >= from && seq <= to);
}
