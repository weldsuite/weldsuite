import { useEffect } from 'react';
import { keepScreenOn } from '../lib/screen-wake-lock';

/** Keeps the screen on while `active`: for as long as a call or meeting lasts. */
export function useScreenWakeLock(active: boolean): void {
  useEffect(() => (active ? keepScreenOn() : undefined), [active]);
}
