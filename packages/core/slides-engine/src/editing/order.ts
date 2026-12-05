/**
 * Order keys for new or moved nodes. Two people inserting at one place at
 * once can leave siblings with equal keys (ties sort by id), and no key fits
 * strictly between two equal ones, so these step past the tie.
 */

import { keysBetween } from '@weldsuite/board-engine';

/** `count` increasing keys for items placed before `list[index]` (at the end when `index` is the length) in a list sorted by key. */
export function keysAt(list: readonly { order: string }[], index: number, count: number): string[] {
  const lo = list[index - 1]?.order ?? null;
  let hi: string | null = null;
  for (let i = index; i < list.length; i++) {
    const key = list[i]!.order;
    if (lo === null || key > lo) {
      hi = key;
      break;
    }
  }
  return keysBetween(lo, hi, count);
}

/** One key for an item placed before `list[index]`. */
export function keyAt(list: readonly { order: string }[], index: number): string {
  return keysAt(list, index, 1)[0]!;
}
