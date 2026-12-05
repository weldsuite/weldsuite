/**
 * Counts double and triple clicks for pointer events. `PointerEvent.detail`
 * is always 0 in Chromium, and the canvas cancels the compatibility mouse
 * events (whose `detail` is the click count) to keep focus in its text input.
 */
export interface ClickTracker {
  time: number;
  x: number;
  y: number;
  count: number;
}

/** Longest gap between the clicks of a double or triple click, in milliseconds. */
export const MULTI_CLICK_MS = 500;
/** How far, in CSS pixels, the pointer may move between them. */
export const MULTI_CLICK_SLOP = 5;

export function newClickTracker(): ClickTracker {
  return { time: -Infinity, x: 0, y: 0, count: 0 };
}

/** Records a press at `time` and (`x`, `y`) and returns its click count: 1, 2, 3, then 1 again. */
export function countClick(tracker: ClickTracker, time: number, x: number, y: number): number {
  const near = Math.abs(x - tracker.x) <= MULTI_CLICK_SLOP && Math.abs(y - tracker.y) <= MULTI_CLICK_SLOP;
  const count = near && time - tracker.time <= MULTI_CLICK_MS && tracker.count < 3 ? tracker.count + 1 : 1;
  tracker.time = time;
  tracker.x = x;
  tracker.y = y;
  tracker.count = count;
  return count;
}
