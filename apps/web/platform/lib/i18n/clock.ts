/**
 * The clock the user chose (Settings > Appearance): 24 hours, or, without that
 * choice, the clock of the UI language ("5:31 PM" in English, "17:31" in Dutch).
 *
 * The date helpers in `date-locale.ts` read it, so times follow it everywhere
 * they are used. It is kept in this browser as well, so the first screen after
 * a reload already has the right times.
 */
import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'timeFormat';

const listeners = new Set<() => void>();
let use24Hours: boolean | null = null;

export function uses24HourClock(): boolean {
  if (use24Hours === null) {
    try {
      use24Hours = globalThis.localStorage?.getItem(STORAGE_KEY) === '24h';
    } catch {
      use24Hours = false;
    }
  }
  return use24Hours;
}

/** Takes over the user's `timeFormat` preference. */
export function setClockPreference(timeFormat: string | null | undefined): void {
  const next = timeFormat === '24h';
  const changed = next !== uses24HourClock();
  use24Hours = next;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, next ? '24h' : '12h');
  } catch {
    // Private mode: the preference still holds until the page closes.
  }
  if (changed) for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** {@link uses24HourClock}, and renders again when it changes. */
export function useUses24HourClock(): boolean {
  return useSyncExternalStore(subscribe, uses24HourClock, () => false);
}
