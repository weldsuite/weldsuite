import { useCallback, useEffect, useSyncExternalStore, type RefObject } from 'react';
import type { NoiseSuppressor } from '@weldsuite/df3-noise-suppression';
import {
  readNoiseCancellationPreference,
  storeNoiseCancellationPreference,
  subscribeNoiseCancellationPreference,
} from '@/lib/noise-suppression';

/**
 * The noise cancellation switch of a call or meeting (the microphone menu):
 * whether it is on, and how to flip it. The state is the page's one
 * preference, which every call provider reads and which a new call's
 * suppressor starts from, so a choice made in a meeting shows correctly in
 * the next chat call. Whatever changes it (this menu, another tab), the
 * running suppressor follows, so the menu never says one thing while the
 * microphone does another. Off passes the microphone through untouched;
 * nothing is restarted, so the switch is instant both ways.
 */
export function useCallNoiseCancellation(suppressorRef: RefObject<NoiseSuppressor | null>) {
  const noiseCancellation = useSyncExternalStore(
    subscribeNoiseCancellationPreference,
    readNoiseCancellationPreference,
    () => true,
  );
  useEffect(() => {
    suppressorRef.current?.setBypass(!noiseCancellation);
  }, [noiseCancellation, suppressorRef]);
  const setNoiseCancellation = useCallback((enabled: boolean) => storeNoiseCancellationPreference(enabled), []);
  return { noiseCancellation, setNoiseCancellation };
}
