import { useCallback, useState, type RefObject } from 'react';
import type { NoiseSuppressor } from '@weldsuite/df3-noise-suppression';
import { readNoiseCancellationPreference, storeNoiseCancellationPreference } from '@/lib/noise-suppression';

/**
 * The noise cancellation switch of a call or meeting (the microphone menu):
 * whether it is on, which is the user's choice kept for the next call, and
 * how to flip it. Off passes the microphone through untouched; nothing is
 * restarted, so the switch is instant both ways.
 */
export function useCallNoiseCancellation(suppressorRef: RefObject<NoiseSuppressor | null>) {
  const [noiseCancellation, setEnabled] = useState(readNoiseCancellationPreference);
  const setNoiseCancellation = useCallback(
    (enabled: boolean) => {
      setEnabled(enabled);
      storeNoiseCancellationPreference(enabled);
      suppressorRef.current?.setBypass(!enabled);
    },
    [suppressorRef],
  );
  return { noiseCancellation, setNoiseCancellation };
}
